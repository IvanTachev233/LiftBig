import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { ModalController, ToastController } from '@ionic/angular';
import { of } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from '../../core/auth.service';
import { fakeToken } from '../../core/auth.testing';
import { FeatureFlagsService } from '../../core/feature-flags.service';
import { OUTBOX_PLATFORM, OutboxService } from '../../core/outbox.service';
import { FakeOutboxPlatform, InstantOutbox } from '../../core/outbox.testing';
import { SetClipsService } from '../../core/set-clips.service';
import { SET_RECORDER } from '../../core/set-recorder';
import { FakeSetRecorder, recording } from '../../core/set-recorder.testing';
import { SetUploadsService, UploadStatus } from '../../core/set-uploads.service';
import { VIDEO_UPLOADER } from '../../core/video-uploader';
import { FakeVideoUploader } from '../../core/video-uploader.testing';
import { Exercise, Workout } from '../../core/workout.service';
import { LOGGER_IONIC_TAGS, loadIonicElements } from '../../shared/ionic.testing';
import { BottomSheetService } from '../../shared/ui/bottom-sheet.service';
import { ConfirmSheetService } from '../../shared/ui/confirm-sheet.component';
import { OverflowMenuService } from '../../shared/ui/overflow-menu.service';
import { WorkoutLoggerPage } from './workout-logger.page';

const SQUAT: Exercise = { id: 'sq', name: 'Back Squat', category: 'Squat', equipment: 'Barbell' };
const BENCH: Exercise = { id: 'bp', name: 'Bench Press', category: 'Press', equipment: 'Barbell' };

