import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import type { PluginListenerHandle } from '@capacitor/core';
import { Subject, Subscription, firstValueFrom, fromEvent } from 'rxjs';
import { environment } from '../../environments/environment';
import { AuthService } from './auth.service';
import { OUTBOX_PLATFORM, OutboxEntry, OutboxService } from './outbox.service';
import { ReadCacheService } from './read-cache.service';
import { DroppedVideos, SetClip, SetClipsService, known } from './set-clips.service';
import { VIDEO_COPIES } from './video-copies';
import { VideoStillsService } from './video-stills.service';
import { PhoneUpload, StartError, VIDEO_UPLOADER } from './video-uploader';
import type { UploadedVideo } from './videos.service';
import type { Workout } from './workout.service';

/** What a set's row says about its video on the way to LiftBig */
export type UploadStatus =
  /** `percent` once the phone is sending it */
  | { state: 'uploading'; waiting?: 'connection'; percent?: number }
  | { state: 'uploaded' }
  | { state: 'failed'; reason: string; retry: boolean };

/** A video the user wants uploaded, stored until its set is deleted; at most one per set */
interface SetUpload extends Pick<SetClip, 'setId' | 'workoutId' | 'file'> {
  /** The video's id at the API, the same one until that video is deleted there */
  videoId: string;
  /** For the phone's notification */
  title: string;
  stage: UploadStatus['state'];
  /** Why it failed */
  reason?: FailedReason;
  /** How often it went wrong since the user asked for it; sessions that ran out don't count */
  failures: number;
  /** The API has, or may have, a video with this id. Stored before the first request */
  announced?: boolean;
  /** When the phone got its session, by the phone's clock */
  handedOverAt?: number;
  /** Storage no longer knows the session, so the API has to make a new one */
  sessionGone?: boolean;
  /** Of an uploaded video, for the player and the gallery; missing on one uploaded by an older version */
  video?: UploadedVideo;
}

/** A video to delete at the API before the set can have another */
type Deletion = Pick<SetUpload, 'videoId' | 'setId'>;

/** One user's, stored together so that a video never leaves one list without being in the other */
interface Uploads {
  uploads: SetUpload[];
  deletions: Deletion[];
}

/** Answer of POST /videos/:id/confirm */
interface Video {
  status: 'awaiting_upload' | 'uploaded';
}

/** Answer of POST /videos; `upload` is null once the file has arrived */
interface StartedVideo extends Video {
  upload: { url: string } | null;
}

const KEY_PREFIX = 'set-uploads.';
const NONE: Uploads = { uploads: [], deletions: [] };
const VIDEOS_URL = `${environment.apiUrl}/videos`;
const CONTENT_TYPE = 'video/mp4';
/** The longest name POST /videos takes; an exercise can have a longer one */
const MAX_NAME = 200;
const RETRY_MS = 30_000;
const MAX_WAIT_MS = 5 * 60_000;
const MAX_FAILURES = 3;
/** Storage keeps a session for a week and the API gives one out for a day, so an earlier end isn't its age */
const SESSION_MS = 24 * 60 * 60_000;

const NOT_STARTED = "Couldn't start the upload. Try again.";

type FailedReason = 'not_allowed' | 'too_large' | 'has_video' | 'differs' | 'file_gone' | 'refused' | 'phone';

/** Only what won't pass by itself; Retry where a new try can end differently */
const FAILED: Record<FailedReason, { reason: string; retry: boolean }> = {
  not_allowed: { reason: "Your account can't upload videos.", retry: true },
  too_large: { reason: "The video is too large. It's still on this phone.", retry: false },
  has_video: { reason: "This set already has another video. If it's in your Gallery, delete it there, then try again.", retry: true },
  differs: { reason: 'LiftBig has another file for this video. This one is still on this phone.', retry: false },
  file_gone: { reason: 'The video is gone from this phone.', retry: false },
  refused: { reason: "LiftBig couldn't take the video.", retry: true },
  phone: { reason: "Your phone couldn't send the video.", retry: true },
};

/**
 * Uploads videos of sets, only those the user asked for. Stored per user
 * before anything is sent, so it goes on after the app was closed or killed.
 *
 * The phone's own upload (VIDEO_UPLOADER) needs a session from the API, which
 * needs the set to be saved, and Android starts an upload only while the app
 * is on screen. So this waits for the outbox, announces the clip and hands the
 * session over; what can't happen now happens at the next open. Announcing the
 * same video again is safe: it gives the same session, or none once the file
 * has arrived. The clip is deleted only once the API says that it has.
 *
 * A set can have one video at the API. One that was announced and is no longer
 * wanted is therefore deleted there, before another of its set is announced.
 * That goes for an uploaded video too, once the user wants another one uploaded
 * in its place; until then it stays, and the clip waits on the phone.
 */
