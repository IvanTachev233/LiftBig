import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { ModalController, ToastController, LoadingController } from '@ionic/angular';
import { defer, of } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from '../../core/auth.service';
import { fakeToken } from '../../core/auth.testing';
import { FeatureFlagsService } from '../../core/feature-flags.service';
import { OUTBOX_PLATFORM, OutboxService } from '../../core/outbox.service';
import { FakeOutboxPlatform, InstantOutbox } from '../../core/outbox.testing';
import { SetClipsService, videoIdOf } from '../../core/set-clips.service';
import { VIDEO_STILLS } from '../../core/video-stills';
import { FakeVideoStills } from '../../core/video-stills.testing';
import { SET_RECORDER } from '../../core/set-recorder';
import { FakeSetRecorder, recording } from '../../core/set-recorder.testing';
import { VIDEO_UPLOADER } from '../../core/video-uploader';
import { FakeVideoUploader } from '../../core/video-uploader.testing';
import { Exercise, Workout } from '../../core/workout.service';
import { LOGGER_IONIC_TAGS, loadIonicElements } from '../../shared/ionic.testing';
import { BottomSheetService } from '../../shared/ui/bottom-sheet.service';
import { ConfirmSheetService } from '../../shared/ui/confirm-sheet.component';
import { OverflowMenuService } from '../../shared/ui/overflow-menu.service';
import { FilmingRulesSheetComponent } from './filming-rules-sheet.component';
import { SetVideoModalComponent } from './set-video-modal.component';
import { WorkoutLoggerPage } from './workout-logger.page';

const SQUAT: Exercise = { id: 'sq', name: 'Back Squat', category: 'Squat', equipment: 'Barbell' };
const BENCH: Exercise = { id: 'bp', name: 'Bench Press', category: 'Press', equipment: 'Barbell' };
/** A coach's own exercise has no category or equipment */
const OWN: Exercise = { id: 'own', name: 'Sled push', category: null, equipment: null };