describe('WorkoutLoggerPage, uploading a video', () => {
  const workoutsUrl = `${environment.apiUrl}/workouts`;
  const videosUrl = `${environment.apiUrl}/videos`;
  let fixture: ComponentFixture<WorkoutLoggerPage>;
  let http: HttpTestingController;
  let recorder: FakeSetRecorder;
  let phone: FakeVideoUploader;
  let menu: jasmine.SpyObj<OverflowMenuService>;
  let confirmSheet: jasmine.SpyObj<ConfirmSheetService>;
  let toasts: jasmine.SpyObj<ToastController>;

  beforeEach(() => loadIonicElements(LOGGER_IONIC_TAGS));

  beforeEach(() => {
    recorder = new FakeSetRecorder();
    phone = new FakeVideoUploader();
    menu = jasmine.createSpyObj('OverflowMenuService', ['open']);
    menu.open.and.resolveTo(null);
    confirmSheet = jasmine.createSpyObj('ConfirmSheetService', ['confirm']);
    confirmSheet.confirm.and.resolveTo(true);
    toasts = jasmine.createSpyObj('ToastController', ['create']);
    toasts.create.and.resolveTo(jasmine.createSpyObj('HTMLIonToastElement', { present: Promise.resolve() }));
    TestBed.configureTestingModule({
      imports: [WorkoutLoggerPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { queryParams: of({ id: 'w1' }) } },
        { provide: ToastController, useValue: toasts },
        { provide: ConfirmSheetService, useValue: confirmSheet },
        { provide: OverflowMenuService, useValue: menu },
        { provide: BottomSheetService, useValue: { open: async () => ({ role: 'confirm' }) } },
        { provide: OutboxService, useClass: InstantOutbox },
        { provide: OUTBOX_PLATFORM, useValue: new FakeOutboxPlatform() },
        { provide: SET_RECORDER, useValue: recorder },
        { provide: VIDEO_UPLOADER, useValue: phone },
      ],
    });
    TestBed.overrideComponent(WorkoutLoggerPage, {
      add: { providers: [{ provide: ModalController, useValue: jasmine.createSpyObj('ModalController', ['create']) }] },
    });
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(AuthService).setSession(fakeToken('CLIENT', { id: 'u1' }));
  });

  afterEach(() => http.verify());

  /** Lets every promise of a flow settle */
  async function settle() {
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  }

  /** Opens a workout with a logged and an unlogged set, and films the first */
  async function openFilmed({ vision = true, exercise = SQUAT, assigned = false, clip = recording(), logged = {} } = {}) {
    TestBed.inject(FeatureFlagsService).apply('u1', { vision });
    await TestBed.inject(SetUploadsService).start();
    fixture = TestBed.createComponent(WorkoutLoggerPage);
    fixture.detectChanges();
    http.expectOne(`${workoutsUrl}/exercises`).flush([SQUAT, BENCH]);
    http.expectOne(`${workoutsUrl}/w1`).flush({
      id: 'w1',
      name: 'Leg day',
      date: '2026-12-28T08:00:00.000Z',
      status: 'IN_PROGRESS',
      totalWeightLifted: 0,
      assignedById: assigned ? 'coach' : null,
      assignedBy: assigned ? { id: 'coach', name: 'Cora' } : null,
      exercises: [
        {
          id: 'c1',
          exerciseId: exercise.id,
          exercise: { id: exercise.id, name: exercise.name },
          order: 1,
          supersetGroup: null,
          sets: [1, 2].map((n) => ({
            id: `sq-s${n}`,
            reps: 5,
            weight: 100,
            order: n,
            made: n === 1 ? true : null,
            actualReps: null,
            actualWeight: null,
            notes: null,
            ...logged,
          })),
        },
      ],
    } satisfies Workout);
    fixture.detectChanges();
    recorder.next = clip;
    await tapVideo('film');
    toasts.create.calls.reset();
  }

  /** Taps the first set's record button; it opens the menu once the set has a video */
  async function tapVideo(choice: string | null = null) {
    menu.open.and.resolveTo(choice);
    fixture.nativeElement.querySelector('button.film-btn').click();
    await settle();
  }

  const offered = () => menu.open.calls.mostRecent().args[0].map((action) => action.text);
  const messages = () => toasts.create.calls.allArgs().map(([options]) => options!.message as string);
  const lines = () => Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('.set-upload'));
  /** What the line shows */
  const line = () => {
    const text = lines()[0]?.querySelector('.set-upload-text')?.cloneNode(true) as HTMLElement | undefined;
    text?.querySelectorAll('.visually-hidden').forEach((hidden) => hidden.remove());
    return text?.textContent!.replace(/\s+/g, ' ').trim();
  };
  /** What a screen reader announces by itself */
  const live = () => lines()[0]?.querySelector('[role="status"]')?.textContent!.replace(/\s+/g, ' ').trim();
  const clip = () => TestBed.inject(SetClipsService).forSet('sq-s1');
  const retryButton = () => fixture.nativeElement.querySelector('button.set-upload-retry') as HTMLButtonElement | null;

  async function announce() {
    http.expectOne({ method: 'POST', url: videosUrl }).flush({
      id: clip()!.videoId,
      setId: 'sq-s1',
      status: 'awaiting_upload',
      upload: { url: 'https://storage.example/1', expiresAt: new Date(Date.now() + 3600_000).toISOString() },
    });
    await settle();
  }

  /** The phone has sent it all, and the API has seen it */
  async function arrive() {
    const url = `${videosUrl}/${clip()?.videoId}/confirm`;
    phone.finish('sq-s1');
    await settle();
    http.expectOne({ method: 'POST', url }).flush({ status: 'uploaded' });
    await settle();
  }

  describe('the clip', () => {
    it('keeps the exercise, weight and reps of the set when it was filmed', async () => {
      await openFilmed();
      expect(clip()).toEqual(jasmine.objectContaining({ exerciseName: 'Back Squat', weight: 100, reps: 5 }));
    });

    it('keeps what was lifted where that differs from the plan', async () => {
      await openFilmed({ assigned: true, logged: { actualReps: 4, actualWeight: 95 } });
      expect(clip()).toEqual(jasmine.objectContaining({ weight: 95, reps: 4 }));
    });

    it('leaves out a weight the set does not have', async () => {
      await openFilmed({ logged: { weight: null } });
      expect(clip()).toEqual(jasmine.objectContaining({ exerciseName: 'Back Squat', reps: 5 }));
      expect('weight' in clip()!).toBeFalse();
    });
  });

  describe('the menu of a filmed set', () => {
    for (const { what, options } of [
      { what: 'a squat', options: {} },
      { what: 'any other exercise', options: { exercise: BENCH } },
    ]) {
      it(`offers the upload of ${what} with the size of the video, and uploads nothing before the tap`, async () => {
        await openFilmed(options);
        await tapVideo();
        expect(offered()).toEqual(['Watch video', 'Upload video (40 MB)', 'Record again', 'Upload another from phone', 'Delete video']);
        http.expectNone(videosUrl);
        expect(line()).toBe('');
        expect(phone.allowNotifications).not.toHaveBeenCalled();
      });
    }

    it("offers it also while the exercise list hasn't loaded", async () => {
      await openFilmed();
      fixture.componentInstance.exercisesList = [];
      await tapVideo();
      expect(offered()).toContain('Upload video (40 MB)');
    });

    it("doesn't offer it with the vision flag off", async () => {
      await openFilmed({ vision: false });
      await tapVideo();
      expect(offered()).toEqual(['Watch video', 'Record again', 'Delete video']);
    });

    it("doesn't offer it where the app can't upload", async () => {
      phone.available = false;
      await openFilmed();
      await tapVideo();
      expect(offered()).toEqual(['Watch video', 'Record again', 'Delete video']);
    });

    for (const { what, size } of [
      { what: 'below 1080p', size: { width: 1280, height: 720 } },
      { what: 'of unknown size', size: { width: undefined, height: undefined } },
    ]) {
      it(`uploads a video ${what} too`, async () => {
        await openFilmed({ clip: recording(size) });
        await tapVideo('upload');
        expect(messages()).toEqual([]);
        expect(line()).toBe('Video · Uploading');
        await announce();
      });
    }

    it('offers no second take and no second upload while it is on its way', async () => {
      await openFilmed();
      await tapVideo('upload');
      await announce();
      await tapVideo();
      expect(offered()).toEqual(['Watch video', 'Delete video']);
    });

    it('deletes the video and stops the upload once confirmed', async () => {
      await openFilmed();
      await tapVideo('upload');
      await announce();
      confirmSheet.confirm.and.resolveTo(false);
      await tapVideo('delete');
      expect(confirmSheet.confirm.calls.mostRecent().args[0].message).toContain('upload stops');
      expect(phone.uploads.size).toBe(1);
      confirmSheet.confirm.and.resolveTo(true);
      const url = `${videosUrl}/${clip()?.videoId}`;
      await tapVideo('delete');
      expect(phone.uploads.size).toBe(0);
      expect(recorder.files.size).toBe(0);
      expect(lines()).toEqual([]);
      http.expectOne({ method: 'DELETE', url }).flush(null, { status: 204, statusText: 'No Content' });
    });
  });

  describe('a set whose video is uploaded and gone from the phone', () => {
    const button = () => fixture.nativeElement.querySelector('button.film-btn') as HTMLButtonElement;
    let uploadedId: string;

    beforeEach(async () => {
      await openFilmed();
      await tapVideo('upload');
      await announce();
      uploadedId = clip()!.videoId!;
      await arrive();
      recorder.record.calls.reset();
      expect(clip()).toBeUndefined();
    });

    const isMarked = () => {
      expect(button().classList).toContain('filmed');
      expect((button().querySelector('ion-icon') as HTMLIonIconElement).name).toBe('videocam');
      expect(button().getAttribute('aria-label')).toBe('Video of set 1, Back Squat, options');
    };

    /** Films the set again; the new video is only on the phone */
    async function recordAgain() {
      recorder.next = recording({ file: 'clip-2.mp4' });
      await tapVideo('film');
    }

    it('keeps its button marked, and a tap offers what can be done instead of opening the camera', async () => {
      isMarked();
      await tapVideo();
      expect(offered()).toEqual(['Watch video', 'Record again', 'Upload another from phone', 'Delete video']);
      expect(recorder.record).not.toHaveBeenCalled();
    });

    it('keeps the uploaded video when the camera is closed without filming', async () => {
      recorder.next = null;
      await tapVideo('film');
      expect(recorder.record).toHaveBeenCalledTimes(1);
      isMarked();
      expect(line()).toBe('Video · Uploaded');
    });

    it('shows a new video, and leaves the uploaded one alone until the new one is to be uploaded', async () => {
      await recordAgain();
      expect(clip()?.file).toBe('clip-2.mp4');
      expect(messages().pop()).toBe('Video saved for set 1. It replaces the uploaded one once you upload it');
      expect(line()).toBe('');
      http.expectNone(() => true);

      await tapVideo('upload');
      expect(offered()).toEqual([
        'Watch video',
        'Replace the uploaded video (40 MB)',
        'Record again',
        'Upload another from phone',
        'Delete video',
      ]);
      http.expectNone({ method: 'POST', url: videosUrl });
      http.expectOne({ method: 'DELETE', url: `${videosUrl}/${uploadedId}` }).flush(null, { status: 204, statusText: '' });
      await settle();
      expect(line()).toBe('Video · Uploading');
      await announce();
      await arrive();
      expect(line()).toBe('Video · Uploaded');
      isMarked();
    });

    it('goes back to the uploaded video when the new one is deleted', async () => {
      await recordAgain();
      await tapVideo('delete');
      expect(confirmSheet.confirm.calls.mostRecent().args[0].message).toContain('The uploaded video stays');
      expect(clip()).toBeUndefined();
      isMarked();
      expect(line()).toBe('Video · Uploaded');
      http.expectNone(() => true);
    });

    it('deletes it at the API once confirmed, and then the set has none', async () => {
      confirmSheet.confirm.and.resolveTo(false);
      await tapVideo('delete');
      http.expectNone(() => true);
      confirmSheet.confirm.and.resolveTo(true);
      await tapVideo('delete');
      http.expectOne({ method: 'DELETE', url: `${videosUrl}/${uploadedId}` }).flush(null, { status: 204, statusText: '' });
      await settle();
      expect(button().classList).not.toContain('filmed');
      expect(lines()).toEqual([]);
    });

    it('keeps it, and says why, when it could not be deleted', async () => {
      await tapVideo('delete');
      http.expectOne({ method: 'DELETE', url: `${videosUrl}/${uploadedId}` }).error(new ProgressEvent('error'), { status: 0 });
      await settle();
      isMarked();
      expect(messages().pop()).toContain("You're offline");
    });

    it('asks before its set is removed, since the video goes with it', async () => {
      confirmSheet.confirm.and.resolveTo(false);
      await fixture.componentInstance.removeSet(fixture.componentInstance.cards[0].sets[0]);
      expect(confirmSheet.confirm.calls.mostRecent().args[0].message).toContain('video is deleted too');
      expect(fixture.componentInstance.cards[0].sets.length).toBe(2);
    });

    it('says so for both when a newer one is on the phone', async () => {
      await recordAgain();
      confirmSheet.confirm.and.resolveTo(false);
      await fixture.componentInstance.removeSet(fixture.componentInstance.cards[0].sets[0]);
      expect(confirmSheet.confirm.calls.mostRecent().args[0].message).toBe(
        'Its video on this phone and its uploaded video are deleted too.',
      );
    });
  });

  describe('the video of a set that is no longer there', () => {
    const page = () => fixture.componentInstance;
    const saved = async () => {
      http.expectOne({ method: 'PATCH', url: `${workoutsUrl}/w1` }).flush({});
      await settle();
    };

    async function openUploading() {
      await openFilmed();
      await tapVideo('upload');
      await announce();
    }

    /** Opens the workout again after another device removed its first set */
    async function reopenWithoutFirst() {
      fixture.destroy();
      fixture = TestBed.createComponent(WorkoutLoggerPage);
      fixture.detectChanges();
      http.expectOne(`${workoutsUrl}/exercises`).flush([SQUAT, BENCH]);
      const set = { id: 'sq-s2', reps: 5, weight: 100, order: 1, made: null, actualReps: null, actualWeight: null, notes: null };
      http.expectOne(`${workoutsUrl}/w1`).flush({
        id: 'w1',
        name: 'Leg day',
        date: '2026-12-28T08:00:00.000Z',
        status: 'IN_PROGRESS',
        totalWeightLifted: 0,
        assignedById: null,
        assignedBy: null,
        exercises: [
          { id: 'c1', exerciseId: 'sq', exercise: { id: 'sq', name: 'Back Squat' }, order: 1, supersetGroup: null, sets: [set] },
        ],
      } satisfies Workout);
      await settle();
    }

    it('stays, and its upload goes on, when its workout is gone as it is opened again', async () => {
      await openUploading();
      fixture.destroy();
      fixture = TestBed.createComponent(WorkoutLoggerPage);
      fixture.detectChanges();
      http.expectOne(`${workoutsUrl}/exercises`).flush([SQUAT, BENCH]);
      http
        .expectOne(`${workoutsUrl}/w1`)
        .flush({ statusCode: 404, message: 'Workout not found' }, { status: 404, statusText: 'Not Found' });
      await settle();
      expect(clip()).toBeDefined();
      expect(recorder.files.size).toBe(1);
      expect(phone.uploads.size).toBe(1);
    });

    it('stays, and its upload goes on, when the set went on another device and something is changed here', async () => {
      await openUploading();
      const id = clip()!.videoId;
      await reopenWithoutFirst();
      page().toggleSetCompletion(page().cards[0].sets[0]);
      await saved();
      page().copyLastSet(page().cards[0]);
      await saved();
      page().removeSet(page().cards[0].sets[1]);
      await saved();
      expect(clip()?.videoId).toBe(id);
      expect(recorder.files.size).toBe(1);
      expect(phone.uploads.get('sq-s1')?.state).toBe('running');
      await arrive();
      expect(TestBed.inject(SetUploadsService).forSet('sq-s1')).toEqual({ state: 'uploaded' });
    });

    for (const { what, remove } of [
      { what: 'the set', remove: () => page().removeSet(page().cards[0].sets[0]) },
      { what: 'its exercise', remove: () => page().removeExercise(page().cards[0]) },
      {
        what: 'its superset',
        remove: () => {
          page().cards[0].supersetGroup = 'g1';
          return page().removeSuperset('g1');
        },
      },
    ]) {
      it(`goes, on the phone and at the API, when the user removes ${what} here`, async () => {
        await openUploading();
        const url = `${videosUrl}/${clip()!.videoId}`;
        await remove();
        await saved();
        expect(clip()).toBeUndefined();
        expect(recorder.files.size).toBe(0);
        expect(phone.uploads.size).toBe(0);
        http.expectOne({ method: 'DELETE', url }).flush(null, { status: 204, statusText: 'No Content' });
      });
    }

    describe("when the user added it to a coach's workout", () => {
      const removed = () => http.expectOne({ method: 'DELETE', url: `${workoutsUrl}/w1/sets/sq-s1` });
      const press = async () => {
        fixture.nativeElement.querySelector('ion-item-option[aria-label="Remove set 1"]').click();
        await settle();
      };

      it('asks first, then goes on the phone and at the API', async () => {
        await openFilmed({ assigned: true, logged: { addedByUser: true } });
        await tapVideo('upload');
        await announce();
        const url = `${videosUrl}/${clip()!.videoId}`;
        confirmSheet.confirm.and.resolveTo(false);
        await press();
        expect(confirmSheet.confirm.calls.mostRecent().args[0].title).toBe('Remove this set?');
        expect(page().cards[0].sets.length).toBe(2);
        expect(clip()).toBeDefined();

        confirmSheet.confirm.and.resolveTo(true);
        await press();
        removed().flush({});
        await settle();
        expect(page().cards[0].sets.map((set) => set.id)).toEqual(['sq-s2']);
        expect(clip()).toBeUndefined();
        expect(phone.uploads.size).toBe(0);
        http.expectOne({ method: 'DELETE', url }).flush(null, { status: 204, statusText: 'No Content' });
      });

      it('stays until the API has answered, and for good when it refuses', async () => {
        await openFilmed({ assigned: true, logged: { addedByUser: true } });
        await press();
        expect(page().cards[0].sets.map((set) => set.id)).toEqual(['sq-s2']);
        expect(clip()).toBeDefined();
        removed().flush({ statusCode: 403 }, { status: 403, statusText: 'Forbidden' });
        await settle();
        page().toggleMade(page().cards[0].sets[0]);
        http.expectOne({ method: 'PATCH', url: `${workoutsUrl}/w1/sets/sq-s2` }).flush({});
        await settle();
        expect(clip()).toBeDefined();
        expect(recorder.files.size).toBe(1);
      });

      it("goes at the next change when it couldn't be deleted together with its set", async () => {
        await openFilmed({ assigned: true, logged: { addedByUser: true } });
        const { storage } = TestBed.inject(OUTBOX_PLATFORM);
        const { remove } = storage;
        storage.remove = () => Promise.reject(new Error('blocked'));
        await press();
        removed().flush({});
        await settle();
        expect(clip()).toBeDefined();
        storage.remove = remove;
        page().toggleMade(page().cards[0].sets[0]);
        http.expectOne({ method: 'PATCH', url: `${workoutsUrl}/w1/sets/sq-s2` }).flush({});
        await settle();
        expect(clip()).toBeUndefined();
        expect(recorder.files.size).toBe(0);
      });
    });

    it("goes at the next change when it couldn't be deleted together with its set", async () => {
      await openFilmed();
      const { storage } = TestBed.inject(OUTBOX_PLATFORM);
      const { remove } = storage;
      storage.remove = () => Promise.reject(new Error('blocked'));
      await page().removeSet(page().cards[0].sets[0]);
      await saved();
      expect(clip()).toBeDefined();
      storage.remove = remove;
      page().toggleSetCompletion(page().cards[0].sets[0]);
      await saved();
      expect(clip()).toBeUndefined();
      expect(recorder.files.size).toBe(0);
    });

    it('stays when the removed set came back and was filmed again', async () => {
      await openFilmed();
      await page().removeSet(page().cards[0].sets[0]);
      await saved();
      expect(clip()).toBeUndefined();
      recorder.next = recording({ file: 'clip-2.mp4' });
      await TestBed.inject(SetClipsService).film({ setId: 'sq-s1', workoutId: 'w1' });
      page().toggleSetCompletion(page().cards[0].sets[0]);
      await saved();
      expect(clip()?.file).toBe('clip-2.mp4');
    });
  });

  describe('the line under the set', () => {
    it('follows the video from the tap to its arrival, and the set has no video on the phone after it', async () => {
      await openFilmed();
      await tapVideo('upload');
      expect(line()).toBe('Video · Uploading');
      expect(lines().length).toBe(1);
      await announce();
      phone.progress('sq-s1', 42);
      fixture.detectChanges();
      expect(line()).toContain('Video · Uploading 42%');
      await arrive();
      expect(line()).toBe('Video · Uploaded');
      expect(clip()).toBeUndefined();
      expect(fixture.nativeElement.querySelector('button.film-btn').getAttribute('aria-label')).toBe(
        'Video of set 1, Back Squat, options',
      );
    });

    it("has its live region, empty and without height, from the filming on, but not on a set that isn't filmed", async () => {
      await openFilmed();
      document.body.appendChild(fixture.nativeElement);
      expect(lines().length).toBe(1);
      expect(live()).toBe('');
      const box = lines()[0];
      expect(box.offsetHeight).toBe(0);
      expect(getComputedStyle(box).marginBottom).toBe('0px');
      const region = box.querySelector('[role="status"]');
      await tapVideo('upload');
      // The same element, or a screen reader wouldn't announce the first text
      expect(lines()[0].querySelector('[role="status"]')).toBe(region);
      expect(live()).toBe('Set 1: Video · Uploading');
      await announce();
    });

    it("doesn't announce every percent, only the state", async () => {
      await openFilmed();
      await tapVideo('upload');
      await announce();
      const region = lines()[0].querySelector('[role="status"]');
      const before = live();
      phone.progress('sq-s1', 42);
      fixture.detectChanges();
      expect(live()).toBe(before);
      expect(live()).toBe('Set 1: Video · Uploading');
      await arrive();
      // The same element, or a screen reader wouldn't announce the change
      expect(lines()[0].querySelector('[role="status"]')).toBe(region);
      expect(live()).toBe('Set 1: Video · Uploaded');
    });

    /** Shows the row as it is in a given state */
    async function show(status: UploadStatus, assigned = false) {
      spyOn(TestBed.inject(SetUploadsService), 'forSet').and.callFake((id) => (id === 'sq-s1' ? status : undefined));
      await openFilmed({ assigned });
    }

    for (const { status, text, retry = false } of [
      { status: { state: 'uploading', waiting: 'connection' }, text: 'Video · Uploading: waits for a connection' },
      { status: { state: 'uploaded' }, text: 'Video · Uploaded' },
      { status: { state: 'failed', reason: 'The video is gone.', retry: false }, text: 'Video · Upload failed: The video is gone.' },
      { status: { state: 'failed', reason: 'Try later.', retry: true }, text: 'Video · Upload failed: Try later.', retry: true },
    ] as { status: UploadStatus; text: string; retry?: boolean }[]) {
      it(`says "${text}"${retry ? ' with Retry' : ''}`, async () => {
        await show(status);
        expect(line()).toBe(text);
        expect(live()).toBe(`Set 1: ${text}`);
        expect(!!retryButton()).toBe(retry);
      });
    }

    it('shows on a coach workout too', async () => {
      await show({ state: 'uploaded' }, true);
      expect(lines().length).toBe(1);
      expect(line()).toBe('Video · Uploaded');
    });

    it("moves the focus from Retry to the set's video button, and only the live region says the new state", async () => {
      await openFilmed();
      document.body.appendChild(fixture.nativeElement);
      await tapVideo('upload');
      http.expectOne({ method: 'POST', url: videosUrl }).flush({ statusCode: 403 }, { status: 403, statusText: 'Forbidden' });
      await settle();
      const region = lines()[0].querySelector('[role="status"]');
      retryButton()!.focus();
      retryButton()!.click();
      await settle();
      expect(retryButton()).toBeNull();
      expect(document.activeElement).toBe(fixture.nativeElement.querySelector('button.film-btn'));
      expect(lines()[0].querySelectorAll('[role="status"], [aria-live]').length).toBe(1);
      expect(lines()[0].querySelector('[role="status"]')).toBe(region);
      expect(live()).toBe('Set 1: Video · Uploading');
      await announce();
    });

    // With a name or a focus of its own, a screen reader could read that instead of the state
    it('is plain text, with and without an upload', async () => {
      await openFilmed();
      const plain = () => {
        const text = lines()[0].querySelector('.set-upload-text')!;
        return !['role', 'aria-label', 'tabindex'].some((name) => text.hasAttribute(name));
      };
      expect(plain()).toBeTrue();
      await show({ state: 'failed', reason: 'Try later.', retry: true });
      expect(plain()).toBeTrue();
    });

    it('has a Retry of 44 px that names the set and tries again', async () => {
      const retry = spyOn(TestBed.inject(SetUploadsService), 'retry').and.resolveTo();
      await show({ state: 'failed', reason: 'Try later.', retry: true });
      const button = retryButton()!;
      expect(button.getAttribute('aria-label')).toBe('Retry the upload of set 1, Back Squat');
      document.body.appendChild(fixture.nativeElement);
      expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      expect(button.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
      button.click();
      expect(retry).toHaveBeenCalledOnceWith('sq-s1');
    });
  });
});
