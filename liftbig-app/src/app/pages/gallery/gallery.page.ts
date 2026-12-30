import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChildren,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { InfiniteScrollCustomEvent, IonicModule, ViewWillEnter } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { cloudOfflineOutline, videocamOutline } from 'ionicons/icons';
import { Subscription, finalize, tap } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { OutboxService } from '../../core/outbox.service';
import { ReadCacheService } from '../../core/read-cache.service';
import { SetClip, SetClipsService, videoIdOf } from '../../core/set-clips.service';
import { SetUploadsService, asUploaded } from '../../core/set-uploads.service';
import { VideoStillsService } from '../../core/video-stills.service';
import { UploadedVideo, VideoPage, VideosService } from '../../core/videos.service';
import { WeightUnitService } from '../../core/weight-unit.service';
import { UploadedVideoPlayerService } from '../../shared/components/uploaded-video-modal/uploaded-video-player.service';
import { VideoPlaceComponent } from '../../shared/components/video-place/video-place.component';
import { VideoPlaceService } from '../../shared/components/video-place/video-place.service';
import { LargeTitleComponent } from '../../shared/ui/large-title.component';
import { TabHeaderComponent } from '../../shared/ui/tab-header.component';
import { uploadedVideoText } from '../../shared/uploaded-video-text';
import { VideoDeletionService } from '../../shared/video-deletion.service';

const statusOf = (error: unknown) => (error instanceof HttpErrorResponse ? error.status : null);
const filmedAt = ({ recordedAt }: UploadedVideo) => (recordedAt ? Date.parse(recordedAt) : 0);
/** Those not in the list yet, in front of it */
const joined = (more: readonly UploadedVideo[], list: readonly UploadedVideo[]) => [
  ...more.filter((video) => !list.some((v) => v.id === video.id)),
  ...list,
];

// Gallery: the user's set videos, on this phone and uploaded, newest first (LB-R04f)
@Component({
  selector: 'app-gallery',
  templateUrl: './gallery.page.html',
  styleUrls: ['./gallery.page.scss'],
  standalone: true,
  imports: [IonicModule, TabHeaderComponent, LargeTitleComponent, VideoPlaceComponent],
})
export class GalleryPage implements ViewWillEnter {
  private videosService = inject(VideosService);
  private player = inject(UploadedVideoPlayerService);
  private deletion = inject(VideoDeletionService);
  private auth = inject(AuthService);
  private units = inject(WeightUnitService);
  private cache = inject(ReadCacheService);
  private clips = inject(SetClipsService);
  private uploads = inject(SetUploadsService);
  private places = inject(VideoPlaceService);
  private online = inject(OutboxService).online;
  private injector = inject(Injector);
  protected stills = inject(VideoStillsService);

  /** The device clock; specs replace it */
  now: () => Date = () => new Date();

  /** The uploaded ones; null until there is a first page, from the API or from an earlier visit */
  private readonly uploaded = signal<UploadedVideo[] | null>(null);
  private readonly nextCursor = signal<string | null>(null);
  private userId?: string;
  private request?: Subscription;
  /** Arrived after the first page was asked for, so it may lack them */
  private arrived: UploadedVideo[] = [];
  /**
   * Uploaded from this phone before the API gave the first page, so a whole list has them; null
   * while the list starts with the page of an earlier visit, which can lack some
   */
  private expected: string[] | null = null;
  private readonly buttons = viewChildren<ElementRef<HTMLElement>>('rowButton');

  protected readonly hasMore = computed(() => this.nextCursor() !== null);
  /** The first page is on its way and nothing is known of it */
  protected readonly loading = signal(true);
  /** The phone has no connection, or the API couldn't be reached */
  private readonly unreachable = signal(false);
  protected readonly offline = computed(() => !this.online() || this.unreachable());
  /** The API couldn't be reached although the phone has a connection, so only the user knows when to try again */
  protected readonly canRetry = computed(() => this.online() && this.unreachable());
  /** Why the first page didn't come, other than for lack of a connection */
  protected readonly problem = signal<string | null>(null);
  /** Why the page after the list didn't come */
  protected readonly moreProblem = signal<string | null>(null);
  /** The API refuses the list to a user without the `vision` flag, who can't upload videos */
  protected readonly unavailable = signal(false);

  private readonly videos = computed<{ video: UploadedVideo; clip?: SetClip }[]>(() => {
    const clips = this.clips.mine();
    const onPhone = new Set(clips.map(videoIdOf));
    const listed = joined(this.offline() ? this.uploads.uploadedVideos() : [], this.uploaded() ?? []);
    const uploaded = listed.filter(({ id }) => !onPhone.has(id) && !this.uploads.isDiscarded(id));
    // A page still to come would push in between older ones on this phone, so those wait for it
    const last = this.uploaded()?.slice(-1)[0];
    const from = this.hasMore() && last && !this.moreProblem() && !this.offline() ? filmedAt(last) : -Infinity;
    return [
      ...clips.map((clip) => ({ video: asUploaded(videoIdOf(clip), clip), clip })),
      ...uploaded.map((video) => ({ video })),
    ]
      .filter(({ video }) => filmedAt(video) >= from)
      .sort((a, b) => filmedAt(b.video) - filmedAt(a.video));
  });
  protected readonly rows = computed(() =>
    this.videos().map(({ video, clip }) => ({
      video,
      clip,
      text: uploadedVideoText(video, this.units, this.now()),
      place: this.places.of(video.id).text,
    })),
  );
  /** Nothing to show, and that is known for sure */
  protected readonly empty = computed(
    () => !this.rows().length && !this.loading() && !this.hasMore() && !this.offline() && !this.problem(),
  );