@Injectable({ providedIn: 'root' })
export class SetUploadsService implements OnDestroy {
  private http = inject(HttpClient);
  private auth = inject(AuthService);
  private outbox = inject(OutboxService);
  private clips = inject(SetClipsService);
  private platform = inject(OUTBOX_PLATFORM);
  private phone = inject(VIDEO_UPLOADER);
  private stills = inject(VideoStillsService);
  private copies = inject(VIDEO_COPIES);
  private cache = inject(ReadCacheService);

  private uploads = signal<Record<string, Uploads>>({});
  // By set, only while the phone is sending
  private percents = signal<Record<string, number>>({});
  // By set, while the API can't be reached
  private waits = signal<Record<string, true>>({});
  // Those that went from the API in this run
  private deleted = signal<ReadonlySet<string>>(new Set());
  // Its own, since the outbox's can still be the old one when this hears of a change first
  private online = signal(true);
  private ready: Promise<boolean> | null = null;
  private changes: Promise<unknown> = Promise.resolve();
  // When the next request for a set, or for a deletion by its video, may go out; `tries` makes the wait longer
  private due = new Map<string, { at: number; tries: number }>();
  // Those that something changed for, so a request now under way is repeated at once if it fails
  private hurried = new Set<string>();
  // Workouts with a change the API refused in this run: the logger still shows it, and may send it again
  private refusedSaves = new Set<string>();
  // Sets whose removal the API has answered, until their videos are gone from the phone
  private removedSets = new Set<string>();
  private running: Promise<void> | null = null;
  private again = false;
  private tidied = false;
  private timer?: ReturnType<typeof setTimeout>;
  private listening = false;
  private subscriptions = new Subscription();
  private handles: Promise<PluginListenerHandle>[] = [];
  private destroyed = false;

  /** Whether this device can upload videos at all */
  readonly available = this.phone.available;

  private readonly mine = computed(() => {
    const userId = this.auth.currentUser()?.id;
    return (userId && this.uploads()[userId]) || NONE;
  });

  private arrivals = new Subject<UploadedVideo>();
  /** Every video that has just arrived, while its set has it */
  readonly arrived$ = this.arrivals.asObservable();

  constructor() {
    if (this.available) this.subscriptions.add(this.clips.dropped$.subscribe((dropped) => void this.drop(dropped)));
  }

  /** Loads the stored uploads and goes on with them; safe to call more than once */
  async start(): Promise<void> {
    if (!this.available) return;
    this.listen();
    await this.load();
    void this.wake();
  }

  /** The set's uploaded video, also while a newer one waits on the phone to replace it */
  uploadedOf(setId: string): { videoId: string; video?: UploadedVideo } | undefined {
    return this.mine().uploads.find((u) => u.setId === setId && u.stage === 'uploaded');
  }

  /** Whether the user replaced or deleted the video: a list from before that may still have it */
  isDiscarded(videoId: string): boolean {
    return this.deleted().has(videoId) || this.mine().deletions.some((d) => d.videoId === videoId);
  }

  /** Whether the set has a video, on this phone or uploaded from it */
  hasVideo(setId: string): boolean {
    return !!this.clips.forSet(setId) || !!this.uploadedOf(setId);
  }

  /** How many of the workout's sets have a video, on this phone or uploaded from it */
  countForWorkout(workoutId: string): number {
    const sets = [...this.clips.mine(), ...this.mine().uploads.filter((u) => u.stage === 'uploaded')]
      .filter((video) => video.workoutId === workoutId)
      .map((video) => video.setId);
    return new Set(sets).size;
  }

  /** Of the videos uploaded from this phone, as far as it knows */
  uploadedIds(): string[] {
    return this.mine().uploads.filter((u) => u.stage === 'uploaded').map((u) => u.videoId);
  }

  /** Those uploaded from this phone, for a gallery without a connection */
  uploadedVideos(): UploadedVideo[] {
    return this.mine().uploads.reduce<UploadedVideo[]>((all, { video }) => (video ? [...all, video] : all), []);
  }

  /** The video was deleted at the API, so its set has none any more */
  async forgetVideo(videoId: string): Promise<void> {
    this.noteDeleted(videoId);
    const userId = this.userId();
    if (!userId || !(await this.load())) return;
    await this.change(
      userId,
      (all) =>
        all.uploads.some((u) => u.videoId === videoId && u.stage === 'uploaded')
          ? { ...all, uploads: all.uploads.filter((u) => u.videoId !== videoId || u.stage !== 'uploaded') }
          : all,
      true,
    );
  }

