import { TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { ToastController } from '@ionic/angular';
import { of } from 'rxjs';
import { environment } from '../../environments/environment';
import { AuthService } from './auth.service';
import { fakeToken } from './auth.testing';
import { OUTBOX_PLATFORM, OutboxService } from './outbox.service';
import { FakeOutboxPlatform } from './outbox.testing';
import { ReadCacheService } from './read-cache.service';
import { SetClipsService } from './set-clips.service';
import { SET_RECORDER } from './set-recorder';
import { FakeSetRecorder, recording } from './set-recorder.testing';
import { SetUploadsService } from './set-uploads.service';
import { VIDEO_COPIES } from './video-copies';
import { FakeVideoCopies } from './video-copies.testing';
import { VIDEO_STILLS } from './video-stills';
import { FakeVideoStills } from './video-stills.testing';
import { VIDEO_UPLOADER } from './video-uploader';
import { FakeVideoUploader } from './video-uploader.testing';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const SESSION = 'https://storage.example/upload?upload_id=1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('SetUploadsService', () => {
  const videosUrl = `${environment.apiUrl}/videos`;
  const workoutUrl = `${environment.apiUrl}/workouts/w1`;
  const resultUrl = `${workoutUrl}/sets/s1`;
  let platform: FakeOutboxPlatform;
  let recorder: FakeSetRecorder;
  let phone: FakeVideoUploader;
  let stills: FakeVideoStills;
  let copies: FakeVideoCopies;
  let http: HttpTestingController;
  let uploads: SetUploadsService;
  let clips: SetClipsService;
  let outbox: OutboxService;

  beforeEach(() => {
    platform = new FakeOutboxPlatform();
    recorder = new FakeSetRecorder();
    phone = new FakeVideoUploader();
    stills = new FakeVideoStills();
    copies = new FakeVideoCopies();
  });

  /** Starts the app as after a kill: only the phone's storage, files and uploads are left */
  function launch(userId = 'u1', { uploadsFirst = false } = {}) {
    phone.appKilled();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ToastController, useValue: { create: async () => ({ present: async () => undefined }) } },
        { provide: OUTBOX_PLATFORM, useValue: platform },
        { provide: SET_RECORDER, useValue: recorder },
        { provide: VIDEO_UPLOADER, useValue: phone },
        { provide: VIDEO_STILLS, useValue: stills },
        { provide: VIDEO_COPIES, useValue: copies },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(AuthService).setSession(fakeToken('CLIENT', { id: userId }));
    outbox = TestBed.inject(OutboxService);
    clips = TestBed.inject(SetClipsService);
    uploads = TestBed.inject(SetUploadsService);
    if (uploadsFirst) void uploads.start();
    void outbox.start();
    void uploads.start();
    flushMicrotasks();
  }

  /** A scenario from a first launch on; ends with no request left over and the app closed */
  const scenario = (run: () => void) =>
    fakeAsync(() => {
      launch();
      run();
      http.verify();
      TestBed.resetTestingModule();
    });

  function film(setId = 's1', changes: Parameters<typeof recording>[0] = {}, workoutId = 'w1') {
    recorder.next = recording({ file: `${setId}.mp4`, ...changes });
    void clips.film({ setId, workoutId, exerciseName: 'Back Squat', weight: 100, reps: 5 });
    flushMicrotasks();
  }

  /** The user taps Upload video; gives why it was refused, if it was */
  function upload(setId = 's1'): string | null | undefined {
    let refused: string | null | undefined;
    void uploads.add(setId, 'Set 1').then((reason) => (refused = reason));
    flushMicrotasks();
    return refused;
  }

  const announced = (setId = 's1') =>
    http.expectOne((r) => r.method === 'POST' && r.url === videosUrl && r.body.setId === setId, `start of ${setId}`);
  const announcedWithoutSet = () =>
    http.expectOne((r) => r.method === 'POST' && r.url === videosUrl && !('setId' in r.body), 'start without a set');
  const confirmed = (id = videoId()) => http.expectOne({ method: 'POST', url: `${videosUrl}/${id}/confirm` });
  const deleted = (id: string) => http.expectOne({ method: 'DELETE', url: `${videosUrl}/${id}` });
  const lookedUp = () => http.expectOne({ method: 'GET', url: workoutUrl });
  const nothingSent = () => http.expectNone(() => true);

  /** The API's id for the set's clip */
  const videoId = (setId = 's1') => clips.forSet(setId)?.videoId ?? 'no id';

  /** 201: the video is stored, and its file goes to this session */
  function takes(request: TestRequest, { url = SESSION, expiresIn = DAY } = {}) {
    const expiresAt = new Date(Date.now() + expiresIn).toISOString();
    const session = { mode: 'resumable', method: 'PUT', url, chunkMultipleBytes: 262144, expiresAt };
    request.flush(
      { id: request.request.body.id, status: 'awaiting_upload', upload: session },
      { status: 201, statusText: 'Created' },
    );
    flushMicrotasks();
  }

  /** 200: the file has arrived */
  function has(request: TestRequest) {
    const start = request.request.url === videosUrl;
    request.flush({ id: 'v', status: 'uploaded', ...(start ? { upload: null } : {}) });
    flushMicrotasks();
  }

  function refuses(request: TestRequest, status: number, code?: string) {
    if (status) request.flush({ statusCode: status, code }, { status, statusText: 'Error' });
    else request.error(new ProgressEvent('error'), { status: 0, statusText: '' });
    flushMicrotasks();
  }

  function removes(request: TestRequest) {
    request.flush(null, { status: 204, statusText: 'No Content' });
    flushMicrotasks();
  }

  /** Films set s1 and has it on its way to storage */
  function send() {
    film();
    upload();
    takes(announced());
  }

  function phoneIsDone() {
    phone.finish('s1');
    flushMicrotasks();
  }

  function phoneFails(failure: Parameters<FakeVideoUploader['fail']>[1]) {
    phone.fail('s1', failure);
    flushMicrotasks();
  }

  /** ... and arrived */
  function arrive() {
    send();
    phoneIsDone();
    const id = videoId();
    has(confirmed(id));
    return id;
  }

  function resume() {
    platform.resume();
    flushMicrotasks();
  }

  function connect(connected: boolean) {
    platform.setConnected(connected);
    flushMicrotasks();
  }

  const status = (setId = 's1') => uploads.forSet(setId);
  const failed = (reason: RegExp, retry: boolean) => ({
    state: 'failed' as const,
    reason: jasmine.stringMatching(reason) as never,
    retry,
  });

  describe("the phone's copy of an uploaded video", () => {
    it('takes over the clip, so the player need not load it', scenario(() => {
      copies.keep.and.callFake(async () => {
        expect(recorder.files).toEqual(new Set(['s1.mp4']));
      });
      const id = arrive();
      expect(copies.keep).toHaveBeenCalledOnceWith(id, 's1.mp4');
      expect(clips.forSet('s1')).toBeUndefined();
      expect(status()).toEqual({ state: 'uploaded' });
    }));

    it('is not made of a video deleted meanwhile', scenario(() => {
      // The still takes a while, and the user deletes the video from the gallery
      let made!: (url: string) => void;
      stills.make.and.returnValue(new Promise((resolve) => (made = resolve)));
      const id = arrive();
      expect(copies.keep).not.toHaveBeenCalled();
      void clips.remove('s1');
      flushMicrotasks();
      made('http://localhost/stills/x.jpg');
      flushMicrotasks();
      expect(copies.keep).not.toHaveBeenCalled();
      expect(copies.kept.has(id)).toBeFalse();
    }));

    it('goes again when the video is deleted while it is made', scenario(() => {
      let moved!: () => void;
      copies.keep.and.returnValue(new Promise((resolve) => (moved = resolve)));
      const id = arrive();
      void clips.remove('s1');
      flushMicrotasks();
      moved();
      flushMicrotasks();
      expect(copies.remove).toHaveBeenCalledOnceWith(id);
    }));

    it('is done without when there is no room', scenario(() => {
      copies.keep.and.rejectWith(new Error('No room'));
      arrive();
      expect(recorder.files.size).toBe(0);
      expect(status()).toEqual({ state: 'uploaded' });
    }));
  });

  describe('the three states', () => {
    it('Uploading: announces the clip as it was filmed, hands the session to the phone and counts', scenario(() => {
      film();
      expect(status()).toBeUndefined();
      expect(upload()).toBeNull();
      expect(status()).toEqual({ state: 'uploading' });

      const request = announced();
      expect(request.request.body).toEqual({
        id: jasmine.stringMatching(UUID),
        setId: 's1',
        exerciseName: 'Back Squat',
        weight: 100,
        reps: 5,
        durationMs: 20_000,
        recordedAt: '2026-12-28T10:00:00.000Z',
        contentType: 'video/mp4',
        sizeBytes: 40 * 1024 * 1024,
      });
      expect(request.request.body.id).toBe(videoId());
      takes(request);
      expect(phone.start).toHaveBeenCalledOnceWith({
        id: 's1',
        url: SESSION,
        file: 's1.mp4',
        contentType: 'video/mp4',
        title: 'Set 1',
      });
      expect(status()).toEqual({ state: 'uploading', percent: 0 });
      phone.progress('s1', 42);
      expect(status()).toEqual({ state: 'uploading', percent: 42 });
      expect(recorder.files.size).toBe(1);
    }));

    it('Uploaded: once the API has the whole video, and only then the clip goes; nothing is asked after it', scenario(() => {
      send();
      phoneIsDone();
      const request = confirmed();
      expect(status()?.state).toBe('uploading');
      expect(recorder.files.size).toBe(1);

      has(request);
      expect(status()).toEqual({ state: 'uploaded' });
      expect(recorder.files.size).toBe(0);
      expect(clips.forSet('s1')).toBeUndefined();
      expect(phone.uploads.size).toBe(0);

      tick(60 * MINUTE);
      resume();
      nothingSent();
      launch();
      nothingSent();
      expect(status()).toEqual({ state: 'uploaded' });
    }));

    it('Upload failed: with Retry, which starts it again', scenario(() => {
      film();
      upload();
      refuses(announced(), 403);
      expect(status()).toEqual(failed(/account/, true));
      tick(60 * MINUTE);
      nothingSent();
      expect(recorder.files.size).toBe(1);

      void uploads.retry('s1');
      flushMicrotasks();
      expect(status()).toEqual({ state: 'uploading' });
      takes(announced());
      expect(phone.start).toHaveBeenCalledTimes(1);
    }));
  });

  describe('what it takes', () => {
    it('sends nothing unless asked to, set by set', scenario(() => {
      film('s1');
      film('s2');
      tick(60 * MINUTE);
      resume();
      nothingSent();
      upload('s1');
      takes(announced('s1'));
      expect(status('s2')).toBeUndefined();
      expect(phone.start).toHaveBeenCalledTimes(1);
    }));

    for (const { what, size } of [
      { what: 'below 1080p', size: { width: 1280, height: 720 } },
      { what: 'of unknown size', size: { width: undefined, height: undefined } },
    ]) {
      it(`uploads a clip ${what} too`, scenario(() => {
        film('s1', size);
        expect(upload()).toBeNull();
        takes(announced());
        expect(status()?.state).toBe('uploading');
      }));
    }

    it('gives a clip from an older version an id, stored before anything is sent, and leaves out what it lacks', scenario(() => {
      const { setId, workoutId, file, durationMs, sizeBytes, recordedAt } = {
        ...recording({ file: 'old.mp4' }),
        setId: 's1',
        workoutId: 'w1',
      };
      platform.data.set('set-clips.u1', JSON.stringify([{ setId, workoutId, file, durationMs, sizeBytes, recordedAt }]));
      recorder.files.add('old.mp4');
      launch();
      upload();
      const { body } = announced().request;
      expect(body.id).toMatch(UUID);
      expect(Object.keys(body).sort()).toEqual(['contentType', 'durationMs', 'id', 'recordedAt', 'setId', 'sizeBytes']);
      expect(platform.data.get('set-clips.u1')).toContain(body.id);
      launch();
      expect(announced().request.body).toEqual(body);
    }));

    it('asks to show its notification when the first video is sent, and goes on when denied', scenario(() => {
      phone.allowNotifications.and.rejectWith(new Error('denied'));
      expect(phone.allowNotifications).not.toHaveBeenCalled();
      send();
      expect(phone.allowNotifications).toHaveBeenCalledTimes(1);
      expect(phone.uploads.get('s1')?.state).toBe('running');
    }));

    it('says so when the wish could not be stored, and sends nothing', scenario(() => {
      film();
      platform.storage.set = () => Promise.reject(new Error('disk full'));
      expect(upload()).toBeTruthy();
      expect(status()).toBeUndefined();
      nothingSent();
    }));

    it('keeps the uploaded video while a newer one of its set is only on the phone', scenario(() => {
      const id = arrive();
      film('s1', { file: 'again.mp4' });
      expect(status()).toBeUndefined();
      expect(uploads.uploadedOf('s1')?.videoId).toBe(id);
      // Deleting that clip says nothing about the video that was uploaded
      void clips.remove('s1');
      flushMicrotasks();
      nothingSent();
      expect(status()).toEqual({ state: 'uploaded' });
    }));

    it('replaces the uploaded video once the user uploads another one: deletes the old one first', scenario(() => {
      const id = arrive();
      film('s1', { file: 'again.mp4' });
      expect(upload()).toBeNull();
      expect(status()?.state).toBe('uploading');
      const cache = TestBed.inject(ReadCacheService);
      void cache.start();
      flushMicrotasks();
      const page = { videos: [{ id }, { id: 'other' }], nextCursor: null };
      cache.read('videos', of(page)).subscribe();
      const deletion = deleted(id);
      http.expectNone((r) => r.method === 'POST');
      expect(uploads.isDiscarded(id)).toBeTrue();
      removes(deletion);
      expect(cache.get<typeof page>('videos')!.videos).toEqual([{ id: 'other' }]);
      // Still so once it is gone: a list from before may have it
      expect(uploads.isDiscarded(id)).toBeTrue();
      expect(uploads.uploadedIds()).toEqual([]);
      takes(announced());
      const next = videoId();
      expect(next).not.toBe(id);
      phoneIsDone();
      has(confirmed(next));
      expect(status()).toEqual({ state: 'uploaded' });
      expect(uploads.uploadedOf('s1')?.videoId).toBe(next);
      expect(recorder.files.size).toBe(0);
    }));

    it('tells a list from before that a video deleted from its set is gone', scenario(() => {
      const id = arrive();
      void uploads.forgetVideo(id);
      flushMicrotasks();
      expect(uploads.uploadedOf('s1')).toBeUndefined();
      expect(uploads.isDiscarded(id)).toBeTrue();
    }));

    it('still deletes the old video before the new one after a kill while offline', scenario(() => {
      const id = arrive();
      film('s1', { file: 'again.mp4' });
      platform.connected = false;
      upload();
      launch();
      nothingSent();
      platform.setConnected(true);
      flushMicrotasks();
      removes(deleted(id));
      takes(announced());
      expect(status()?.state).toBe('uploading');
    }));
  });

  describe('which sets have a video', () => {
    it('counts one on the phone and one uploaded, each set once, also after a kill', scenario(() => {
      expect(uploads.hasVideo('s1')).toBeFalse();
      expect(uploads.countForWorkout('w1')).toBe(0);
      const id = arrive();
      expect(clips.forSet('s1')).toBeUndefined();
      expect(uploads.hasVideo('s1')).toBeTrue();
      film('s2');
      film('s9', {}, 'w9');
      expect(uploads.countForWorkout('w1')).toBe(2);
      film('s1', { file: 'again.mp4' });
      expect(uploads.countForWorkout('w1')).toBe(2);
      launch();
      expect(uploads.countForWorkout('w1')).toBe(2);
      expect(uploads.uploadedOf('s1')?.video).toEqual({
        id,
        exerciseName: 'Back Squat',
        weight: 100,
        reps: 5,
        recordedAt: '2026-12-28T10:00:00.000Z',
      });
      launch('u2');
      expect(uploads.countForWorkout('w1')).toBe(0);
    }));

    it('says when a video has arrived', scenario(() => {
      const seen: string[] = [];
      uploads.arrived$.subscribe((video) => seen.push(video.id));
      expect(seen).toEqual([]);
      const id = arrive();
      expect(seen).toEqual([id]);
    }));

    it('forgets an uploaded video that is deleted at the API, and only that one', scenario(() => {
      const id = arrive();
      void uploads.forgetVideo('another');
      flushMicrotasks();
      expect(uploads.hasVideo('s1')).toBeTrue();
      void uploads.forgetVideo(id);
      flushMicrotasks();
      expect(uploads.hasVideo('s1')).toBeFalse();
      expect(status()).toBeUndefined();
      nothingSent();
    }));
  });

  describe('the still of a video', () => {
    it('is made before the clip goes, and stays with the uploaded video', scenario(() => {
      stills.make.and.callFake(async (id: string) => {
        expect(recorder.files).toEqual(new Set(['s1.mp4']));
        return stills.add(id);
      });
      const id = arrive();
      expect(stills.make).toHaveBeenCalledOnceWith(id, { file: 's1.mp4' });
      expect(recorder.files.size).toBe(0);
      expect(stills.ids()).toEqual([id]);
    }));

    it("doesn't hold up the end of an upload for long", scenario(() => {
      stills.make.and.returnValue(new Promise(() => undefined));
      arrive();
      expect(recorder.files.size).toBe(1);
      tick(10_000);
      expect(recorder.files.size).toBe(0);
      expect(status()).toEqual({ state: 'uploaded' });
    }));

    it('goes when the video is replaced', scenario(() => {
      const id = arrive();
      film('s1', { file: 'again.mp4' });
      upload();
      expect(stills.ids()).toEqual([]);
      removes(deleted(id));
      takes(announced());
    }));
  });

  describe('the removal of a set from a locked workout', () => {
    const removal = () => http.expectOne({ method: 'DELETE', url: resultUrl });
    const removeSet = () => {
      void outbox.enqueue({ method: 'DELETE', path: '/workouts/w1/sets/s1', workoutId: 'w1', label: 'Leg day' });
      flushMicrotasks();
    };
    const isKept = () => {
      nothingSent();
      expect(clips.forSet('s1')).toBeDefined();
      expect(recorder.files.size).toBe(1);
    };

    it('takes its uploaded video along: the API deletes that itself', scenario(() => {
      arrive();
      removeSet();
      expect(uploads.uploadedOf('s1')).toBeDefined();
      removal().flush({});
      flushMicrotasks();
      expect(uploads.uploadedOf('s1')).toBeUndefined();
      nothingSent();
    }));

    for (const code of ['SET_NOT_FOUND', 'WORKOUT_NOT_FOUND']) {
      it(`deletes its uploaded video at the API when the set had gone another way (${code})`, scenario(() => {
        const id = arrive();
        removeSet();
        refuses(removal(), 404, code);
        expect(uploads.uploadedOf('s1')).toBeUndefined();
        expect(uploads.isDiscarded(id)).toBeTrue();
        expect(stills.ids()).toEqual([]);
        refuses(deleted(id), 404, 'VIDEO_NOT_FOUND');
        nothingSent();
      }));
    }

    for (const status of [403, 404]) {
      it(`leaves its videos alone when it is refused (${status}): the set is still there`, scenario(() => {
        const id = arrive();
        film('s1', { file: 'again.mp4' });
        removeSet();
        refuses(removal(), status);
        isKept();
        expect(uploads.uploadedOf('s1')?.videoId).toBe(id);
      }));
    }

    it('deletes the video on the phone only after the answer, also after a kill', scenario(() => {
      film();
      platform.setConnected(false);
      removeSet();
      refuses(removal(), 0);
      isKept();
      launch();
      refuses(removal(), 0);
      isKept();
      platform.setConnected(true);
      flushMicrotasks();
      removal().flush({});
      flushMicrotasks();
      expect(clips.forSet('s1')).toBeUndefined();
      expect(recorder.files.size).toBe(0);
    }));
  });

  describe('a set that is not on the server yet', () => {
    const save = () => {
      void outbox.enqueue({ method: 'PATCH', path: '/workouts/w1/sets/s1', body: { made: null }, workoutId: 'w1', label: 'Leg day' });
      flushMicrotasks();
    };
    const saved = () => http.expectOne(resultUrl);
    const answer = (request: TestRequest) => {
      request.flush({});
      flushMicrotasks();
    };
    /** GET /workouts/w1 with these sets */
    const workoutWith = (...ids: string[]) => ({ id: 'w1', exercises: [{ id: 'c1', sets: ids.map((id) => ({ id })) }] });
    const lists = (request: TestRequest, ...ids: string[]) => {
      request.flush(workoutWith(...ids));
      flushMicrotasks();
    };

    it('waits for the outbox to save it, then is announced and started once', scenario(() => {
      platform.setConnected(false);
      save();
      refuses(saved(), 0);
      film();
      expect(upload()).toBeNull();
      expect(status()).toEqual({ state: 'uploading', waiting: 'connection' });
      nothingSent();

      connect(true);
      http.expectNone(videosUrl);
      answer(saved());
      takes(announced());
      expect(phone.start).toHaveBeenCalledTimes(1);
      expect(status()).toEqual({ state: 'uploading', percent: 0 });
    }));

    it('also after the app was killed while offline', scenario(() => {
      platform.setConnected(false);
      save();
      refuses(saved(), 0);
      film();
      upload();
      platform.connected = true;
      launch();
      expect(status()?.state).toBe('uploading');
      http.expectNone(videosUrl);
      answer(saved());
      takes(announced());
      expect(phone.start).toHaveBeenCalledTimes(1);
    }));

    it('goes on at the next resume when the app is not on screen by then', scenario(() => {
      platform.setConnected(false);
      film();
      upload();
      phone.visible = false;
      connect(true);
      nothingSent();
      phone.visible = true;
      resume();
      takes(announced());
      expect(phone.start).toHaveBeenCalledTimes(1);
    }));

    it('keeps its set while a save of the workout is still waiting', scenario(() => {
      film();
      upload();
      const early = announced();
      save();
      refuses(early, 404, 'SET_NOT_FOUND');
      http.expectNone(workoutUrl);
      http.expectNone(videosUrl);
      answer(saved());
      takes(announced());
      expect(phone.start).toHaveBeenCalledTimes(1);
    }));

    it('keeps its set, and asks again later, when the workout does have it', scenario(() => {
      film();
      upload();
      refuses(announced(), 404, 'SET_NOT_FOUND');
      lists(lookedUp(), 's0', 's1');
      http.expectNone(videosUrl);
      expect(status()).toEqual({ state: 'uploading' });
      tick(30_000);
      takes(announced());
    }));

    it('keeps its set when a save was refused in this run: the logger still shows it and sends it with the next change', scenario(() => {
      film();
      save();
      refuses(saved(), 400);
      upload();
      refuses(announced(), 404, 'SET_NOT_FOUND');
      nothingSent();
      expect(status()).toEqual({ state: 'uploading' });
      save();
      answer(saved());
      takes(announced());
      expect(status()).toEqual({ state: 'uploading', percent: 0 });
    }));

    /** The API refuses a save, and then says that it has no such set */
    function refusedSave() {
      film();
      save();
      refuses(saved(), 400);
      upload();
      refuses(announced(), 404, 'SET_NOT_FOUND');
      nothingSent();
    }

    const saveWorkout = (body: object) => {
      void outbox.enqueue({ method: 'PATCH', path: '/workouts/w1', body, workoutId: 'w1', label: 'Leg day' });
      flushMicrotasks();
      answer(http.expectOne({ method: 'PATCH', url: workoutUrl }));
    };

    it('forgets the refused save once a later save of the sets came through', scenario(() => {
      refusedSave();
      saveWorkout({ exercises: [] });
      refuses(announced(), 404, 'SET_NOT_FOUND');
      lists(lookedUp(), 's2');
      takes(announcedWithoutSet());
    }));

    it('keeps its set when that later save had no sets in it', scenario(() => {
      refusedSave();
      saveWorkout({ name: 'Heavy day' });
      refuses(announced(), 404, 'SET_NOT_FOUND');
      nothingSent();
      expect(status()?.state).toBe('uploading');
    }));

    it('keeps its set when only the removal of another set came through', scenario(() => {
      refusedSave();
      void outbox.enqueue({ method: 'DELETE', path: '/workouts/w1/sets/s2', workoutId: 'w1', label: 'Leg day' });
      flushMicrotasks();
      answer(http.expectOne({ method: 'DELETE', url: `${workoutUrl}/sets/s2` }));
      refuses(announced(), 404, 'SET_NOT_FOUND');
      nothingSent();
      expect(status()?.state).toBe('uploading');
    }));

    for (const code of [0, 401, 500]) {
      it(`keeps its set while the workout can't be read (${code || 'no answer'})`, scenario(() => {
        film();
        upload();
        refuses(announced(), 404, 'SET_NOT_FOUND');
        refuses(lookedUp(), code);
        http.expectNone(videosUrl);
        expect(status()?.state).toBe('uploading');
        resume();
        takes(announced());
      }));
    }

    it("keeps its set after a 404 that isn't the API's, e.g. a gateway's page", scenario(() => {
      film();
      upload();
      refuses(announced(), 404, 'SET_NOT_FOUND');
      lookedUp().flush('<html>Not found</html>', { status: 404, statusText: 'Not Found' });
      flushMicrotasks();
      http.expectNone(videosUrl);
      tick(30_000);
      takes(announced());
    }));

    it('keeps its set when a save is queued while the workout is read', scenario(() => {
      film();
      upload();
      refuses(announced(), 404, 'SET_NOT_FOUND');
      const read = lookedUp();
      save();
      lists(read, 's2');
      http.expectNone(videosUrl);
      answer(saved());
      takes(announced());
    }));

    for (const { what, first } of [
      { what: 'before the workout is read', first: () => undefined },
      { what: 'while the workout is read', first: () => refuses(announced(), 404, 'SET_NOT_FOUND') },
    ]) {
      it(`keeps its set when a save is queued and answered ${what}`, scenario(() => {
        film();
        upload();
        first();
        const request = http.expectOne((r) => r.url === videosUrl || r.url === workoutUrl);
        save();
        answer(saved());
        // Answered from before the save
        if (request.request.method === 'GET') lists(request, 's2');
        else refuses(request, 404, 'SET_NOT_FOUND');
        http.expectNone(workoutUrl);
        takes(announced());
      }));
    }

    for (const { what, gone } of [
      { what: 'the workout is gone', gone: () => refuses(lookedUp(), 404) },
      { what: 'the workout no longer has the set', gone: () => lists(lookedUp(), 's2') },
    ]) {
      it(`sends the same video without its set when ${what}`, scenario(() => {
        film();
        upload();
        const first = announced();
        const { setId: _gone, ...rest } = first.request.body;
        refuses(first, 404, 'SET_NOT_FOUND');
        gone();
        const second = announcedWithoutSet();
        expect(second.request.body).toEqual(rest);
        takes(second);
        phoneIsDone();
        has(confirmed());
        expect(status()).toEqual({ state: 'uploaded' });
      }));
    }
  });

  describe('after the app was killed', () => {
    it('before the video was announced: announces it', scenario(() => {
      platform.setConnected(false);
      film();
      upload();
      platform.connected = true;
      launch();
      takes(announced());
      expect(phone.start).toHaveBeenCalledTimes(1);
    }));

    it('while it was being announced: announces the same video again', scenario(() => {
      film();
      upload();
      const { body } = announced().request;
      launch();
      const again = announced();
      expect(again.request.body).toEqual(body);
      takes(again);
      expect(phone.start).toHaveBeenCalledTimes(1);
      expect(recorder.files.size).toBe(1);
    }));

    it('while the phone uploads: follows that upload, with no second announcement or start', scenario(() => {
      send();
      phone.progress('s1', 60);
      launch();
      nothingSent();
      expect(phone.start).toHaveBeenCalledTimes(1);
      expect(status()).toEqual({ state: 'uploading', percent: 60 });
      phoneIsDone();
      has(confirmed());
      expect(status()).toEqual({ state: 'uploaded' });
    }));

    it('when the upload finished meanwhile: confirms it', scenario(() => {
      send();
      phone.appKilled();
      phone.finish('s1');
      launch();
      expect(recorder.files.size).toBe(1);
      has(confirmed());
      expect(status()).toEqual({ state: 'uploaded' });
      expect(recorder.files.size).toBe(0);
      expect(phone.start).toHaveBeenCalledTimes(1);
    }));

    it('while it was being confirmed: confirms it again', scenario(() => {
      send();
      phoneIsDone();
      confirmed();
      launch();
      expect(recorder.files.size).toBe(1);
      has(confirmed());
      expect(status()).toEqual({ state: 'uploaded' });
    }));

    for (const { what, left } of [
      { what: 'the phone knows nothing of it', left: () => phone.uploads.clear() },
      { what: 'it was stopped', left: () => phone.fail('s1', 'stopped') },
    ]) {
      it(`when ${what}: announces it again and goes on`, scenario(() => {
        send();
        phone.appKilled();
        left();
        launch();
        takes(announced());
        expect(phone.start).toHaveBeenCalledTimes(2);
        expect(phone.uploads.get('s1')?.state).toBe('running');
        expect(recorder.files.size).toBe(1);
      }));
    }

    it('when the server already has the video: sends nothing and deletes the clip', scenario(() => {
      send();
      phone.uploads.clear();
      launch();
      has(announced());
      expect(phone.start).toHaveBeenCalledTimes(1);
      expect(status()).toEqual({ state: 'uploaded' });
      expect(recorder.files.size).toBe(0);
    }));

    it('between the end of the upload and the deletion of the clip: deletes it now', scenario(() => {
      send();
      // The app's last act was to store that the video has arrived
      const clipOf = platform.data.get('set-clips.u1')!;
      phoneIsDone();
      has(confirmed());
      platform.data.set('set-clips.u1', clipOf);
      recorder.files.add('s1.mp4');
      phone.uploads.set('s1', { id: 's1', file: 's1.mp4', state: 'done', sent: 100, total: 100 });

      launch();
      expect(recorder.files.size).toBe(0);
      expect(clips.forSet('s1')).toBeUndefined();
      expect(phone.uploads.size).toBe(0);
      expect(status()).toEqual({ state: 'uploaded' });
      nothingSent();
    }));

    it('stops an upload that belongs to no set any more', scenario(() => {
      phone.uploads.set('gone', { id: 'gone', file: 'gone.mp4', state: 'running', sent: 1, total: 100 });
      launch();
      expect(phone.uploads.size).toBe(0);
    }));
  });

  describe('trouble', () => {
    it('keeps the clip while it is not stored that the video has arrived', scenario(() => {
      send();
      phoneIsDone();
      const { set } = platform.storage;
      platform.storage.set = () => Promise.reject(new Error('disk full'));
      has(confirmed());
      expect(recorder.files.size).toBe(1);
      platform.storage.set = set;
      resume();
      has(confirmed());
      expect(status()).toEqual({ state: 'uploaded' });
      expect(recorder.files.size).toBe(0);
    }));

    for (const [code, name] of [[0], [408], [429], [500], [503, 'VIDEO_STORAGE_OFF'], [503, 'VIDEO_STORAGE_UNAVAILABLE']] as [number, string?][]) {
      it(`tries again by itself after ${name ?? (code || 'no answer')}, waiting longer each time`, scenario(() => {
        film();
        upload();
        refuses(announced(), code, name);
        expect(status()?.state).toBe('uploading');
        tick(29_000);
        nothingSent();
        tick(1_000);
        refuses(announced(), code, name);
        tick(59_000);
        nothingSent();
        tick(1_000);
        expect(recorder.files.size).toBe(1);
        takes(announced());
        expect(status()).toEqual({ state: 'uploading', percent: 0 });
      }));
    }

    it('waits at most 5 minutes between tries', scenario(() => {
      film();
      upload();
      refuses(announced(), 503);
      for (const seconds of [30, 60, 120, 240, 300, 300]) {
        tick(seconds * 1000 - 1);
        nothingSent();
        tick(1);
        refuses(announced(), 503);
      }
    }));

    it('keeps the clip and confirms again when the confirmation gets no answer', scenario(() => {
      send();
      phoneIsDone();
      refuses(confirmed(), 0);
      expect(status()).toEqual(jasmine.objectContaining({ state: 'uploading', waiting: 'connection' }));
      expect(recorder.files.size).toBe(1);
      tick(30_000);
      refuses(confirmed(), 503, 'VIDEO_STORAGE_UNAVAILABLE');
      tick(60_000);
      has(confirmed());
      expect(status()).toEqual({ state: 'uploaded' });
      expect(phone.start).toHaveBeenCalledTimes(1);
    }));

    it('asks the API again when it has not seen the file, and gives up after the third time', scenario(() => {
      send();
      for (let times = 1; times < 3; times++) {
        phoneIsDone();
        refuses(confirmed(), 409, 'VIDEO_NOT_ARRIVED');
        tick(5 * MINUTE);
        const request = announced();
        // The second time the same session has brought nothing again, so it takes a new one
        expect(!!request.request.body.sessionGone).toBe(times === 2);
        takes(request);
      }
      phoneIsDone();
      refuses(confirmed(), 409, 'VIDEO_NOT_ARRIVED');
      expect(status()).toEqual(failed(/couldn't/, true));
      expect(recorder.files.size).toBe(1);
    }));

    for (const { what, answer } of [
      { what: 'without a status', answer: { upload: null } },
      { what: 'that still waits for the file', answer: { status: 'awaiting_upload', upload: null } },
      { what: 'that is empty', answer: null },
    ]) {
      it(`keeps the clip after a start answer ${what}, and asks again later`, scenario(() => {
        film();
        upload();
        announced().flush(answer);
        flushMicrotasks();
        expect(status()?.state).toBe('uploading');
        expect(recorder.files.size).toBe(1);
        expect(phone.start).not.toHaveBeenCalled();
        tick(30_000);
        announced().flush(answer);
        flushMicrotasks();
        tick(59_000);
        nothingSent();
        tick(1_000);
        has(announced());
        expect(status()).toEqual({ state: 'uploaded' });
      }));

      it(`keeps the clip after a confirm answer ${what}, and asks again later`, scenario(() => {
        send();
        phoneIsDone();
        confirmed().flush(answer);
        flushMicrotasks();
        expect(status()?.state).toBe('uploading');
        expect(recorder.files.size).toBe(1);
        tick(30_000);
        has(confirmed());
        expect(status()).toEqual({ state: 'uploaded' });
        expect(phone.start).toHaveBeenCalledTimes(1);
      }));
    }

    it('tries again as soon as the network is back', scenario(() => {
      film();
      upload();
      refuses(announced(), 0);
      connect(false);
      expect(status()).toEqual({ state: 'uploading', waiting: 'connection' });
      connect(true);
      takes(announced());
    }));

    it('says that a running upload waits for a connection', scenario(() => {
      send();
      phone.progress('s1', 42);
      connect(false);
      expect(status()).toEqual({ state: 'uploading', waiting: 'connection', percent: 42 });
    }));

    for (const { what, answer, reason, retry } of [
      { what: "the account can't upload", answer: [403], reason: /account/, retry: true },
      { what: 'the video is too large', answer: [413], reason: /large.*still on this phone/, retry: false },
      { what: 'the API refuses the details', answer: [400], reason: /couldn't take/, retry: true },
      { what: 'the set already has another video', answer: [409, 'SET_HAS_VIDEO'], reason: /another video/, retry: true },
      { what: 'the API knows the id with another file', answer: [409, 'VIDEO_DIFFERS'], reason: /still on this phone/, retry: false },
    ] as { what: string; answer: [number, string?]; reason: RegExp; retry: boolean }[]) {
      it(`fails for good when ${what}, keeps the clip and deletes nothing`, scenario(() => {
        film();
        upload();
        refuses(announced(), ...answer);
        expect(status()).toEqual(failed(reason, retry));
        tick(60 * MINUTE);
        resume();
        nothingSent();
        expect(recorder.files.size).toBe(1);
        launch();
        expect(status()?.state).toBe('failed');
      }));
    }

    it('fails without Retry when the file is gone', scenario(() => {
      send();
      phoneFails('file_missing');
      expect(status()).toEqual(failed(/gone/, false));
      http.expectNone(videosUrl);
    }));

    it('says that the session is gone, also after a kill, until the API has given an answer', scenario(() => {
      film();
      upload();
      const first = announced();
      expect('sessionGone' in first.request.body).toBeFalse();
      takes(first);
      phoneFails('session_gone');
      expect(status()?.state).toBe('uploading');
      expect(announced().request.body.sessionGone).toBeTrue();
      launch();
      const again = announced();
      expect(again.request.body.sessionGone).toBeTrue();
      refuses(again, 503);
      tick(30_000);
      const answered = announced();
      expect(answered.request.body.sessionGone).toBeTrue();
      takes(answered, { url: `${SESSION}-new` });
      expect(phone.start.calls.mostRecent().args[0].url).toBe(`${SESSION}-new`);

      phoneFails('stopped');
      tick(5 * MINUTE);
      expect('sessionGone' in announced().request.body).toBeFalse();
    }));

    it('gives up after the phone failed three times, and Retry starts over', scenario(() => {
      send();
      for (let failures = 1; failures < 3; failures++) {
        phoneFails('session_gone');
        tick(5 * MINUTE);
        takes(announced());
      }
      phoneFails('session_gone');
      expect(status()).toEqual(failed(/phone couldn't/, true));
      void uploads.retry('s1');
      flushMicrotasks();
      takes(announced());
      expect(status()).toEqual({ state: 'uploading', percent: 0 });
    }));

    it("starts a session that has expired by the phone's clock, which may be wrong", scenario(() => {
      film();
      upload();
      takes(announced(), { expiresIn: -DAY });
      expect(phone.start).toHaveBeenCalledTimes(1);
      expect(status()).toEqual({ state: 'uploading', percent: 0 });
    }));

    it("doesn't count sessions that ended after days without a connection as failures of the phone", scenario(() => {
      send();
      for (let week = 1; week <= 4; week++) {
        tick(7 * DAY);
        phoneFails('session_gone');
        takes(announced(), { url: `${SESSION}-${week}` });
        expect(phone.start.calls.mostRecent().args[0].url).toBe(`${SESSION}-${week}`);
        expect(status()).toEqual({ state: 'uploading', percent: 0 });
      }
      expect(recorder.files.size).toBe(1);
    }));

    it('confirms once the network is back, whichever listener hears it first', scenario(() => {
      send();
      phone.finish('s1');
      launch('u1', { uploadsFirst: true });
      refuses(confirmed(), 0);
      platform.setConnected(false, flushMicrotasks);
      tick(60 * MINUTE);
      nothingSent();
      platform.setConnected(true, flushMicrotasks);
      has(confirmed());
      expect(status()).toEqual({ state: 'uploaded' });
    }));

    it('announces once the network is back, whichever listener hears it first', scenario(() => {
      launch('u1', { uploadsFirst: true });
      platform.setConnected(false, flushMicrotasks);
      film();
      upload();
      nothingSent();
      platform.setConnected(true, flushMicrotasks);
      takes(announced());
      expect(status()).toEqual({ state: 'uploading', percent: 0 });
    }));

    for (const state of ['done', 'running', 'failed'] as const) {
      it(`takes nothing from an upload of an earlier clip that is still ${state}: cancels it and sends the new one`, scenario(() => {
        phone.uploads.set('s1', { id: 's1', file: 'earlier.mp4', state, sent: 100, total: 100 });
        film();
        upload();
        expect(phone.cancel).toHaveBeenCalledOnceWith('s1');
        expect(recorder.files).toEqual(new Set(['s1.mp4']));
        expect(status()).toEqual({ state: 'uploading' });
        takes(announced());
        expect(phone.uploads.get('s1')).toEqual(jasmine.objectContaining({ file: 's1.mp4', state: 'running' }));
        expect(status()).toEqual({ state: 'uploading', percent: 0 });
      }));
    }

    it("doesn't count the bytes of an earlier clip", scenario(() => {
      film();
      upload();
      const request = announced();
      phone.uploads.set('s1', { id: 's1', file: 'earlier.mp4', state: 'running', sent: 0, total: 100 });
      phone.progress('s1', 70);
      expect(status()).toEqual({ state: 'uploading' });
      takes(request);
      expect(status()).toEqual({ state: 'uploading', percent: 0 });
    }));

    it('stops an upload of an earlier clip at the start of the app', scenario(() => {
      send();
      phone.appKilled();
      phone.uploads.set('s1', { id: 's1', file: 'earlier.mp4', state: 'done', sent: 100, total: 100 });
      launch();
      expect(recorder.files).toEqual(new Set(['s1.mp4']));
      takes(announced());
      expect(status()).toEqual({ state: 'uploading', percent: 0 });
    }));

    it('waits for the screen when the phone refuses to start in the background', scenario(() => {
      film();
      upload();
      const request = announced();
      phone.refuseNext = 'NOT_ON_SCREEN';
      takes(request);
      expect(status()?.state).toBe('uploading');
      expect(phone.uploads.size).toBe(0);
      resume();
      takes(announced());
      expect(phone.uploads.get('s1')?.state).toBe('running');
    }));

    it('changes nothing while the phone cannot say what it is doing', scenario(() => {
      send();
      phone.list.and.rejectWith(new Error('no answer'));
      launch();
      tick(MINUTE);
      nothingSent();
      expect(status()?.state).toBe('uploading');
      expect(recorder.files.size).toBe(1);
    }));
  });

  describe('a file of the wrong size', () => {
    for (const { what, heard } of [
      {
        what: 'when it is confirmed',
        heard: () => {
          phoneIsDone();
          return confirmed();
        },
      },
      {
        what: 'when it is announced again',
        heard: () => {
          phone.uploads.clear();
          launch();
          return announced();
        },
      },
    ]) {
      it(`${what}: deletes that video and starts again with a new id`, scenario(() => {
        send();
        const old = videoId();
        refuses(heard(), 409, 'VIDEO_WRONG_SIZE');
        http.expectNone(videosUrl);
        removes(deleted(old));
        const again = announced();
        expect(again.request.body.id).toMatch(UUID);
        expect(again.request.body.id).not.toBe(old);
        expect(videoId()).toBe(again.request.body.id);
        takes(again);
        expect(phone.start).toHaveBeenCalledTimes(2);
        expect(status()).toEqual({ state: 'uploading', percent: 0 });
        expect(recorder.files.size).toBe(1);
      }));
    }

    it('gives up after the third time, so it cannot go on for ever', scenario(() => {
      send();
      for (let times = 1; times <= 3; times++) {
        const old = videoId();
        phoneIsDone();
        refuses(confirmed(), 409, 'VIDEO_WRONG_SIZE');
        removes(deleted(old));
        tick(5 * MINUTE);
        if (times < 3) takes(announced());
      }
      nothingSent();
      expect(status()?.state).toBe('failed');
      expect(recorder.files.size).toBe(1);
    }));
  });

  describe('a video that was deleted at the server', () => {
    for (const { what, heard } of [
      {
        what: 'when it is announced',
        heard: () => {
          upload();
          refuses(announced(), 410, 'VIDEO_DELETED');
        },
      },
      {
        what: 'when it is confirmed',
        heard: () => {
          upload();
          takes(announced());
          phoneIsDone();
          refuses(confirmed(), 404, 'VIDEO_NOT_FOUND');
        },
      },
    ]) {
      it(`${what}: stops, and keeps the clip for the user to upload again as a new video`, scenario(() => {
        film();
        heard();
        expect(status()).toBeUndefined();
        expect(recorder.files.size).toBe(1);
        expect(phone.uploads.size).toBe(0);
        tick(60 * MINUTE);
        nothingSent();
        upload();
        const { body } = announced().request;
        expect(body.id).toMatch(UUID);
        expect(body.id).toBe(videoId());
      }));

      it(`${what}: the new id is another one, also after a kill`, scenario(() => {
        film();
        const old = videoId();
        heard();
        const now = videoId();
        expect(now).toMatch(UUID);
        expect(now).not.toBe(old);
        launch();
        expect(videoId()).toBe(now);
        nothingSent();
      }));
    }
  });

  describe('records it cannot read', () => {
    for (const [what, stored] of [
      ['of an earlier build', JSON.stringify([{ setId: 's1', workoutId: 'w1', file: 's1.mp4', title: 'Set 1', stage: 'analysing', failures: 0 }])],
      ['that are broken', '{"uploads'],
      ['that are empty', 'null'],
    ]) {
      it(`${what} neither show nor hold up an upload`, scenario(() => {
        platform.data.set('set-uploads.u1', stored);
        launch();
        expect(status()).toBeUndefined();
        send();
        expect(status()).toEqual({ state: 'uploading', percent: 0 });
      }));
    }
  });

  describe('one at a time', () => {
    it('announces and starts once, however many events come meanwhile', scenario(() => {
      film();
      upload();
      const request = announced();
      platform.resume();
      platform.setConnected(true);
      void uploads.start();
      flushMicrotasks();
      takes(request);
      nothingSent();
      expect(phone.start).toHaveBeenCalledTimes(1);
    }));

    it("doesn't lose a finished upload while another set is being announced", scenario(() => {
      send();
      film('s2');
      upload('s2');
      const second = announced('s2');
      phoneIsDone();
      takes(second);
      has(confirmed());
      expect(status('s1')).toEqual({ state: 'uploaded' });
      expect(status('s2')).toEqual({ state: 'uploading', percent: 0 });
      expect(recorder.files).toEqual(new Set(['s2.mp4']));
    }));
  });

  describe('deleting', () => {
    const remove = () => {
      void clips.remove('s1');
      flushMicrotasks();
    };

    for (const { what, gone } of [
      { what: 'the video', gone: () => clips.remove('s1') },
      { what: 'the set', gone: () => clips.keepSets('w1', ['s2']) },
      { what: 'the workout', gone: () => clips.keepSets('w1', []) },
    ]) {
      it(`${what} stops a running upload, drops its record and deletes the video at the server`, scenario(() => {
        send();
        const id = videoId();
        void gone();
        flushMicrotasks();
        expect(phone.uploads.size).toBe(0);
        expect(status()).toBeUndefined();
        expect(recorder.files.size).toBe(0);
        removes(deleted(id));
        launch();
        nothingSent();
        expect(status()).toBeUndefined();
      }));

      it(`${what} while it is being announced starts nothing, and deletes the video after the answer`, scenario(() => {
        film();
        upload();
        const id = videoId();
        const request = announced();
        void gone();
        flushMicrotasks();
        nothingSent();
        takes(request);
        expect(phone.uploads.size).toBe(0);
        expect(status()).toBeUndefined();
        removes(deleted(id));
      }));

      it(`${what} asks nothing of the server when the video was never announced`, scenario(() => {
        connect(false);
        film();
        upload();
        void gone();
        flushMicrotasks();
        connect(true);
        nothingSent();
      }));
    }

    it('the account stops its uploads and forgets their deletions: the API deletes the videos itself', scenario(() => {
      send();
      film('s2');
      upload('s2');
      takes(announced('s2'));
      connect(false);
      remove();
      void clips.forget('u1');
      flushMicrotasks();
      expect(phone.uploads.size).toBe(0);
      expect(recorder.files.size).toBe(0);
      expect(status('s2')).toBeUndefined();
      expect([...platform.data.keys()].filter((key) => key.includes('u1'))).toEqual([]);
      connect(true);
      launch();
      nothingSent();
    }));

    it('also deletes a video whose upload has failed', scenario(() => {
      send();
      phoneFails('file_missing');
      const id = videoId();
      remove();
      removes(deleted(id));
    }));

    for (const code of ['SET_HAS_VIDEO', 'VIDEO_DIFFERS']) {
      it(`deletes nothing at the server after ${code}: the video there isn't this one`, scenario(() => {
        film();
        upload();
        refuses(announced(), 409, code);
        remove();
        nothingSent();
        expect(status()).toBeUndefined();
      }));
    }

    it('stores the deletion before it does anything else', scenario(() => {
      send();
      const id = videoId();
      // The app is killed while the phone is asked to stop the upload
      phone.cancel.and.callFake(() => new Promise<void>(() => undefined));
      remove();
      phone.cancel.and.resolveTo();
      launch();
      removes(deleted(id));
    }));

    it('deletes the video also when the app was killed right after the clip was deleted', scenario(() => {
      send();
      const id = videoId();
      platform.data.delete('set-clips.u1');
      launch();
      expect(status()).toBeUndefined();
      removes(deleted(id));
    }));

    for (const { what, left } of [
      { what: 'gone', left: () => platform.data.delete('set-clips.u1') },
      {
        what: 'another one',
        left: () => platform.data.set('set-clips.u1', platform.data.get('set-clips.u1')!.replace('s1.mp4', 'again.mp4')),
      },
    ]) {
      it(`drops a failed upload whose clip is ${what} after a kill, and deletes its video`, scenario(() => {
        send();
        phoneFails('file_missing');
        const id = videoId();
        left();
        launch();
        expect(status()).toBeUndefined();
        removes(deleted(id));
        launch();
        nothingSent();
        expect(status()).toBeUndefined();
      }));
    }

    it('drops a failed upload whose clip is gone after a kill, and asks nothing when it was never announced', scenario(() => {
      film();
      upload();
      refuses(announced(), 403);
      platform.data.delete('set-clips.u1');
      launch();
      expect(status()).toBeUndefined();
      nothingSent();
    }));

    for (const { what, answer } of [
      { what: 'has arrived', answer: (request: TestRequest) => has(request) },
      { what: 'has not arrived', answer: (request: TestRequest) => refuses(request, 409, 'VIDEO_NOT_ARRIVED') },
    ]) {
      it(`while it is being confirmed deletes the video after the answer that it ${what}`, scenario(() => {
        send();
        phoneIsDone();
        const id = videoId();
        const request = confirmed();
        remove();
        nothingSent();
        answer(request);
        expect(status()).toBeUndefined();
        expect(recorder.files.size).toBe(0);
        removes(deleted(id));
        launch();
        nothingSent();
      }));
    }

    it('filming again after a failed upload deletes the old video, and uploads the new one only when asked', scenario(() => {
      send();
      phoneFails('file_missing');
      const old = videoId();
      film('s1', { file: 'again.mp4' });
      expect(status()).toBeUndefined();
      removes(deleted(old));
      tick(60 * MINUTE);
      nothingSent();
      upload();
      const request = announced();
      expect(request.request.body.id).toBe(videoId());
      expect(videoId()).not.toBe(old);
      takes(request);
      expect(status()).toEqual({ state: 'uploading', percent: 0 });
    }));

    it('waits for a connection, also after a kill', scenario(() => {
      send();
      const id = videoId();
      connect(false);
      remove();
      nothingSent();
      launch();
      nothingSent();
      connect(true);
      removes(deleted(id));
      launch();
      nothingSent();
    }));

    it('tries again until the API says that the video is gone', scenario(() => {
      send();
      const id = videoId();
      remove();
      refuses(deleted(id), 0);
      tick(30_000);
      refuses(deleted(id), 503);
      tick(60_000);
      // A gateway's page says nothing about the video
      deleted(id).flush('<html>Not found</html>', { status: 404, statusText: 'Not Found' });
      flushMicrotasks();
      tick(120_000);
      refuses(deleted(id), 404, 'VIDEO_NOT_FOUND');
      tick(60 * MINUTE);
      launch();
      nothingSent();
    }));

    it('is done before a new clip of the same set is announced', scenario(() => {
      send();
      const old = videoId();
      film('s1', { file: 'again.mp4' });
      upload();
      http.expectNone(videosUrl);
      refuses(deleted(old), 503);
      http.expectNone(videosUrl);
      film('s2');
      upload('s2');
      takes(announced('s2'));
      tick(30_000);
      removes(deleted(old));
      const request = announced();
      expect(request.request.body.id).toBe(videoId());
      expect(videoId()).not.toBe(old);
      takes(request);
      expect(phone.uploads.get('s1')?.file).toBe('again.mp4');
    }));

    it('still goes out first after two more takes', scenario(() => {
      send();
      const old = videoId();
      connect(false);
      film('s1', { file: 'again.mp4' });
      upload();
      remove();
      film('s1', { file: 'third.mp4' });
      upload();
      connect(true);
      http.expectNone(videosUrl);
      removes(deleted(old));
      takes(announced());
      expect(phone.uploads.get('s1')?.file).toBe('third.mp4');
    }));

    it('is only sent for the user whose video it was', scenario(() => {
      send();
      const id = videoId();
      connect(false);
      remove();
      platform.connected = true;
      launch('u2');
      tick(60 * MINUTE);
      nothingSent();
      launch('u1');
      removes(deleted(id));
    }));

    it('the set of an uploaded video drops the record, and leaves the video to the API', scenario(() => {
      arrive();
      void clips.keepSets('w1', ['s2']);
      flushMicrotasks();
      expect(status()).toBeUndefined();
      expect([...platform.data.keys()].filter((key) => key.startsWith('set-uploads'))).toEqual([]);
      tick(60 * MINUTE);
      nothingSent();
    }));

    it('another set or workout leaves it alone', scenario(() => {
      send();
      film('s9', {}, 'w9');
      void clips.keepSets('w9', []);
      void clips.keepSets('w1', ['s1']);
      flushMicrotasks();
      expect(phone.uploads.get('s1')?.state).toBe('running');
      expect(status()?.state).toBe('uploading');
    }));
  });

  describe('users and the session', () => {
    it("never shows or continues another user's upload, which goes on when they are back", scenario(() => {
      send();
      launch('u2');
      expect(status()).toBeUndefined();
      expect(phone.uploads.get('s1')?.state).toBe('running');
      phone.finish('s1');
      tick(60 * MINUTE);
      nothingSent();
      expect(recorder.files.size).toBe(1);

      launch('u1');
      has(confirmed());
      expect(status()).toEqual({ state: 'uploaded' });
      expect(recorder.files.size).toBe(0);
    }));

    it("doesn't announce another user's video either", scenario(() => {
      platform.setConnected(false);
      film();
      upload();
      platform.connected = true;
      launch('u2');
      tick(60 * MINUTE);
      nothingSent();
      launch('u1');
      takes(announced());
    }));

    it('leaves a running upload alone when signing out', scenario(() => {
      send();
      spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
      TestBed.inject(AuthService).logout();
      tick(60 * MINUTE);
      expect(phone.uploads.get('s1')?.state).toBe('running');
      expect(phone.cancel).not.toHaveBeenCalled();
      expect(status()).toBeUndefined();
    }));

    it("doesn't start an upload that was announced by a user who has signed out", scenario(() => {
      film();
      upload();
      const request = announced();
      spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
      TestBed.inject(AuthService).logout();
      takes(request);
      expect(phone.start).not.toHaveBeenCalled();
    }));

    it('never stores the session', scenario(() => {
      send();
      phone.progress('s1', 10);
      flushMicrotasks();
      expect([...platform.data.values()].join()).not.toContain('storage.example');
    }));
  });
});