  constructor() {
    addIcons({ cloudOfflineOutline, videocamOutline });
    this.uploads.arrived$.pipe(takeUntilDestroyed()).subscribe((video) => {
      this.arrived.push(video);
      this.uploaded.update((list) => list && joined([video], list));
    });
    effect(() => {
      const videos = this.videos().map(({ video, clip }) => ({ id: video.id, file: clip?.file }));
      untracked(() => void this.stills.show(videos));
    });
    // Back online: what was missing is loaded without a tap
    effect(() => {
      if (this.online()) untracked(() => this.unreachable() && this.refresh());
    });
  }

  // Runs on every visit: a video may have been uploaded or deleted elsewhere meanwhile
  ionViewWillEnter() {
    void this.clips.start();
    const userId = this.auth.currentUser()?.id;
    if (userId !== this.userId) {
      this.userId = userId;
      this.clear();
      this.unavailable.set(false);
      this.unreachable.set(false);
      this.arrived = [];
      const known = this.cache.get<VideoPage>('videos');
      if (known) this.showFirst(known);
    }
    this.refresh();
  }

  /** The first page, in place of the whole list; the list stays until it is there */
  protected refresh() {
    this.request?.unsubscribe();
    this.problem.set(null);
    this.moreProblem.set(null);
    this.arrived = [];
    this.expected = null;
    const expected = this.uploads.uploadedIds();
    this.loading.set(this.uploaded() === null);
    let failed = false;
    const answer = this.videosService.list().pipe(tap({ error: () => (failed = true) }));
    this.request = this.cache
      .read('videos', answer.pipe(tap({ error: (error: unknown) => this.explain(error) })))
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (page) => {
          // The stored page of an earlier visit, which is on screen already
          if (failed) return;
          this.unavailable.set(false);
          this.unreachable.set(false);
          this.showFirst(page);
          this.expected = expected;
          this.forgetGone();
        },
        // Explained above
        error: () => undefined,
      });
  }

  /** The next page, once the end of the list comes near or after it failed */
  protected loadMore(event?: Event) {
    const done = () => void (event as InfiniteScrollCustomEvent | undefined)?.target.complete();
    const cursor = this.nextCursor();
    // The first page is on its way and brings its own cursor
    if (!cursor || (this.request && !this.request.closed)) return done();
    this.moreProblem.set(null);
    this.request = this.videosService
      .list(cursor)
      .pipe(finalize(done))
      .subscribe({
        next: ({ videos, nextCursor }) => {
          // One that arrived meanwhile can be in this page too
          this.uploaded.update((list) => [
            ...(list ?? []),
            ...videos.filter((video) => !list?.some((v) => v.id === video.id)),
          ]);
          this.nextCursor.set(nextCursor);
          this.forgetGone();
        },
        error: (error: unknown) => {
          if (this.refused(error)) return;
          this.moreProblem.set(
            statusOf(error) === 0
              ? "You're offline. Older videos show up once you're back online."
              : "Couldn't load more videos.",
          );
        },
      });
  }

  protected async play({ video, clip }: { video: UploadedVideo; clip?: SetClip }) {
    const index = this.rows().findIndex((row) => row.video.id === video.id);
    const { gone } = await this.player.open(video, clip && (await this.clips.url(clip.setId)));
    if (!gone) return;
    this.uploaded.update((list) => list?.filter((v) => v.id !== video.id) ?? null);
    await this.deletion.forget(video.id);
    // Its row had the focus: the next one gets it, or else the last
    const focus = () => (this.buttons()[index] ?? this.buttons().slice(-1)[0])?.nativeElement.focus();
    afterNextRender(focus, { injector: this.injector });
  }

  /** Once the whole list is there: what it lacks was deleted elsewhere, e.g. on another phone */
  private forgetGone() {
    // Someone else may have signed in while the last page was on its way
    if (this.hasMore() || !this.expected || this.auth.currentUser()?.id !== this.userId) return;
    const listed = new Set(this.uploaded()?.map((video) => video.id));
    for (const id of this.expected) if (!listed.has(id)) void this.uploads.forgetVideo(id);
    void this.stills.keepOnly(this.videos().map(({ video }) => video.id));
  }

  private showFirst({ videos, nextCursor }: VideoPage) {
    this.uploaded.set(joined(this.arrived, videos));
    this.nextCursor.set(nextCursor);
  }

  private explain(error: unknown) {
    if (this.refused(error)) return;
    const offline = statusOf(error) === 0;
    this.unreachable.set(offline);
    if (!offline) this.problem.set("Couldn't load your uploaded videos.");
  }

  /** Notes whether the API refused the list, and then takes the uploaded videos away */
  private refused(error: unknown): boolean {
    const refused = statusOf(error) === 403;
    this.unavailable.set(refused);
    if (refused) {
      this.unreachable.set(false);
      this.clear();
    }
    return refused;
  }

  private clear() {
    this.uploaded.set(null);
    this.nextCursor.set(null);
  }
}