  /** Of the video on the phone, or else of the uploaded one; undefined for one the user didn't want uploaded */
  forSet(setId: string): UploadStatus | undefined {
    const upload = this.mine().uploads.find((u) => u.setId === setId);
    if (!upload) return undefined;
    const clip = this.clips.forSet(setId);
    if (upload.stage === 'uploaded' && clip && clip.file !== upload.file) return undefined;
    if (upload.stage === 'uploaded') return { state: 'uploaded' };
    if (upload.stage === 'failed') return { state: 'failed', ...FAILED[upload.reason ?? 'refused'] };
    const waiting = !this.online() || !!this.waits()[setId];
    const percent = this.percents()[setId];
    return {
      state: 'uploading',
      ...(waiting ? { waiting: 'connection' } : {}),
      ...(percent === undefined ? {} : { percent }),
    };
  }

  /** The user wants the set's video uploaded; gives the reason when it can't be */
  async add(setId: string, title: string): Promise<string | null> {
    const userId = this.userId();
    const clip = this.clips.forSet(setId);
    if (!userId || !clip || !(await this.load())) return NOT_STARTED;
    const { workoutId, file } = clip;
    const earlier = this.find(userId, setId);
    if (earlier?.file === file) {
      await this.retry(setId);
      return null;
    }
    // One filmed by an older version has none yet
    const videoId = clip.videoId ?? (await this.clips.newVideoId(setId, file));
    if (!videoId) return NOT_STARTED;

    const upload: SetUpload = { setId, workoutId, file, videoId, title, stage: 'uploading', failures: 0 };
    const stored = await this.change(userId, (all) => {
      const rest = without(all, (u) => u.setId === setId, true);
      return { ...rest, uploads: [...rest.uploads, upload] };
    });
    if (!stored) return NOT_STARTED;
    this.settle(setId);
    if (earlier) void this.stills.remove([earlier.videoId], userId);
    void this.phone
      .allowNotifications()
      .catch(() => undefined)
      .then(() => this.wake());
    return null;
  }

  /** Tries a failed upload again */
  async retry(setId: string): Promise<void> {
    const userId = this.userId();
    const upload = userId && this.find(userId, setId);
    if (!upload || upload.stage !== 'failed') return;
    if (!(await this.move(userId, upload, { stage: 'uploading', reason: undefined, failures: 0 }))) return;
    this.settle(setId);
    void this.wake();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    clearTimeout(this.timer);
    this.subscriptions.unsubscribe();
    this.handles.forEach((h) => void h.then((handle) => handle.remove()).catch(() => undefined));
  }

  private noteDeleted(videoId: string) {
    this.deleted.update((ids) => new Set([...ids, videoId]));
  }

  private userId(): string | undefined {
    return this.auth.hasSession() ? this.auth.currentUser()?.id : undefined;
  }

  private find(userId: string, setId: string): SetUpload | undefined {
    return this.uploads()[userId]?.uploads.find((u) => u.setId === setId);
  }

  private listen() {
    if (this.listening) return;
    this.listening = true;
    const changed = () => {
      this.hurry();
      void this.wake();
    };
    this.subscriptions.add(this.auth.sessionUpdated$.subscribe(changed));
    // Android's resume can come before the page counts as visible
    this.subscriptions.add(fromEvent(document, 'visibilitychange').subscribe(() => !document.hidden && changed()));
    this.subscriptions.add(
      this.outbox.completed$.subscribe((result) => {
        const { workoutId, userId } = result.entry;
        const setId = removedSet(result.entry);
        if (setId && result.outcome === 'saved' && userId === this.userId()) {
          this.removedSets.add(setId);
          // It went another way, which can have left its video at the API
          if (result.alreadyGone) void this.deleteUploadedOf(userId, setId);
        }
        // After a 404 the workout or the set is gone, so sending it again wouldn't help
        if (workoutId && result.outcome === 'dropped' && result.status !== 404) this.refusedSaves.add(workoutId);
        if (workoutId && result.outcome === 'saved' && savesSets(result.entry)) this.refusedSaves.delete(workoutId);
        this.hurry(workoutId);
        void this.deleteOfRemoved().then(() => this.wake());
      }),
    );
    this.platform
      .isConnected()
      .then((connected) => this.online.set(connected))
      .catch(() => undefined);
    this.handles.push(
      this.platform.onNetworkChange((connected) => {
        this.online.set(connected);
        if (connected) changed();
      }),
      this.platform.onResume(changed),
      this.phone.onChange((upload) => {
        if (upload.state !== 'running') void this.wake();
        else if (this.isWanted(upload)) this.showPercent(upload);
      }),
    );
    this.handles.forEach((h) => h.catch(() => undefined));
  }