describe('WorkoutLoggerPage, filming a set', () => {
  const workoutsUrl = `${environment.apiUrl}/workouts`;
  let fixture: ComponentFixture<WorkoutLoggerPage>;
  let http: HttpTestingController;
  let recorder: FakeSetRecorder;
  let stills: FakeVideoStills;
  let phone: FakeVideoUploader;
  let loading: jasmine.SpyObj<HTMLIonLoadingElement>;
  let sheet: jasmine.SpyObj<BottomSheetService>;
  let menu: jasmine.SpyObj<OverflowMenuService>;
  let confirmSheet: jasmine.SpyObj<ConfirmSheetService>;
  let toasts: jasmine.SpyObj<ToastController>;
  let modals: jasmine.SpyObj<ModalController>;
  /** The page's address: a saved workout, or none for a new one */
  let query: { id?: string };

  beforeEach(() => loadIonicElements(LOGGER_IONIC_TAGS));

  beforeEach(() => {
    query = { id: 'w1' };
    recorder = new FakeSetRecorder();
    stills = new FakeVideoStills();
    // Without a still of its own accord: making one takes a while
    stills.make.and.returnValue(new Promise(() => undefined));
    phone = new FakeVideoUploader();
    phone.available = false;
    loading = jasmine.createSpyObj('HTMLIonLoadingElement', { present: Promise.resolve(), dismiss: Promise.resolve(true) });
    sheet = jasmine.createSpyObj('BottomSheetService', ['open']);
    sheet.open.and.resolveTo({ role: 'confirm' });
    menu = jasmine.createSpyObj('OverflowMenuService', ['open']);
    // Record on a set without a video; the menu of one that has a video is closed
    menu.open.and.callFake(async (actions) => (actions.some(({ id }) => id === 'delete') ? null : 'film'));
    confirmSheet = jasmine.createSpyObj('ConfirmSheetService', ['confirm']);
    confirmSheet.confirm.and.resolveTo(true);
    toasts = jasmine.createSpyObj('ToastController', ['create']);
    toasts.create.and.resolveTo(jasmine.createSpyObj('HTMLIonToastElement', { present: Promise.resolve() }));

    modals = jasmine.createSpyObj('ModalController', ['create']);
    modals.create.and.resolveTo(
      jasmine.createSpyObj('HTMLIonModalElement', { present: Promise.resolve(), onDidDismiss: Promise.resolve({}) }),
    );

    TestBed.configureTestingModule({
      imports: [WorkoutLoggerPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { queryParams: defer(() => of(query)) } },
        { provide: ToastController, useValue: toasts },
        { provide: ModalController, useValue: modals },
        { provide: ConfirmSheetService, useValue: confirmSheet },
        { provide: OverflowMenuService, useValue: menu },
        { provide: BottomSheetService, useValue: sheet },
        { provide: OutboxService, useClass: InstantOutbox },
        { provide: OUTBOX_PLATFORM, useValue: new FakeOutboxPlatform() },
        { provide: SET_RECORDER, useValue: recorder },
        { provide: VIDEO_STILLS, useValue: stills },
        { provide: LoadingController, useValue: { create: async () => loading } },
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

  /** Opens a workout with one card of two sets per exercise */
  function openLogger({ vision = true, exercises = [SQUAT], assigned = false, superset = false } = {}) {
    TestBed.inject(FeatureFlagsService).apply('u1', { vision });
    fixture = TestBed.createComponent(WorkoutLoggerPage);
    fixture.detectChanges();
    http.expectOne(`${workoutsUrl}/exercises`).flush([SQUAT, BENCH, OWN]);
    http.expectOne(`${workoutsUrl}/w1`).flush({
      id: 'w1',
      name: 'Leg day',
      date: '2026-12-28T08:00:00.000Z',
      status: 'IN_PROGRESS',
      totalWeightLifted: 0,
      assignedById: assigned ? 'coach' : null,
      assignedBy: assigned ? { id: 'coach', name: 'Cora' } : null,
      exercises: exercises.map((exercise, i) => ({
        id: `c-${exercise.id}`,
        exerciseId: exercise.id,
        exercise: { id: exercise.id, name: exercise.name },
        order: i + 1,
        supersetGroup: superset ? 'sg' : null,
        sets: [1, 2].map((n) => ({
          id: `${exercise.id}-s${n}`,
          reps: 5,
          weight: 100,
          order: n,
          made: n === 1 ? true : null,
          actualReps: null,
          actualWeight: null,
          notes: null,
        })),
      })),
    } satisfies Workout);
    fixture.detectChanges();
    fixture.nativeElement
      .querySelectorAll('.card-toggle[aria-expanded="false"]')
      .forEach((toggle: HTMLElement) => toggle.click());
    fixture.detectChanges();
  }

  const buttons = () => Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button.film-btn'));
  const names = () => buttons().map((b) => b.getAttribute('aria-label'));
  const clip = (setId: string) => TestBed.inject(SetClipsService).forSet(setId);
  const messages = () => toasts.create.calls.allArgs().map(([options]) => options!.message as string);

  /** Taps the record button of the nth set and waits until the flow is over */
  async function tapRecord(n = 0) {
    buttons()[n].click();
    // Each step of the flow is a promise; a macrotask lets them all settle
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  }

  describe('the record button', () => {
    it('shows on every set, with a name that says which set', () => {
      openLogger();
      expect(names()).toEqual(['Add a video to set 1, Back Squat', 'Add a video to set 2, Back Squat']);
    });

    it('shows on the sets of a coach workout too', () => {
      openLogger({ assigned: true });
      expect(buttons().length).toBe(2);
    });

    it('shows with the vision flag off: the flag is for the analysis', () => {
      openLogger({ vision: false });
      expect(buttons().length).toBe(2);
    });

    it("shows on every exercise, a coach's own included", () => {
      openLogger({ exercises: [BENCH, OWN] });
      expect(names()).toEqual([
        'Add a video to set 1, Bench Press',
        'Add a video to set 2, Bench Press',
        'Add a video to set 1, Sled push',
        'Add a video to set 2, Sled push',
      ]);
    });

    it("doesn't show where the app can't film (web, iOS)", () => {
      recorder.available = false;
      openLogger();
      expect(buttons()).toEqual([]);
    });
  });

  describe('tapping it', () => {
    it('shows the filming rules before the first recording only', async () => {
      openLogger();
      recorder.record.and.callFake(async () => {
        expect(sheet.open).toHaveBeenCalledOnceWith(FilmingRulesSheetComponent, { label: 'Before you add a video' });
        return recording();
      });
      await tapRecord(0);
      await tapRecord(1);
      expect(recorder.record).toHaveBeenCalledTimes(2);
      expect(sheet.open).toHaveBeenCalledTimes(1);
    });

    it("asks for no permission and films nothing when the rules aren't accepted, and shows them again next time", async () => {
      openLogger();
      expect(recorder.allowCamera).not.toHaveBeenCalled();
      sheet.open.and.resolveTo({ role: 'backdrop' });
      await tapRecord();
      expect(sheet.open).toHaveBeenCalledTimes(1);
      expect(recorder.allowCamera).not.toHaveBeenCalled();
      expect(recorder.record).not.toHaveBeenCalled();
      await tapRecord();
      expect(sheet.open).toHaveBeenCalledTimes(2);
    });

    it('links the clip to the tapped set and changes only its button', async () => {
      openLogger();
      await tapRecord(1);
      expect(clip('sq-s2')).toEqual(jasmine.objectContaining({ workoutId: 'w1', file: 'clip-1.mp4' }));
      expect(clip('sq-s1')).toBeUndefined();
      expect(names()).toEqual(['Add a video to set 1, Back Squat', 'Video of set 2, Back Squat, options']);
      expect(messages()).toEqual(['Video saved for set 2']);
    });

    /** What the message says after "Video saved" for a clip filmed at 720p */
    async function savedAt720p(n = 0) {
      recorder.next = recording({ width: 1280, height: 720 });
      await tapRecord(n);
      return messages().pop();
    }

    it("films below 1080p and says it can't be analysed only for a squat of a user who has the analysis", async () => {
      openLogger({ exercises: [SQUAT, BENCH] });
      expect(await savedAt720p(0)).toMatch(/^Video saved for set 1\. .*can't be analysed/);
      expect(clip('sq-s1')).toBeDefined();
      expect(await savedAt720p(2)).toBe('Video saved for set 1');
      TestBed.inject(FeatureFlagsService).apply('u1', { vision: false });
      expect(await savedAt720p(1)).toBe('Video saved for set 2');
    });

    it('says so when the analysis is switched on while the rules are read', async () => {
      openLogger({ vision: false });
      sheet.open.and.callFake(async () => {
        TestBed.inject(FeatureFlagsService).apply('u1', { vision: true });
        return { role: 'confirm' };
      });
      expect(await savedAt720p()).toContain("can't be analysed");
    });

    it("says so to a user who has the analysis when the exercise list didn't load", async () => {
      openLogger({ exercises: [BENCH] });
      fixture.componentInstance.exercisesList = [];
      expect(await savedAt720p()).toContain("can't be analysed");
    });

    it('sends nothing to the API', async () => {
      openLogger();
      await tapRecord();
      http.expectNone(() => true);
      expect(clip('sq-s1')).toBeDefined();
    });

    it('says why when the camera is not allowed, and links nothing', async () => {
      recorder.cameraAllowed = false;
      openLogger();
      await tapRecord();
      expect(messages()).toEqual([jasmine.stringContaining('needs the camera') as never]);
      expect(recorder.record).not.toHaveBeenCalled();
      expect(names()[0]).toBe('Add a video to set 1, Back Squat');
    });

    it('says why when the clip is over the limit, and links nothing', async () => {
      recorder.next = recording({ durationMs: 60_500 });
      openLogger();
      await tapRecord();
      expect(messages()).toEqual([jasmine.stringContaining('60 seconds') as never]);
      expect(names()[0]).toBe('Add a video to set 1, Back Squat');
    });

    it('says nothing when the camera is closed without filming', async () => {
      recorder.next = null;
      openLogger();
      await tapRecord();
      expect(recorder.record).toHaveBeenCalled();
      expect(toasts.create).not.toHaveBeenCalled();
    });

    it('opens the camera once for a double tap', async () => {
      openLogger();
      buttons()[0].click();
      await tapRecord();
      expect(recorder.record).toHaveBeenCalledTimes(1);
    });
  });

  describe('the first set of a new exercise', () => {
    const page = () => fixture.componentInstance;
    const settle = () => new Promise((resolve) => setTimeout(resolve));

    /** Adds an exercise and fills in its first row, not ticked */
    function addExercise(weight: number | null, reps: number | null, exercise = BENCH) {
      page().addExercises([exercise]);
      const card = page().cards[page().cards.length - 1];
      card.newWeight = weight;
      card.newReps = reps;
      if (!page().isExpanded([card])) page().toggleExpanded([card]);
      fixture.detectChanges();
      return card;
    }

    /** The button on the first row of the added exercise, the last one on the page */
    const last = () => buttons().length - 1;

    it('has the button before the set is ticked', () => {
      openLogger();
      addExercise(null, null);
      expect(names()[last()]).toBe('Add a video to set 1, Bench Press');
    });

    it("has no button where the app can't film", () => {
      recorder.available = false;
      openLogger();
      addExercise(80, 5);
      expect(buttons()).toEqual([]);
    });

    it('adds the set as not logged and films it; no rest starts', async () => {
      openLogger();
      const rest = spyOn(page().rest, 'start');
      const card = addExercise(80, 5);
      await tapRecord(last());

      expect(card.sets).toEqual([jasmine.objectContaining({ weight: 80, reps: 5, made: null, pb: false })]);
      const save = http.expectOne({ method: 'PATCH', url: `${workoutsUrl}/w1` });
      expect(save.request.body.exercises[1].sets).toEqual([
        jasmine.objectContaining({ id: card.sets[0].id, weight: 80, reps: 5, made: null }),
      ]);
      save.flush({});
      expect(clip(card.sets[0].id)).toEqual(jasmine.objectContaining({ workoutId: 'w1', file: 'clip-1.mp4' }));
      expect(names()[last()]).toBe('Video of set 1, Bench Press, options');
      expect(rest).not.toHaveBeenCalled();
    });

    it('keeps the video when the set is ticked afterwards', async () => {
      openLogger();
      const card = addExercise(80, 5);
      await tapRecord(last());
      http.expectOne({ method: 'PATCH', url: `${workoutsUrl}/w1` }).flush({});
      page().toggleSetCompletion(card.sets[0]);
      http.expectOne({ method: 'PATCH', url: `${workoutsUrl}/w1` }).flush({});
      await settle();
      expect(card.sets.length).toBe(1);
      expect(card.sets[0].made).toBeTrue();
      expect(clip(card.sets[0].id)).toBeDefined();
    });

    it('films it in a workout that is not saved yet, which saves it', async () => {
      query = {};
      spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
      fixture = TestBed.createComponent(WorkoutLoggerPage);
      fixture.detectChanges();
      http.expectOne(`${workoutsUrl}/exercises`).flush([SQUAT, BENCH, OWN]);
      const card = addExercise(80, 5);
      await tapRecord();

      const create = http.expectOne({ method: 'POST', url: workoutsUrl });
      const workoutId = create.request.body.id;
      create.flush({ id: workoutId, name: '', date: '2026-12-29T08:00:00.000Z', exercises: [] });
      const first = http.expectOne({ method: 'PATCH', url: `${workoutsUrl}/${workoutId}` });
      expect(first.request.body.exercises[0].sets[0]).toEqual(
        jasmine.objectContaining({ id: card.sets[0].id, made: null }),
      );
      first.flush({});
      expect(clip(card.sets[0].id)).toEqual(jasmine.objectContaining({ workoutId, file: 'clip-1.mp4' }));
    });

    it('keeps the set, not logged, when the camera is closed without filming', async () => {
      recorder.next = null;
      openLogger();
      const card = addExercise(80, 5);
      await tapRecord(last());
      http.expectOne({ method: 'PATCH', url: `${workoutsUrl}/w1` }).flush({});
      expect(card.sets.map((set) => set.made)).toEqual([null]);
      expect(names()[last()]).toBe('Add a video to set 1, Bench Press');
    });

    it("keeps the set, not logged, when the rules aren't accepted", async () => {
      sheet.open.and.resolveTo({ role: 'backdrop' });
      openLogger();
      const card = addExercise(80, 5);
      await tapRecord(last());
      http.expectOne({ method: 'PATCH', url: `${workoutsUrl}/w1` }).flush({});
      expect(card.sets.map((set) => set.made)).toEqual([null]);
      expect(recorder.allowCamera).not.toHaveBeenCalled();
      expect(recorder.record).not.toHaveBeenCalled();
    });

    it('adds and films one set for a double tap', async () => {
      openLogger();
      const card = addExercise(80, 5);
      buttons()[last()].click();
      fixture.detectChanges();
      await tapRecord(last());
      http.expectOne({ method: 'PATCH', url: `${workoutsUrl}/w1` }).flush({});
      expect(card.sets.length).toBe(1);
      expect(recorder.record).toHaveBeenCalledTimes(1);
      expect(messages()).toEqual(['Video saved for set 1']);
    });

    it('adds no set while another one is being filmed', async () => {
      openLogger();
      const card = addExercise(80, 5);
      buttons()[0].click();
      await tapRecord(last());
      expect(card.sets).toEqual([]);
      expect(card.newWeight).toBe(80);
      expect(recorder.record).toHaveBeenCalledTimes(1);
    });

    for (const { typed, weight, reps, saved } of [
      { typed: 'nothing', weight: null, reps: null, saved: { weight: null, reps: 1 } },
      { typed: 'only the weight', weight: 80, reps: null, saved: { weight: 80, reps: 1 } },
      { typed: 'only the reps', weight: null, reps: 5, saved: { weight: null, reps: 5 } },
    ]) {
      it(`films it with ${typed} filled in, to correct afterwards`, async () => {
        openLogger();
        const card = addExercise(weight, reps);
        await tapRecord(last());
        const save = http.expectOne({ method: 'PATCH', url: `${workoutsUrl}/w1` });
        expect(save.request.body.exercises[1].sets).toEqual([jasmine.objectContaining<object>({ ...saved, made: null })]);
        save.flush({});
        expect(clip(card.sets[0].id)).toBeDefined();
        expect(messages()).toEqual(['Video saved for set 1']);
      });
    }

    it('still needs both to be ticked', async () => {
      openLogger();
      const card = addExercise(80, null);
      // ngModel writes to the inputs after a tick
      await settle();
      fixture.detectChanges();
      const tick = fixture.nativeElement.querySelector('.new-set-row .tick') as HTMLIonButtonElement;
      expect(tick.disabled).toBeTrue();
      page().addSetToExercise(card);
      expect(card.sets).toEqual([]);
    });
  });

  describe('choosing how to add a video', () => {
    const offered = () => menu.open.calls.mostRecent().args[0].map((action) => action.text);
    const pick = () => menu.open.and.resolveTo('pick');

    beforeEach(() => (phone.available = true));

    it('offers both ways on a set without a video, and nothing happens when closed', async () => {
      openLogger();
      menu.open.and.resolveTo(null);
      await tapRecord();
      expect(offered()).toEqual(['Upload from phone', 'Record video']);
      expect(menu.open.calls.mostRecent().args[1]).toBe('Add a video to set 1');
      expect(sheet.open).not.toHaveBeenCalled();
      expect(recorder.record).not.toHaveBeenCalled();
      expect(recorder.pick).not.toHaveBeenCalled();
    });

    it("opens the camera at once for a user who can't upload", async () => {
      openLogger({ vision: false });
      await tapRecord();
      expect(menu.open).not.toHaveBeenCalled();
      expect(recorder.record).toHaveBeenCalledTimes(1);
    });

    it('links the chosen video to the set, without asking for the camera', async () => {
      openLogger();
      pick();
      await tapRecord(1);
      expect(recorder.allowCamera).not.toHaveBeenCalled();
      expect(clip('sq-s2')).toEqual(
        jasmine.objectContaining({
          workoutId: 'w1',
          file: 'picked-1.mp4',
          exerciseName: 'Back Squat',
          weight: 100,
          reps: 5,
          recordedAt: '2026-12-20T09:00:00.000Z',
        }),
      );
      expect(messages()).toEqual(['Video saved for set 2. To upload it, tap the video button again']);
      expect(names()[1]).toBe('Video of set 2, Back Squat, options');
    });

    it('shows the rules once, whichever way comes first', async () => {
      openLogger();
      pick();
      await tapRecord(0);
      expect(sheet.open).toHaveBeenCalledTimes(1);
      menu.open.and.resolveTo('film');
      await tapRecord(1);
      expect(sheet.open).toHaveBeenCalledTimes(1);
    });

    it("opens no picker when the rules aren't accepted", async () => {
      openLogger();
      pick();
      sheet.open.and.resolveTo({ role: 'cancel' });
      await tapRecord();
      expect(recorder.pick).not.toHaveBeenCalled();
    });

    it('shows that it is busy only until the video is copied', async () => {
      openLogger();
      pick();
      recorder.pick.and.callFake(async () => {
        await new Promise((resolve) => setTimeout(resolve));
        expect(loading.present).toHaveBeenCalledTimes(1);
        expect(loading.dismiss).not.toHaveBeenCalled();
        throw { code: 'FAILED' };
      });
      await tapRecord();
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(loading.dismiss).toHaveBeenCalledTimes(1);
    });

    it('says nothing when the picker is closed without a choice', async () => {
      openLogger();
      pick();
      recorder.nextPicked = null;
      await tapRecord();
      expect(clip('sq-s1')).toBeUndefined();
      expect(messages()).toEqual([]);
    });

    for (const [code, text] of [
      ['TOO_LONG', 'longer than 60 seconds'],
      ['TOO_LARGE', 'larger than 200 MB'],
      ['UNREADABLE', "can't use that video"],
      ['NO_SPACE', 'Not enough space'],
      ['FAILED', "Couldn't copy the video"],
    ]) {
      it(`says why a video is refused (${code}), and links nothing`, async () => {
        openLogger();
        pick();
        recorder.nextPicked = { code };
        await tapRecord();
        expect(clip('sq-s1')).toBeUndefined();
        expect(messages().pop()).toContain(text);
      });
    }

    it('replaces the video of a set that has one', async () => {
      openLogger();
      await tapRecord();
      pick();
      await tapRecord();
      expect(clip('sq-s1')?.file).toBe('picked-1.mp4');
      expect(recorder.files).toEqual(new Set(['picked-1.mp4']));
    });
  });

  describe('a set that has a video', () => {
    beforeEach(async () => {
      openLogger();
      await tapRecord();
      recorder.record.calls.reset();
    });

    it('films it again only when chosen, replacing the clip', async () => {
      await tapRecord();
      expect(menu.open.calls.mostRecent().args[0].map((a) => a.text)).toEqual([
        'Watch video',
        'Record again',
        'Delete video',
      ]);
      expect(recorder.record).not.toHaveBeenCalled();

      menu.open.and.resolveTo('film');
      recorder.next = recording({ file: 'clip-2.mp4' });
      await tapRecord();
      expect(clip('sq-s1')?.file).toBe('clip-2.mp4');
      expect(recorder.files).toEqual(new Set(['clip-2.mp4']));
    });

    it('plays the video in the app when chosen, and keeps it', async () => {
      menu.open.and.resolveTo('watch');
      await tapRecord();
      expect(modals.create).toHaveBeenCalledTimes(1);
      const { component, componentProps } = modals.create.calls.mostRecent().args[0];
      expect(component).toBe(SetVideoModalComponent);
      expect(componentProps).toEqual({
        title: 'Video of set 1',
        url: 'http://localhost/clips/clip-1.mp4',
        videoId: videoIdOf(clip('sq-s1')!),
        file: 'clip-1.mp4',
      });
      expect(recorder.record).not.toHaveBeenCalled();
      expect(clip('sq-s1')).toBeDefined();
    });

    it("shows the video's still until it has loaded", async () => {
      const id = videoIdOf(clip('sq-s1')!);
      stills.add(id);
      menu.open.and.resolveTo('watch');
      await tapRecord();
      expect(modals.create.calls.mostRecent().args[0].componentProps).toEqual({
        title: 'Video of set 1',
        url: 'http://localhost/clips/clip-1.mp4',
        videoId: id,
        file: 'clip-1.mp4',
        still: `http://localhost/stills/${id}.jpg`,
      });
    });

    it("says so when the video's file is gone", async () => {
      recorder.files.clear();
      menu.open.and.resolveTo('watch');
      await tapRecord();
      expect(modals.create).not.toHaveBeenCalled();
      expect(messages().pop()).toContain("can't be played");
    });

    it('deletes the video when chosen and confirmed', async () => {
      menu.open.and.resolveTo('delete');
      confirmSheet.confirm.and.resolveTo(false);
      await tapRecord();
      expect(clip('sq-s1')).toBeDefined();
      expect(recorder.files.size).toBe(1);

      confirmSheet.confirm.and.resolveTo(true);
      await tapRecord();
      expect(clip('sq-s1')).toBeUndefined();
      expect(recorder.files.size).toBe(0);
      expect(names()[0]).toBe('Add a video to set 1, Back Squat');
    });

    /** Taps or fully swipes the Remove button of set 1 */
    async function removeFirst(how: 'tap' | 'full swipe') {
      const button = fixture.nativeElement.querySelector('ion-item-option[aria-label="Remove set 1"]') as HTMLElement;
      if (how === 'tap') button.click();
      else button.parentElement!.dispatchEvent(new CustomEvent('ionSwipe', { detail: { side: 'end' } }));
      await new Promise((resolve) => setTimeout(resolve));
    }

    for (const how of ['tap', 'full swipe'] as const) {
      it(`asks before a ${how} removes the set, and cancelling keeps both`, async () => {
        confirmSheet.confirm.and.resolveTo(false);
        await removeFirst(how);
        expect(confirmSheet.confirm).toHaveBeenCalledOnceWith({
          title: 'Remove this set?',
          message: 'Its video is deleted from this phone too.',
          confirmLabel: 'Remove set',
        });
        expect(fixture.componentInstance.cards[0].sets.length).toBe(2);
        expect(clip('sq-s1')).toBeDefined();
        expect(recorder.files.size).toBe(1);
      });
    }

    it('goes with the set once confirmed', async () => {
      await removeFirst('tap');
      http.expectOne({ method: 'PATCH', url: `${workoutsUrl}/w1` }).flush({});
      await new Promise((resolve) => setTimeout(resolve));
      expect(fixture.componentInstance.cards[0].sets.map((set) => set.id)).toEqual(['sq-s2']);
      expect(clip('sq-s1')).toBeUndefined();
      expect(recorder.files.size).toBe(0);
    });

    it('stays when its set became the last one while the question was open', async () => {
      const page = fixture.componentInstance;
      confirmSheet.confirm.and.callFake(async () => {
        page.cards[0].sets.splice(1, 1);
        return true;
      });
      await removeFirst('tap');
      expect(page.cards[0].sets.map((set) => set.id)).toEqual(['sq-s1']);
      expect(clip('sq-s1')).toBeDefined();
    });

    it('stays when a set without one is removed, which asks nothing', async () => {
      const page = fixture.componentInstance;
      page.removeSet(page.cards[0].sets[1]);
      http.expectOne({ method: 'PATCH', url: `${workoutsUrl}/w1` }).flush({});
      expect(confirmSheet.confirm).not.toHaveBeenCalled();
      await new Promise((resolve) => setTimeout(resolve));
      expect(clip('sq-s1')).toBeDefined();
      expect(recorder.files.size).toBe(1);
    });

    async function replaceWith(exercise: Exercise) {
      const page = fixture.componentInstance;
      const modal = jasmine.createSpyObj('HTMLIonModalElement', {
        present: Promise.resolve(),
        onWillDismiss: Promise.resolve({ data: { exercises: [exercise] }, role: 'confirm' }),
      });
      (fixture.debugElement.injector.get(ModalController) as jasmine.SpyObj<ModalController>).create.and.resolveTo(modal);
      await page.replaceExercise(page.cards[0]);
      http.expectOne({ method: 'PATCH', url: `${workoutsUrl}/w1` }).flush({});
      await new Promise((resolve) => setTimeout(resolve));
    }

    it('keeps it when the exercise is replaced', async () => {
      await replaceWith(BENCH);
      expect(clip('sq-s1')).toBeDefined();
      expect(recorder.files.size).toBe(1);
    });

    /** Opens the workout again, which is no longer there */
    async function reopenGone(body: object | string) {
      fixture = TestBed.createComponent(WorkoutLoggerPage);
      fixture.detectChanges();
      http.expectOne(`${workoutsUrl}/exercises`).flush([SQUAT, BENCH]);
      http.expectOne(`${workoutsUrl}/w1`).flush(body, { status: 404, statusText: 'Not Found' });
      await new Promise((resolve) => setTimeout(resolve));
    }

    it('keeps it when the workout is gone, since the user did not delete it', async () => {
      await reopenGone({ statusCode: 404, message: 'Workout not found' });
      expect(clip('sq-s1')).toBeDefined();
      expect(recorder.files.size).toBe(1);
    });

    it("keeps it when the 404 isn't the API's, e.g. a gateway's page", async () => {
      await reopenGone('<html>Not found</html>');
      expect(clip('sq-s1')).toBeDefined();
      expect(recorder.files.size).toBe(1);
    });
  });

  describe('removing an exercise', () => {
    const page = () => fixture.componentInstance;
    const cardIds = () => page().cards.map((card) => card.exerciseId);

    async function choose(action: 'remove' | 'delete-superset') {
      menu.open.and.resolveTo(action);
      await page().openCardMenu(page().cards[0]);
      await new Promise((resolve) => setTimeout(resolve));
    }

    /** Films the nth set of the page */
    async function film(n: number, file: string) {
      recorder.next = recording({ file });
      await tapRecord(n);
    }

    async function saved() {
      http.expectOne({ method: 'PATCH', url: `${workoutsUrl}/w1` }).flush({});
      await new Promise((resolve) => setTimeout(resolve));
    }

    it('asks first when one of its sets has a video, and cancelling keeps all of it', async () => {
      openLogger({ exercises: [SQUAT, BENCH] });
      await film(1, 'clip-1.mp4');
      confirmSheet.confirm.and.resolveTo(false);
      await choose('remove');
      expect(confirmSheet.confirm).toHaveBeenCalledOnceWith({
        title: 'Remove this exercise?',
        message: 'Removes its sets and their video',
        confirmLabel: 'Remove exercise',
      });
      expect(cardIds()).toEqual(['sq', 'bp']);
      expect(page().cards[0].sets.length).toBe(2);
      expect(clip('sq-s2')).toBeDefined();
      expect(recorder.files.size).toBe(1);
    });

    it("goes with its videos once confirmed, and another exercise's video stays", async () => {
      openLogger({ exercises: [SQUAT, BENCH] });
      await film(0, 'clip-1.mp4');
      await film(1, 'clip-2.mp4');
      await film(2, 'clip-3.mp4');
      await choose('remove');
      expect(confirmSheet.confirm.calls.mostRecent().args[0].message).toBe(
        'Removes its sets and their 2 videos',
      );
      await saved();
      expect(cardIds()).toEqual(['bp']);
      expect(recorder.files).toEqual(new Set(['clip-3.mp4']));
      expect(clip('bp-s1')).toBeDefined();
    });

    it("asks nothing when its sets have no video, even if another exercise's do", async () => {
      openLogger({ exercises: [SQUAT, BENCH] });
      await film(2, 'clip-1.mp4');
      await choose('remove');
      await saved();
      expect(confirmSheet.confirm).not.toHaveBeenCalled();
      expect(cardIds()).toEqual(['bp']);
      expect(clip('bp-s1')).toBeDefined();
    });

    it('sends nothing when the exercise is gone by the time the question is answered', async () => {
      openLogger({ exercises: [SQUAT, BENCH] });
      await film(0, 'clip-1.mp4');
      confirmSheet.confirm.and.callFake(async () => {
        page().cards.splice(0, 1);
        return true;
      });
      await choose('remove');
      expect(cardIds()).toEqual(['bp']);
    });

    it('names the videos when a whole superset is deleted', async () => {
      openLogger({ exercises: [SQUAT, BENCH], superset: true });
      await film(0, 'clip-1.mp4');
      await film(2, 'clip-2.mp4');
      confirmSheet.confirm.and.resolveTo(false);
      await choose('delete-superset');
      expect(confirmSheet.confirm).toHaveBeenCalledOnceWith({
        title: 'Delete superset?',
        message: 'Removes 2 exercises, their sets and their 2 videos',
        confirmLabel: 'Delete superset',
      });
      expect(cardIds()).toEqual(['sq', 'bp']);
      expect(recorder.files.size).toBe(2);
    });
  });
});