  /**
   * The videos of a set removed from a locked workout go only now that the API
   * has answered: had it refused, the set and its videos would have stayed.
   * Tried again after the next change if it fails.
   */
  private async deleteOfRemoved() {
    const ids = [...this.removedSets];
    if (ids.length && (await this.clips.removeSets(ids))) ids.forEach((id) => this.removedSets.delete(id));
  }

  /** Has the set's uploaded video deleted at the API too */
  private async deleteUploadedOf(userId: string, setId: string) {
    const uploaded = this.uploadedOf(setId);
    if (!uploaded) return;
    await this.change(userId, (all) => without(all, (u) => u.videoId === uploaded.videoId, true), true);
    await this.stills.remove([uploaded.videoId], userId);
  }

  /** Something changed, e.g. the network is back: what was put off is tried now */
  private hurry(workoutId?: string) {
    const { uploads, deletions } = this.mine();
    const keys = [
      ...uploads.filter((u) => !workoutId || u.workoutId === workoutId).map((u) => u.setId),
      ...(workoutId ? [] : deletions.map((d) => d.videoId)),
    ];
    for (const key of keys) {
      this.hurried.add(key);
      const due = this.due.get(key);
      if (due) due.at = 0;
    }
  }

  /** Goes through the uploads, one caller at a time; a call meanwhile runs it once more */
  private wake(): Promise<void> {
    if (this.destroyed) return Promise.resolve();
    this.again = true;
    this.running ??= this.run();
    return this.running;
  }

  private async run(): Promise<void> {
    let known = true;
    while (this.again && !this.destroyed) {
      this.again = false;
      known = await this.pass().catch(() => false);
    }
    this.running = null;
    this.schedule(known);
  }

  /** Takes every upload of the signed-in user one step on; false when what the phone has couldn't be read */
  private async pass(): Promise<boolean> {
    if (!(await this.load()) || !(await this.clips.start())) return false;
    await this.outbox.start();
    if (!this.tidied) await this.tidy();
    const userId = this.userId();
    if (!userId) return true;
    for (const deletion of this.of(userId).deletions) {
      if (this.destroyed || this.userId() !== userId) return true;
      await this.deleteVideo(userId, deletion);
    }
    const { uploads } = this.of(userId);
    const onPhone = uploads.some((u) => u.stage === 'uploading') ? await this.phone.list() : [];
    for (const { setId } of uploads) {
      // Each step takes time, in which the user can sign out or delete the set
      if (this.destroyed || this.userId() !== userId) return true;
      const upload = this.find(userId, setId);
      if (upload && upload.stage !== 'uploaded' && this.clips.forSet(setId)?.file !== upload.file) {
        // Deleted, or filmed again, by the user just before the app was closed
        await this.drop({ userId, files: [upload.file] });
      } else if (upload?.stage === 'uploading') {
        await this.send(userId, upload, onPhone.find((u) => u.id === setId));
      } else if (upload?.stage === 'uploaded') {
        // Left when the app was closed right after the upload
        await this.removeClip(upload);
      }
    }
    return true;
  }

  /** Once per start: stops uploads whose set or clip was deleted just before the app was closed */
  private async tidy() {
    for (const upload of await this.phone.list()) {
      if (!this.isWanted(upload)) await this.phone.cancel(upload.id);
    }
    this.tidied = true;
  }

  /** Whether the phone sends what some user of this phone still wants sent: the same clip, not only the same set */
  private isWanted({ id, file }: PhoneUpload): boolean {
    return Object.values(this.uploads()).some(({ uploads }) =>
      uploads.some((u) => u.setId === id && u.file === file && u.stage === 'uploading'),
    );
  }

  private async send(userId: string, upload: SetUpload, onPhone?: PhoneUpload) {
    const { setId } = upload;
    if (onPhone && onPhone.file !== upload.file) {
      // Left from an earlier clip of the set: its result says nothing about this one
      await this.phone.cancel(setId);
      onPhone = undefined;
      if (!this.isStill(userId, upload) || this.userId() !== userId) return;
    }
    if (onPhone?.state === 'running') {
      this.settle(setId);
      this.showPercent(onPhone);
      return;
    }
    if (onPhone?.state === 'done') {
      await this.confirm(userId, upload);
      return;
    }
    if (onPhone?.state === 'failed') {
      if (onPhone.failure === 'file_missing') await this.fail(userId, upload, 'file_gone');
      else if (onPhone.failure === 'session_gone') await this.sessionGone(userId, upload);
      else await this.wentWrong(userId, upload);
      return;
    }
    await this.announce(userId, upload);
  }

  private async announce(userId: string, upload: SetUpload, withSet = true) {
    const { setId, workoutId, videoId, file, title, sessionGone } = upload;
    const clip = this.clips.forSet(setId);
    const blocked = this.of(userId).deletions.some((d) => d.setId === setId);
    if (!clip || blocked || this.isUnsaved(userId, workoutId) || !this.mayAsk(setId)) return;
    if (!upload.announced && !(await this.move(userId, upload, { announced: true }))) {
      this.later(setId, RETRY_MS);
      return;
    }
    // A save queued just now sends the set, and its answer comes back here
    if (!this.isStill(userId, upload) || this.userId() !== userId || this.isUnsaved(userId, workoutId)) return;

    let video: StartedVideo | null;
    try {
      const { durationMs, recordedAt, sizeBytes, weight, reps } = clip;
      const exerciseName = clip.exerciseName?.slice(0, MAX_NAME);
      const body = {
        id: videoId,
        ...(withSet ? { setId } : {}),
        ...known({ exerciseName, weight, reps }),
        recordedAt,
        durationMs,
        contentType: CONTENT_TYPE,
        sizeBytes,
        ...(sessionGone ? { sessionGone } : {}),
      };
      video = await firstValueFrom(this.http.post<StartedVideo | null>(VIDEOS_URL, body));
    } catch (error) {
      await this.notTaken(userId, upload, error);
      return;
    }
    if (!this.isStill(userId, upload)) return;
    if (!video?.upload) {
      await this.arrivedIf(video, userId, upload);
      return;
    }
    this.settle(setId);
    const { url } = video.upload;
    await this.move(userId, upload, { sessionGone: undefined, handedOverAt: Date.now() });
    if (!this.isStill(userId, upload) || this.userId() !== userId) return;
    try {
      await this.phone.start({ id: setId, url, file, contentType: CONTENT_TYPE, title });
      this.percents.update((all) => ({ [setId]: 0, ...all }));
    } catch (error) {
      const code = (error as { code?: StartError } | null)?.code;
      // Left the screen meanwhile; the next open goes on
      if (code === 'NOT_ON_SCREEN') this.later(setId, RETRY_MS);
      else if (code === 'FILE_MISSING') await this.fail(userId, upload, 'file_gone');
      else await this.wentWrong(userId, upload);
    }
  }

  /** The phone has nothing left to send; only the API can say that the file has arrived */
  private async confirm(userId: string, upload: SetUpload) {
    if (!this.mayAsk(upload.setId)) return;
    let video: Video | null;
    try {
      video = await firstValueFrom(this.http.post<Video | null>(`${VIDEOS_URL}/${upload.videoId}/confirm`, {}));
    } catch (error) {
      await this.notTaken(userId, upload, error);
      return;
    }
    if (this.isStill(userId, upload)) await this.arrivedIf(video, userId, upload);
  }

  /** The API refused to start or to confirm the video, or didn't answer */
  private async notTaken(userId: string, upload: SetUpload, error: unknown) {
    // After signing out it goes on when the user is back
    if (!this.isStill(userId, upload) || this.userId() !== userId) return;
    const { setId, announced, failures } = upload;
    const { status, code } = answerOf(error);
    switch (code) {
      case 'SET_NOT_FOUND':
        return this.setNotFound(userId, upload);
      // In both the API's video isn't this one, so it's not for this phone to delete
      case 'SET_HAS_VIDEO':
        return this.fail(userId, upload, 'has_video', { announced: false });
      case 'VIDEO_DIFFERS':
        return this.fail(userId, upload, 'differs', { announced: false });
      case 'VIDEO_WRONG_SIZE':
        return this.startOver(userId, upload);
      case 'VIDEO_DELETED':
      case 'VIDEO_NOT_FOUND':
        return this.deletedThere(userId, upload);
      case 'VIDEO_NOT_ARRIVED':
        // Once more with the same session, in case the API only looked too early; then with a new one
        return this.wentWrong(userId, upload, failures ? { sessionGone: true } : {});
    }
    // These don't store the video, so whether the API has it is as before
    if (status === 403) await this.fail(userId, upload, 'not_allowed', { announced });
    else if (status === 413) await this.fail(userId, upload, 'too_large', { announced });
    else if (status === 400) await this.fail(userId, upload, 'refused', { announced });
    else {
      this.waits.update((all) => (status ? omit(all, setId) : { ...all, [setId]: true }));
      this.later(setId, RETRY_MS);
    }
  }

  /**
   * Which set a video belongs to is settled by its first start, so it's only
   * sent without one when the API's own answer shows that the set is gone, and
   * no save that could bring it is waiting, came through meanwhile, or was
   * refused while the logger may still show the set.
   */
  private async setNotFound(userId: string, upload: SetUpload) {
    const { setId, workoutId } = upload;
    // A save that came through since the request has hurried the set
    const mayCome = () =>
      this.isUnsaved(userId, workoutId) || this.refusedSaves.has(workoutId) || this.hurried.has(setId);
    const gone = !mayCome() && (await this.isSetGone(workoutId, setId));
    if (!this.isStill(userId, upload) || this.userId() !== userId) return;
    if (gone && !mayCome()) await this.announce(userId, upload, false);
    else this.later(setId, RETRY_MS);
  }

  private async isSetGone(workoutId: string, setId: string): Promise<boolean> {
    try {
      const { exercises } = await firstValueFrom(
        this.http.get<Workout>(`${environment.apiUrl}/workouts/${workoutId}`),
      );
      return !!exercises?.every((card) => card.sets?.every((set) => set.id !== setId));
    } catch (error) {
      return isApi404(error);
    }
  }

  private isUnsaved(userId: string, workoutId: string): boolean {
    return this.outbox.pendingFor(userId).some((entry) => entry.workoutId === workoutId);
  }

  /** A session that ran out only means days without a connection, so it doesn't count */
  private sessionGone(userId: string, upload: SetUpload): Promise<void> {
    const { handedOverAt } = upload;
    const ranOut = handedOverAt !== undefined && Date.now() - handedOverAt >= SESSION_MS;
    return this.wentWrong(userId, upload, { sessionGone: true }, ranOut ? 0 : 1);
  }

  /** The upload ended without the file arriving: announced again, the first time at once */
  private async wentWrong(userId: string, upload: SetUpload, changes: Partial<SetUpload> = {}, counts = 1) {
    const { setId } = upload;
    const failures = upload.failures + counts;
    const over: Partial<SetUpload> = failures >= MAX_FAILURES ? { stage: 'failed', reason: 'phone' } : {};
    if (!(await this.move(userId, upload, { ...changes, failures, ...over }))) {
      this.later(setId, RETRY_MS);
      return;
    }
    this.settle(setId);
    await this.phone.forget(setId).catch(() => undefined);
    if (over.stage) return;
    if (!counts || failures === 1) this.again = true;
    else this.later(setId, RETRY_MS);
  }

  /** Storage has another file than the clip: that video is deleted and the clip sent as a new one */
  private async startOver(userId: string, upload: SetUpload) {
    const { setId, file, videoId: old } = upload;
    // Its result would count for the new video. When it can't be dropped, all of this is tried again
    await this.phone.forget(setId);
    const videoId = await this.clips.newVideoId(setId, file);
    const failures = upload.failures + 1;
    const over: Partial<SetUpload> = failures >= MAX_FAILURES ? { stage: 'failed', reason: 'phone' } : {};
    const renewed = (u: SetUpload): SetUpload =>
      u.videoId === old && videoId
        ? { ...u, videoId, failures, announced: false, sessionGone: undefined, ...over }
        : u;
    const stored =
      !!videoId &&
      (await this.change(userId, (all) =>
        all.uploads.some((u) => u.videoId === old)
          ? { uploads: all.uploads.map(renewed), deletions: [...all.deletions, { videoId: old, setId }] }
          : all,
      ));
    if (!stored) {
      this.later(setId, RETRY_MS);
      return;
    }
    this.settle(setId);
    if (failures > 1 && !over.stage) this.later(setId, RETRY_MS);
    // For the deletion
    this.again = true;
  }

  /** The video was deleted at the API: the clip stays, as a new video that the user can upload */
  private async deletedThere(userId: string, { setId, file, videoId }: SetUpload) {
    await this.phone.forget(setId);
    const stored =
      !!(await this.clips.newVideoId(setId, file)) &&
      (await this.change(userId, (all) => ({ ...all, uploads: all.uploads.filter((u) => u.videoId !== videoId) })));
    if (stored) this.settle(setId);
    else this.later(setId, RETRY_MS);
  }

  /** Deletes a video at the API that its user no longer wants; tried until it is gone */
  private async deleteVideo(userId: string, { videoId }: Deletion) {
    if (!this.mayAsk(videoId)) return;
    try {
      await firstValueFrom(this.http.delete(`${VIDEOS_URL}/${videoId}`));
    } catch (error) {
      // Only the API's own word counts, not a gateway's 404
      if (answerOf(error).code !== 'VIDEO_NOT_FOUND') {
        this.later(videoId, RETRY_MS);
        return;
      }
    }
    this.noteDeleted(videoId);
    if (this.userId() === userId) this.cache.forgetVideo(videoId);
    const stored = await this.change(userId, (all) => ({
      ...all,
      deletions: all.deletions.filter((d) => d.videoId !== videoId),
    }));
    if (stored) this.settle(videoId);
    else this.later(videoId, RETRY_MS);
  }

  private async fail(userId: string, upload: SetUpload, reason: FailedReason, changes: Partial<SetUpload> = {}) {
    if (!(await this.move(userId, upload, { ...changes, stage: 'failed', reason }))) {
      this.later(upload.setId, RETRY_MS);
      return;
    }
    this.settle(upload.setId);
    await this.phone.forget(upload.setId).catch(() => undefined);
  }

  /** Only a clear answer lets the clip go; after any other the API is asked again later */
  private async arrivedIf(video: Video | null, userId: string, upload: SetUpload) {
    if (video?.status === 'uploaded') await this.arrived(userId, upload);
    else this.later(upload.setId, RETRY_MS);
  }

  /** The API has the whole video: stored first, and only then is the clip deleted */
  private async arrived(userId: string, upload: SetUpload) {
    const clip = this.clips.forSet(upload.setId);
    const video: UploadedVideo | undefined = clip?.file === upload.file ? asUploaded(upload.videoId, clip) : undefined;
    if (!(await this.move(userId, upload, { stage: 'uploaded', ...(video ? { video } : {}) }))) {
      this.later(upload.setId, RETRY_MS);
      return;
    }
    this.settle(upload.setId);
    if (video) this.arrivals.next(video);
    await this.removeClip(upload);
    await this.phone.forget(upload.setId).catch(() => undefined);
  }

  /** A clip filmed since then is another file, and stays */
  private async removeClip({ setId, file, videoId }: SetUpload) {
    // The user may delete the video at any time in between
    const gone = () => this.clips.forSet(setId)?.file !== file || this.isDiscarded(videoId);
    if (this.clips.forSet(setId)?.file !== file) return;
    // The last time its file is here
    await this.stills.keepBeforeDeletion(videoId, file);
    // For the player; without it the video is loaded when it's watched
    if (this.copies.available && !gone()) {
      await this.copies.keep(videoId, file).catch(() => undefined);
      if (gone()) await this.copies.remove(videoId).catch(() => undefined);
    }
    await this.clips.removeUploaded(setId, file);
  }

  /** Whether a request for the set or deletion may go out now; notes that it does */
  private mayAsk(key: string): boolean {
    const due = (this.due.get(key)?.at ?? 0) <= Date.now();
    if (!due || !this.phone.onScreen() || !this.online()) return false;
    this.hurried.delete(key);
    return true;
  }

  /** Puts the next request off, twice as long each time */
  private later(key: string, first: number) {
    const tries = this.due.get(key)?.tries ?? 0;
    const wait = this.hurried.delete(key) ? 0 : Math.min(first * 2 ** tries, MAX_WAIT_MS);
    if (!wait) this.again = true;
    this.due.set(key, { at: Date.now() + wait, tries: tries + 1 });
  }

  /** It got somewhere: nothing is put off, waited for or counted */
  private settle(key: string) {
    this.due.delete(key);
    this.hurried.delete(key);
    this.waits.update((all) => omit(all, key));
    this.percents.update((all) => omit(all, key));
  }

  /** What is overdue waits for an event (network, resume, outbox), so only later times need a timer */
  private schedule(known: boolean) {
    clearTimeout(this.timer);
    if (this.destroyed || !this.phone.onScreen()) return;
    const now = Date.now();
    const { uploads, deletions } = this.mine();
    const times = [...uploads.map((u) => u.setId), ...deletions.map((d) => d.videoId)]
      .map((key) => this.due.get(key)?.at ?? 0)
      .filter((at) => at > now);
    if (!known) times.push(now + RETRY_MS);
    if (times.length) this.timer = setTimeout(() => void this.wake(), Math.min(...times) - now);
  }

  private showPercent({ id, sent, total }: PhoneUpload) {
    this.percents.update((all) => ({ ...all, [id]: total ? Math.floor((sent / total) * 100) : 0 }));
  }

  private of(userId: string): Uploads {
    return this.uploads()[userId] ?? NONE;
  }

  /** Whether the upload is still wanted, and still the same video */
  private isStill(userId: string, { videoId }: SetUpload): boolean {
    return this.of(userId).uploads.some((u) => u.videoId === videoId && u.stage === 'uploading');
  }

  /** Changes the stored upload, unless it was dropped meanwhile */
  private move(userId: string, { videoId }: SetUpload, changes: Partial<SetUpload>): Promise<boolean> {
    return this.change(userId, (all) =>
      all.uploads.some((u) => u.videoId === videoId)
        ? { ...all, uploads: all.uploads.map((u) => (u.videoId === videoId ? { ...u, ...changes } : u)) }
        : all,
    );
  }

  /**
   * Stops and forgets the uploads of deleted videos and sets, and queues the
   * deletion at the API of those it may have. One that has arrived no longer
   * needs its file, so only its set takes it along, at the API too.
   */
  private async drop({ userId, files, sets, account }: DroppedVideos) {
    if (!(await this.load())) return;
    const gone = (u: SetUpload) => !!sets?.(u) || (u.stage !== 'uploaded' && !!files?.includes(u.file));
    let dropped: SetUpload[] = [];
    const edit = (all: Uploads) => {
      dropped = all.uploads.filter(gone);
      if (account) return NONE;
      return dropped.length ? without(all, gone) : all;
    };
    await this.change(userId, edit, true);
    for (const { setId, stage } of dropped) {
      this.settle(setId);
      if (stage === 'uploading') await this.phone.cancel(setId).catch(() => undefined);
    }
    await this.stills.remove(dropped.map((u) => u.videoId), userId);
    // For the deletions
    if (dropped.length) void this.wake();
  }

  /** True once the stored uploads are known; a failed read is tried again on the next call */
  private load(): Promise<boolean> {
    this.ready ??= this.read().then((loaded) => {
      if (!loaded) this.ready = null;
      return loaded;
    });
    return this.ready;
  }

  private async read(): Promise<boolean> {
    try {
      const stored: Record<string, Uploads> = {};
      const { keys } = await this.platform.storage.keys();
      for (const key of keys.filter((k) => k.startsWith(KEY_PREFIX))) {
        const { value } = await this.platform.storage.get({ key });
        stored[key.slice(KEY_PREFIX.length)] = parse(value);
      }
      this.uploads.set(stored);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Stores the user's changed lists, then shows them; false, with nothing
   * changed, when it couldn't be stored (`anyway` changes it all the same).
   * Changes run one after another.
   */
  private change(userId: string, edit: (all: Uploads) => Uploads, anyway = false): Promise<boolean> {
    const change = this.changes.then(async () => {
      const before = this.of(userId);
      const after = edit(before);
      if (after === before) return true;
      const key = KEY_PREFIX + userId;
      let stored = true;
      try {
        if (after.uploads.length || after.deletions.length) await this.platform.storage.set({ key, value: JSON.stringify(after) });
        else await this.platform.storage.remove({ key });
      } catch {
        stored = false;
      }
      if (stored || anyway) this.uploads.update((all) => ({ ...all, [userId]: after }));
      return stored;
    });
    this.changes = change;
    return change;
  }
}

/** The clip as the API lists it once it is uploaded */
export const asUploaded = (id: string, { exerciseName, weight, reps, recordedAt }: SetClip): UploadedVideo => ({
  id,
  exerciseName: exerciseName ?? null,
  weight: weight ?? null,
  reps: reps ?? null,
  recordedAt,
});

/**
 * The lists without these uploads; what the API may have of them is to be
 * deleted there. An uploaded video only when it's `replaced`: else its set is
 * gone, and the API deletes the video with it
 */
function without({ uploads, deletions }: Uploads, gone: (upload: SetUpload) => boolean, replaced = false): Uploads {
  const unwanted = uploads.filter((u) => gone(u) && (u.stage === 'uploaded' ? replaced : u.announced));
  return {
    uploads: uploads.filter((u) => !gone(u)),
    deletions: [...deletions, ...unwanted.map(({ videoId, setId }) => ({ videoId, setId }))],
  };
}

/** Whether the write had sets in it: a workout's other changes don't bring a refused one to the API */
const savesSets = ({ method, path, body }: OutboxEntry) =>
  (method !== 'DELETE' && path.includes('/sets')) || !!(body as { exercises?: unknown } | undefined)?.exercises;

/** The set that the write removes from its workout, if that is what it does */
const removedSet = ({ method, path }: OutboxEntry) =>
  method === 'DELETE' ? path.match(/^\/workouts\/[^/]+\/sets\/([^/]+)$/)?.[1] : undefined;

/** The API's status and code; 0 without an answer */
function answerOf(error: unknown): { status: number; code?: string } {
  return error instanceof HttpErrorResponse ? { status: error.status, code: error.error?.code } : { status: 0 };
}

/** The API's own answer that there is no such workout, not a gateway's */
const isApi404 = (error: unknown) =>
  error instanceof HttpErrorResponse && error.status === 404 && error.error?.statusCode === 404;

function omit<T>(all: Record<string, T>, key: string): Record<string, T> {
  if (!(key in all)) return all;
  const { [key]: _gone, ...rest } = all;
  return rest;
}

function parse(value: string | null): Uploads {
  try {
    const { uploads, deletions } = JSON.parse(value ?? '{}') as Partial<Uploads>;
    return { uploads: Array.isArray(uploads) ? uploads : [], deletions: Array.isArray(deletions) ? deletions : [] };
  } catch {
    return NONE;
  }
}
