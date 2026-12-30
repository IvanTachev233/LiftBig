import {
  ComponentFixture,
  TestBed,
  discardPeriodicTasks,
  fakeAsync,
  flush,
  tick,
} from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { ModalController, ToastController } from '@ionic/angular';
import { ConfirmSheetService } from '../../shared/ui/confirm-sheet.component';
import { LOGGER_IONIC_TAGS, loadIonicElements } from '../../shared/ionic.testing';
import { WorkoutLoggerPage } from './workout-logger.page';
import {
  ExercisePickerComponent,
  ExercisePickerResult,
} from '../../shared/components/exercise-picker/exercise-picker.component';
import { Workout, WorkoutCard, WorkoutSet } from '../../core/workout.service';
import { environment } from '../../../environments/environment';
import { ActiveWorkoutService } from '../../core/active-workout.service';
import { AuthService } from '../../core/auth.service';
import { fakeToken } from '../../core/auth.testing';
import { WeightUnitService } from '../../core/weight-unit.service';
import { RestTimeService } from '../../core/rest-time';
import { ExerciseHistoryModalComponent } from '../../shared/components/exercise-history-modal/exercise-history-modal.component';
import { OverflowMenuService } from '../../shared/ui/overflow-menu.service';
import { OUTBOX_PLATFORM, OutboxService } from '../../core/outbox.service';
import { FakeOutboxPlatform, InstantOutbox } from '../../core/outbox.testing';
import { ReadCacheService } from '../../core/read-cache.service';

describe('WorkoutLoggerPage', () => {
  let component: WorkoutLoggerPage;
  let fixture: ComponentFixture<WorkoutLoggerPage>;
  let httpTesting: HttpTestingController;
  let queryParamsSubject: BehaviorSubject<any>;
  let router: Router;
  let toastControllerSpy: jasmine.SpyObj<ToastController>;
  let toastSpy: jasmine.SpyObj<HTMLIonToastElement>;
  let modalCtrlSpy: jasmine.SpyObj<ModalController>;
  let confirmSpy: jasmine.SpyObj<ConfirmSheetService>;
  let menuSpy: jasmine.SpyObj<OverflowMenuService>;

  const workoutsUrl = `${environment.apiUrl}/workouts`;
  const enrollmentUrl = `${environment.apiUrl}/program-enrollments/active`;
  // An id the app makes for a new workout, card or set
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  // Ionic must not load element code inside the fakeAsync tests below
  beforeEach(() => loadIonicElements(LOGGER_IONIC_TAGS));

  beforeEach(() => {
    queryParamsSubject = new BehaviorSubject<any>({});

    toastSpy = jasmine.createSpyObj('HTMLIonToastElement', ['present']);
    toastSpy.present.and.resolveTo();
    toastControllerSpy = jasmine.createSpyObj('ToastController', ['create']);
    toastControllerSpy.create.and.resolveTo(toastSpy);
    modalCtrlSpy = jasmine.createSpyObj('ModalController', ['create']);
    confirmSpy = jasmine.createSpyObj('ConfirmSheetService', ['confirm']);
    menuSpy = jasmine.createSpyObj('OverflowMenuService', ['open']);
    menuSpy.open.and.resolveTo(null);

    TestBed.configureTestingModule({
      imports: [WorkoutLoggerPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { queryParams: queryParamsSubject.asObservable() },
        },
        { provide: ToastController, useValue: toastControllerSpy },
        { provide: ConfirmSheetService, useValue: confirmSpy },
        { provide: OverflowMenuService, useValue: menuSpy },
        // Writes go out at once through the outbox; its own spec and
        // workout-logger.outbox.spec.ts cover storage and replay
        { provide: OutboxService, useClass: InstantOutbox },
        { provide: OUTBOX_PLATFORM, useValue: new FakeOutboxPlatform() },
      ],
    });
    // IonicModule gives the standalone page its own ModalController (which
    // needs IonicModule.forRoot), so stub it at the component level
    TestBed.overrideComponent(WorkoutLoggerPage, {
      add: { providers: [{ provide: ModalController, useValue: modalCtrlSpy }] },
    });

    httpTesting = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
  });

  afterEach(() => {
    httpTesting.verify();
  });

  function createComponentWithNoId() {
    fixture = TestBed.createComponent(WorkoutLoggerPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
    httpTesting.expectOne(`${workoutsUrl}/exercises`).flush([]);
  }

  function outbox() {
    return TestBed.inject(OutboxService) as unknown as InstantOutbox;
  }

  function current() {
    return component.workoutSubject.value!;
  }

  /** An API card; set ids are `<card id>-s<n>`, card order 0 = its position in the response */
  function card(
    id: string,
    exerciseId: string,
    name: string,
    reps: number[],
    supersetGroup: string | null = null,
    weight = 100,
  ): WorkoutCard {
    return {
      id,
      workoutId: 'w',
      exerciseId,
      exercise: { id: exerciseId, name },
      order: 0,
      supersetGroup,
      sets: reps.map((r, j) => ({
        id: `${id}-s${j + 1}`,
        workoutExerciseId: id,
        reps: r,
        weight,
        order: j + 1,
        made: true,
        actualReps: null,
        actualWeight: null,
        notes: null,
      })),
    };
  }

  function workoutResponse(id: string, cards: WorkoutCard[]): Workout {
    return {
      id,
      name: 'Saved Workout',
      date: new Date().toISOString(),
      status: 'IN_PROGRESS',
      totalWeightLifted: 0,
      assignedById: null,
      assignedBy: null,
      exercises: cards.map((c, i) => ({ ...c, order: c.order || i + 1 })),
    };
  }

  /** What the API returns for a PATCH body: given ids kept, new rows get ids */
  function savedResponse(id: string, body: any, names: Record<string, string>): Workout {
    return workoutResponse(
      id,
      body.exercises.map((c: any, i: number) => {
        const cardId = c.id ?? `${id}-new${i + 1}`;
        return {
          id: cardId,
          workoutId: id,
          exerciseId: c.exerciseId,
          exercise: { id: c.exerciseId, name: names[c.exerciseId] },
          order: c.order,
          supersetGroup: c.supersetGroup ?? null,
          sets: c.sets.map((s: any, j: number) => ({
            id: s.id ?? `${cardId}-new${j + 1}`,
            workoutExerciseId: cardId,
            reps: s.reps,
            weight: s.weight,
            order: s.order,
            made: s.made ?? null,
            actualReps: null,
            actualWeight: null,
            notes: null,
          })),
        };
      }),
    );
  }

  function loadWorkout(id: string, cards: WorkoutCard[]) {
    loadResponse(workoutResponse(id, cards));
  }

  /** Loads the workout; with expand, every collapsed card is opened as by a tap */
  function loadResponse(workout: Workout, expand = true) {
    queryParamsSubject.next({ id: workout.id });
    httpTesting
      .expectOne((req) => req.method === 'GET' && req.url === `${workoutsUrl}/${workout.id}`)
      .flush(workout);
    // A program workout asks for its enrollment for the week and day
    httpTesting
      .match((req) => req.url === enrollmentUrl)
      .forEach((req) => req.flush({ active: null }));
    fixture.detectChanges();
    if (expand) expandCards();
  }

  function expandCards() {
    const toggles = fixture.nativeElement.querySelectorAll('.card-toggle[aria-expanded="false"]');
    toggles.forEach((t: HTMLElement) => t.click());
    fixture.detectChanges();
  }

  /** Buttons by accessible name; a hydrated ion-button moves its aria-label into its shadow button */
  function buttonsLabelled(label: string): HTMLElement[] {
    return Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('ion-button')).filter(
      (b) =>
        (b.getAttribute('aria-label') ??
          b.shadowRoot?.querySelector('button')?.getAttribute('aria-label')) === label,
    );
  }

  /** Chooses the action in the `⋯` menu of the nth card with that exercise name */
  async function chooseInMenu(name: string, action: string, nth = 0) {
    menuSpy.open.and.resolveTo(action);
    buttonsLabelled(`${name} options`)[nth].click();
    await fixture.whenStable();
  }

  function patchBody(id: string) {
    const patch = httpTesting.expectOne(
      (req) => req.method === 'PATCH' && req.url === `${workoutsUrl}/${id}`,
    );
    const body = JSON.parse(JSON.stringify(patch.request.body));
    patch.flush({});
    return body;
  }

  /** [exerciseId, order, supersetGroup, reps per set] of each card in a PATCH body */
  function cardSummary(body: any) {
    return body.exercises.map((c: any) => [
      c.exerciseId,
      c.order,
      c.supersetGroup,
      c.sets.map((s: any) => s.reps),
    ]);
  }

  function titles(): string[] {
    return Array.from(fixture.nativeElement.querySelectorAll('.exercise-title')).map(
      (t: any) => t.textContent.trim(),
    );
  }

  function memberTitles(): string[] {
    return Array.from(
      fixture.nativeElement.querySelectorAll('.superset-card .exercise-title'),
    ).map((t: any) => t.textContent.trim());
  }

  function el(selector: string): HTMLElement {
    return fixture.nativeElement.querySelector(selector);
  }

  function stubPicker(data: ExercisePickerResult | null, role: string) {
    const modal = jasmine.createSpyObj<HTMLIonModalElement>(
      'HTMLIonModalElement',
      ['present', 'onWillDismiss'],
    );
    modal.present.and.resolveTo();
    modal.onWillDismiss.and.resolveTo({ data, role } as any);
    modalCtrlSpy.create.and.resolveTo(modal);
    return modalCtrlSpy.create;
  }

  function stubConfirm(role: string) {
    // The confirm sheet: 'destructive' confirms, anything else cancels
    confirmSpy.confirm.and.resolveTo(role === 'destructive');
    return confirmSpy.confirm;
  }

  it('should create', () => {
    createComponentWithNoId();
    expect(component).toBeTruthy();
  });

  it('opens a local draft with no id and sends no POST other than the exercises GET', () => {
    createComponentWithNoId();

    httpTesting.expectNone(
      (req) => req.method === 'POST' && req.url === workoutsUrl,
    );
    expect(component.workoutSubject.value).toBeTruthy();
    expect(current().id).toBeUndefined();
    expect(current().name).toBe('New Workout');
    expect(current().cards).toEqual([]);
    expect(component.cards).toEqual([]);
  });

  it('adding an exercise and renaming/re-dating the draft sends no requests to /workouts', () => {
    createComponentWithNoId();

    component.exercisesList = [{ id: 'ex1', name: 'Bench Press' }];
    component.addExercises([{ id: 'ex1', name: 'Bench Press' }]);

    component.workoutName = 'Push Day';
    component.updateWorkoutName();

    component.updateWorkoutDate({
      detail: { value: '2026-01-01T00:00:00.000Z' },
    });

    httpTesting.expectNone(
      (req) => req.url === workoutsUrl || req.url.startsWith(`${workoutsUrl}/`),
    );
    expect(component.cards.length).toBe(1);
    expect(current().name).toBe('Push Day');
    expect(current().date).toBe('2026-01-01T00:00:00.000Z');
  });

  /** The draft's create: answers the POST and returns its id */
  function answerCreate(): string {
    const id = current().id!;
    const post = httpTesting.expectOne((req) => req.method === 'POST' && req.url === workoutsUrl);
    expect(post.request.body.id).toBe(id);
    post.flush({ id, name: post.request.body.name, date: post.request.body.date, exercises: [] });
    return id;
  }

  /** Adds a set to the nth card of a new draft */
  function logSet(n: number, weight: number, reps: number) {
    const c = component.cards[n];
    c.newWeight = weight;
    c.newReps = reps;
    component.addSetToExercise(c);
  }

  it('adding the first set queues 1 POST with the id the app made, then a PATCH with the typed name, date, the card with its set and IN_PROGRESS status', () => {
    createComponentWithNoId();

    component.exercisesList = [{ id: 'ex1', name: 'Bench Press' }];
    component.addExercises([{ id: 'ex1', name: 'Bench Press' }]);
    component.workoutName = 'Push Day';

    const draftDate = current().date;
    const c = component.cards[0];
    logSet(0, 100, 5);
    const id = current().id!;
    expect(id).toMatch(uuid);
    // The address shows the id at once, so a reload opens it
    expect(router.navigate).toHaveBeenCalledWith(
      [],
      jasmine.objectContaining({ queryParams: { id }, replaceUrl: true }),
    );

    const postReq = httpTesting.expectOne(
      (req) => req.method === 'POST' && req.url === workoutsUrl,
    );
    expect(postReq.request.body).toEqual({ id, name: 'Push Day', date: draftDate });
    postReq.flush({ id, name: 'Push Day', date: draftDate, exercises: [] });

    const patchReq = httpTesting.expectOne(
      (req) => req.method === 'PATCH' && req.url === `${workoutsUrl}/${id}`,
    );
    const body = JSON.parse(JSON.stringify(patchReq.request.body));
    expect(body.name).toBe('Push Day');
    expect(body.date).toBe(draftDate);
    expect(body.status).toBe('IN_PROGRESS');
    // The card and set carry the ids the app made; positions from 1
    expect(body.exercises).toEqual([
      {
        id: c.id,
        exerciseId: 'ex1',
        order: 1,
        supersetGroup: null,
        sets: [{ id: c.sets[0].id, reps: 5, weight: 100, order: 1, made: true }],
      },
    ]);
    patchReq.flush({});

    // Re-emitted id after replaceUrl does not refetch
    queryParamsSubject.next({ id });
    httpTesting.expectNone(
      (req) => req.method === 'GET' && req.url === `${workoutsUrl}/${id}`,
    );
  });

  it('a workout the API no longer has is dropped from the read cache, said so, and left for the dashboard', () => {
    const forget = spyOn(TestBed.inject(ReadCacheService), 'forgetWorkout');
    createComponentWithNoId();

    queryParamsSubject.next({ id: 'gone' });
    httpTesting
      .expectOne((req) => req.method === 'GET' && req.url === `${workoutsUrl}/gone`)
      .flush({ message: 'Workout not found' }, { status: 404, statusText: 'Not Found' });

    expect(forget).toHaveBeenCalledOnceWith('gone');
    expect(toastControllerSpy.create).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({ message: 'This workout no longer exists' }),
    );
    expect(router.navigate).toHaveBeenCalledOnceWith([component.dashboardUrl()]);
  });

  it('a workout that cannot be loaded without a connection is not called gone', () => {
    const forget = spyOn(TestBed.inject(ReadCacheService), 'forgetWorkout');
    createComponentWithNoId();

    queryParamsSubject.next({ id: 'w-offline' });
    httpTesting
      .expectOne((req) => req.method === 'GET' && req.url === `${workoutsUrl}/w-offline`)
      .error(new ProgressEvent('error'), { status: 0, statusText: '' });

    expect(forget).not.toHaveBeenCalled();
    expect(toastControllerSpy.create).not.toHaveBeenCalled();
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('adding a second set, including one added while the create POST is still pending, sends no additional POST', () => {
    createComponentWithNoId();

    component.exercisesList = [{ id: 'ex1', name: 'Bench Press' }];
    component.addExercises([{ id: 'ex1', name: 'Bench Press' }]);

    logSet(0, 100, 5);
    // Double tap: a second set is added before the create is answered
    logSet(0, 90, 8);

    const postReqs = httpTesting.match(
      (req) => req.method === 'POST' && req.url === workoutsUrl,
    );
    expect(postReqs.length).toBe(1);
    const id = current().id!;
    postReqs[0].flush({ id });

    expect(patchBody(id).exercises[0].sets.map((s: any) => [s.reps, s.order])).toEqual([[5, 1]]);
    expect(patchBody(id).exercises[0].sets.map((s: any) => [s.reps, s.order])).toEqual([
      [5, 1],
      [8, 2],
    ]);

    logSet(0, 80, 3);
    expect(patchBody(id).exercises[0].sets.length).toBe(3);

    httpTesting.expectNone(
      (req) => req.method === 'POST' && req.url === workoutsUrl,
    );
  });

  it('sends a decimal reps entry as a whole number', () => {
    createComponentWithNoId();
    loadWorkout('w70', [card('c1', 'ex1', 'Bench Press', [5])]);
    const [bench] = component.cards;

    bench.newWeight = 102.5;
    bench.newReps = '8.5' as any;
    component.addSetToExercise(bench);

    expect(patchBody('w70').exercises).toEqual([
      {
        id: 'c1',
        exerciseId: 'ex1',
        order: 1,
        supersetGroup: null,
        sets: [
          { id: 'c1-s1', reps: 5, weight: 100, order: 1, made: true },
          { id: bench.sets[1].id, reps: 9, weight: 102.5, order: 2, made: true },
        ],
      },
    ]);
  });

  it('a draft left before its create is answered is still saved, and the new draft B stays as it was', () => {
    createComponentWithNoId();

    component.exercisesList = [{ id: 'ex1', name: 'Bench Press' }];
    component.addExercises([{ id: 'ex1', name: 'Bench Press' }]);
    logSet(0, 100, 5);
    const idA = current().id!;

    // User opens a new draft (B) before A's create is answered
    (router.navigate as jasmine.Spy).calls.reset();
    queryParamsSubject.next({});

    expect(current().id).toBeUndefined();
    expect(current().name).toBe('New Workout');
    expect(component.cards.length).toBe(0);

    httpTesting.expectOne((req) => req.method === 'POST' && req.url === workoutsUrl).flush({ id: idA });
    patchBody(idA);

    expect(router.navigate).not.toHaveBeenCalled();
    httpTesting.expectNone(
      (req) => req.method === 'GET' && req.url === `${workoutsUrl}/${idA}`,
    );
    expect(current().id).toBeUndefined();
    expect(current().name).toBe('New Workout');
    expect(component.cards.length).toBe(0);
  });

  it('a left draft\'s saves keep its own cards in card order with their superset, not logging order', () => {
    createComponentWithNoId();
    component.addExercises([{ id: 'ex3', name: 'Curl' }]);
    component.addExercises(
      [
        { id: 'ex1', name: 'Bench Press' },
        { id: 'ex2', name: 'Row' },
      ],
      true,
    );
    const sg = component.cards[1].supersetGroup;

    // Logged last card first
    logSet(2, 50, 8);
    logSet(1, 50, 5);
    logSet(0, 50, 10);
    const id = answerCreate();

    // Leave for a new draft before the saves are answered
    queryParamsSubject.next({});
    expect(component.cards.length).toBe(0);

    patchBody(id);
    patchBody(id);
    expect(cardSummary(patchBody(id))).toEqual([
      ['ex3', 1, null, [10]],
      ['ex1', 2, sg, [5]],
      ['ex2', 3, sg, [8]],
    ]);
  });

  it('completing the workout while its create is still in flight queues COMPLETED after its cards, and navigates only once it is saved', () => {
    createComponentWithNoId();

    component.exercisesList = [{ id: 'ex1', name: 'Bench Press' }];
    component.addExercises([{ id: 'ex1', name: 'Bench Press' }]);
    logSet(0, 100, 5);

    component.completeWorkout();
    fixture.detectChanges();
    const id = answerCreate();

    // Stays on the page until the workout is saved
    expect(router.navigate).not.toHaveBeenCalledWith(['/today']);

    expect(patchBody(id).exercises.length).toBe(1);
    expect(router.navigate).not.toHaveBeenCalledWith(['/today']);

    const done = httpTesting.expectOne(
      (req) => req.method === 'PATCH' && req.url === `${workoutsUrl}/${id}`,
    );
    expect(done.request.body).toEqual({ status: 'COMPLETED' });
    done.flush({});

    expect(router.navigate).toHaveBeenCalledWith(['/today']);
  });

  it('a failed create keeps the draft and its sets without a connection toast, and goes again with the same id before the next save', () => {
    createComponentWithNoId();

    component.exercisesList = [{ id: 'ex1', name: 'Bench Press' }];
    component.addExercises([{ id: 'ex1', name: 'Bench Press' }]);
    logSet(0, 100, 5);
    const id = current().id!;

    httpTesting
      .expectOne((req) => req.method === 'POST' && req.url === workoutsUrl)
      .flush('failed', { status: 500, statusText: 'Server Error' });
    expect(toastControllerSpy.create).not.toHaveBeenCalled();

    // Another set waits behind the create
    logSet(0, 90, 8);
    httpTesting.expectNone(() => true);
    expect(component.cards[0].sets.length).toBe(2);

    void outbox().replay();
    expect(answerCreate()).toBe(id);
    patchBody(id);
    expect(patchBody(id).exercises[0].sets.length).toBe(2);
  });

  it('a failed set save shows no connection toast and is sent again as it was', () => {
    createComponentWithNoId();

    component.exercisesList = [{ id: 'ex1', name: 'Bench Press' }];
    component.addExercises([{ id: 'ex1', name: 'Bench Press' }]);
    logSet(0, 100, 5);
    const id = answerCreate();
    patchBody(id);

    logSet(0, 80, 3);
    const failed = httpTesting.expectOne(
      (req) => req.method === 'PATCH' && req.url === `${workoutsUrl}/${id}`,
    );
    const body = JSON.parse(JSON.stringify(failed.request.body));
    failed.flush('failed', { status: 500, statusText: 'Server Error' });

    expect(toastControllerSpy.create).not.toHaveBeenCalled();
    void outbox().replay();
    expect(patchBody(id)).toEqual(body);
  });

  it('completing after a failed create closes with the sync message, and the create, cards and completion go in order later', () => {
    createComponentWithNoId();

    component.exercisesList = [{ id: 'ex1', name: 'Bench Press' }];
    component.addExercises([{ id: 'ex1', name: 'Bench Press' }]);
    logSet(0, 100, 5);
    const id = current().id!;
    httpTesting
      .expectOne((req) => req.method === 'POST' && req.url === workoutsUrl)
      .flush('failed', { status: 500, statusText: 'Server Error' });

    component.completeWorkout();
    fixture.detectChanges();

    expect(toastControllerSpy.create).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({ message: "Finished. It'll sync when you're back online." }),
    );
    expect(router.navigate).toHaveBeenCalledWith(['/today']);
    expect(current().status).toBe('COMPLETED');

    void outbox().replay();
    expect(answerCreate()).toBe(id);
    expect(patchBody(id).status).toBe('IN_PROGRESS');
    expect(patchBody(id)).toEqual({ status: 'COMPLETED' });
  });

  it('a completion the API turns away (4xx) keeps the logger open and Finish can be tapped again', () => {
    createComponentWithNoId();
    loadWorkout('w7', [card('c1', 'ex1', 'Bench Press', [5])]);

    component.completeWorkout();
    expect(current()._pendingComplete).toBeTrue();
    httpTesting
      .expectOne((req) => req.method === 'PATCH' && req.url === `${workoutsUrl}/w7`)
      .flush('gone', { status: 404, statusText: 'Not Found' });

    expect(router.navigate).not.toHaveBeenCalled();
    expect(current().status).not.toBe('COMPLETED');
    expect(current()._pendingComplete).toBeFalsy();

    component.completeWorkout();
    expect(patchBody('w7')).toEqual({ status: 'COMPLETED' });
    expect(router.navigate).toHaveBeenCalledWith(['/today']);
  });

  it('completing a saved workout whose save fails closes with the sync message and keeps the completion queued', () => {
    createComponentWithNoId();
    loadWorkout('w8', [card('c1', 'ex1', 'Bench Press', [5])]);

    component.completeWorkout();

    const patchReq = httpTesting.expectOne(
      (req) => req.method === 'PATCH' && req.url === `${workoutsUrl}/w8`,
    );
    expect(patchReq.request.body.status).toBe('COMPLETED');
    // Completing leaves the cards as they are
    expect(patchReq.request.body.exercises).toBeUndefined();
    expect(router.navigate).not.toHaveBeenCalled();
    patchReq.flush('failed', { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();

    expect(toastControllerSpy.create).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({ message: "Finished. It'll sync when you're back online." }),
    );
    expect(router.navigate).toHaveBeenCalledWith(['/today']);
    expect(outbox().pendingCount()).toBe(1);

    void outbox().replay();
    expect(patchBody('w8')).toEqual({ status: 'COMPLETED' });
  });

  it('re-emitting queryParams for the already-loaded workout does not rebuild cards or drop empty cards', () => {
    createComponentWithNoId();

    component.exercisesList = [
      { id: 'ex1', name: 'Bench Press' },
      { id: 'ex2', name: 'Squat' },
    ];

    component.addExercises([{ id: 'ex1', name: 'Bench Press' }]);
    component.addExercises([{ id: 'ex2', name: 'Squat' }]);

    expect(component.cards.length).toBe(2);
    logSet(0, 100, 5);
    const id = answerCreate();

    // A card with no sets yet is not saved
    expect(patchBody(id).exercises.map((c: any) => c.exerciseId)).toEqual(['ex1']);

    // Re-emit the id set by replaceUrl
    queryParamsSubject.next({ id });

    httpTesting.expectNone(
      (req) => req.method === 'GET' && req.url === `${workoutsUrl}/${id}`,
    );
    expect(component.cards.length).toBe(2);
  });

  describe('loading cards', () => {
    it('maps each API card to one UI card with its id, exercise name, superset and sets in order', () => {
      createComponentWithNoId();
      const sg = '88888888-8888-4888-8888-888888888888';
      loadWorkout('w60', [
        card('c1', 'ex3', 'Curl', [10, 8]),
        card('c2', 'ex1', 'Bench Press', [5], sg),
        card('c3', 'ex2', 'Row', [8, 6, 4], sg),
      ]);

      expect(
        component.cards.map((c) => [
          c.id,
          c.exerciseId,
          c.exerciseName,
          c.supersetGroup,
          c.sets.map((s) => [s.id, s.reps]),
        ]),
      ).toEqual([
        ['c1', 'ex3', 'Curl', null, [['c1-s1', 10], ['c1-s2', 8]]],
        ['c2', 'ex1', 'Bench Press', sg, [['c2-s1', 5]]],
        ['c3', 'ex2', 'Row', sg, [['c3-s1', 8], ['c3-s2', 6], ['c3-s3', 4]]],
      ]);
      expect(titles()).toEqual(['Curl', 'Bench Press', 'Row']);
      expect(memberTitles()).toEqual(['Bench Press', 'Row']);
    });

    it('new cards and sets in a saved workout go with the ids the app made, and the next save sends the same ids', () => {
      createComponentWithNoId();
      loadWorkout('w61', [card('c1', 'ex1', 'Bench Press', [5])]);
      component.addExercises([{ id: 'ex2', name: 'Row' }]);
      const [bench, row] = component.cards;

      row.newWeight = 60;
      row.newReps = 8;
      component.addSetToExercise(row);
      const patch = httpTesting.expectOne(
        (req) => req.method === 'PATCH' && req.url === `${workoutsUrl}/w61`,
      );
      const body = JSON.parse(JSON.stringify(patch.request.body));
      expect(body.exercises).toEqual([
        {
          id: 'c1',
          exerciseId: 'ex1',
          order: 1,
          supersetGroup: null,
          sets: [{ id: 'c1-s1', reps: 5, weight: 100, order: 1, made: true }],
        },
        {
          id: row.id,
          exerciseId: 'ex2',
          order: 2,
          supersetGroup: null,
          sets: [{ id: row.sets[0].id, reps: 8, weight: 60, order: 1, made: true }],
        },
      ]);
      expect(row.id).toMatch(uuid);
      expect(row.sets[0].id).toMatch(uuid);
      patch.flush(savedResponse('w61', body, { ex1: 'Bench Press', ex2: 'Row' }));

      bench.newWeight = 100;
      bench.newReps = 4;
      component.addSetToExercise(bench);
      const next = patchBody('w61');
      expect(next.exercises[0].id).toBe('c1');
      expect(next.exercises[0].sets.map((s: any) => s.id)).toEqual(['c1-s1', bench.sets[1].id]);
      expect(next.exercises[1].id).toBe(row.id);
      expect(next.exercises[1].sets[0].id).toBe(row.sets[0].id);
    });
  });

  describe('ids made by the app', () => {
    const names = { ex1: 'Back Squat', ex2: 'Row', ex3: 'Curl' };

    function pendingPatch(id: string) {
      return httpTesting.expectOne(
        (req) => req.method === 'PATCH' && req.url === `${workoutsUrl}/${id}`,
      );
    }

    function addSet(c: (typeof component.cards)[number], weight: number, reps: number) {
      c.newWeight = weight;
      c.newReps = reps;
      component.addSetToExercise(c);
    }

    it('a set added to a saved manual workout is sent with its own id, and later saves send the same id', () => {
      createComponentWithNoId();
      loadWorkout('w80', [card('c1', 'ex1', 'Back Squat', [5])]);
      const [squat] = component.cards;

      addSet(squat, 120, 1);
      const added = squat.sets[1].id;
      expect(added).toMatch(uuid);
      const patch = pendingPatch('w80');
      const body = JSON.parse(JSON.stringify(patch.request.body));
      expect(body.exercises[0].sets.map((s: any) => s.id)).toEqual(['c1-s1', added]);
      patch.flush(savedResponse('w80', body, names));

      addSet(squat, 100, 3);
      const next = patchBody('w80').exercises[0].sets.map((s: any) => s.id);
      expect(next).toEqual(['c1-s1', added, squat.sets[2].id]);
    });

    it("a draft's create carries its own id, and its cards and sets go with theirs; a card without sets isn't sent", () => {
      createComponentWithNoId();
      component.addExercises([
        { id: 'ex1', name: 'Back Squat' },
        { id: 'ex2', name: 'Row' },
        { id: 'ex3', name: 'Curl' },
      ]);
      const [squat, row, curl] = component.cards;
      addSet(squat, 100, 5);
      addSet(squat, 110, 3);
      addSet(curl, 20, 10);

      const id = current().id!;
      expect(id).toMatch(uuid);
      const post = httpTesting.expectOne((req) => req.method === 'POST' && req.url === workoutsUrl);
      expect(post.request.body.id).toBe(id);
      post.flush({ id });
      // The create's cards, then one save per later set; the last has them all
      patchBody(id);
      patchBody(id);
      const patch = pendingPatch(id);
      const body = JSON.parse(JSON.stringify(patch.request.body));
      patch.flush(savedResponse(id, body, names));

      expect(body.exercises.map((c: any) => c.id)).toEqual([squat.id, curl.id]);
      expect(body.exercises[0].sets.map((s: any) => s.id)).toEqual(squat.sets.map((s) => s.id));
      expect(row.id).toMatch(uuid);

      addSet(row, 60, 8);
      const next = patchBody(id);
      expect(next.exercises.map((c: any) => c.id)).toEqual([squat.id, row.id, curl.id]);
    });

    it('a set added while a save is in flight goes in the next save, sent after the answer', () => {
      createComponentWithNoId();
      loadWorkout('w82', [card('c1', 'ex1', 'Back Squat', [5])]);
      const [squat] = component.cards;

      addSet(squat, 120, 1);
      const first = pendingPatch('w82');
      const firstBody = JSON.parse(JSON.stringify(first.request.body));

      addSet(squat, 125, 1);
      // One write at a time, in order
      httpTesting.expectNone((req) => req.method === 'PATCH');

      first.flush(savedResponse('w82', firstBody, names));
      const second = pendingPatch('w82');
      const secondBody = JSON.parse(JSON.stringify(second.request.body));
      expect(secondBody.exercises[0].sets.map((s: any) => [s.id, s.weight])).toEqual([
        ['c1-s1', 100],
        [squat.sets[1].id, 120],
        [squat.sets[2].id, 125],
      ]);
      second.flush(savedResponse('w82', secondBody, names));
    });

    it('removing a set while a save is in flight sends the others with their own ids', () => {
      createComponentWithNoId();
      loadWorkout('w83', [card('c1', 'ex1', 'Back Squat', [5])]);
      const [squat] = component.cards;

      addSet(squat, 120, 1);
      const [loaded, added] = squat.sets;
      const first = pendingPatch('w83');
      const firstBody = JSON.parse(JSON.stringify(first.request.body));

      component.removeSet(loaded);
      first.flush(savedResponse('w83', firstBody, names));

      expect(patchBody('w83').exercises[0].sets.map((s: any) => s.id)).toEqual([added.id]);
    });

    it('a failed save keeps the change and its ids, with no connection toast, and sends the same body again', () => {
      createComponentWithNoId();
      loadWorkout('w84', [card('c1', 'ex1', 'Back Squat', [5])]);
      component.addExercises([{ id: 'ex2', name: 'Row' }]);
      const [, row] = component.cards;

      addSet(row, 60, 8);
      const failed = pendingPatch('w84');
      const body = JSON.parse(JSON.stringify(failed.request.body));
      failed.flush('failed', { status: 500, statusText: 'Server Error' });

      expect(toastControllerSpy.create).not.toHaveBeenCalled();
      expect(row.sets.length).toBe(1);

      void outbox().replay();
      expect(patchBody('w84')).toEqual(body);
    });
  });

  describe('exercise picker and supersets', () => {
    const uuidPattern =
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

    it('has no exercise ion-select; the Add Exercise button opens the picker and appends 2 returned exercises as 2 cards in order', async () => {
      createComponentWithNoId();
      const createSpy = stubPicker(
        {
          exercises: [
            { id: 'ex2', name: 'Squat' },
            { id: 'ex1', name: 'Bench Press' },
          ],
          superset: false,
        },
        'confirm',
      );

      expect(fixture.nativeElement.querySelector('ion-select')).toBeNull();
      const button: HTMLElement =
        fixture.nativeElement.querySelector('.add-exercise-btn');
      expect(button.textContent).toContain('Add exercise');
      button.click();
      await fixture.whenStable();

      expect(createSpy).toHaveBeenCalledWith(
        jasmine.objectContaining({ component: ExercisePickerComponent }),
      );
      expect(component.cards.map((c) => c.exerciseName)).toEqual([
        'Squat',
        'Bench Press',
      ]);
      expect(component.cards.every((c) => c.supersetGroup === null)).toBeTrue();
      // Each card has its own id from the start; nothing is sent until a set
      expect(component.cards.every((c) => uuid.test(c.id))).toBeTrue();
      expect(component.cards[0].id).not.toBe(component.cards[1].id);
      httpTesting.expectNone(
        (req) => req.url === workoutsUrl || req.url.startsWith(`${workoutsUrl}/`),
      );
    });

    it('dismissing the picker with nothing (back/cancel) changes nothing', async () => {
      createComponentWithNoId();
      component.addExercises([{ id: 'ex1', name: 'Bench Press' }]);
      stubPicker(null, 'cancel');

      await component.openExercisePicker();

      expect(component.cards.length).toBe(1);
      expect(component.cards[0].exerciseId).toBe('ex1');
    });

    it('adds picked exercises already in the workout as new cards and adds a coach-created exercise to the list', async () => {
      createComponentWithNoId();
      component.exercisesList = [{ id: 'ex1', name: 'Bench Press' }];
      component.addExercises([{ id: 'ex1', name: 'Bench Press' }]);
      stubPicker(
        {
          exercises: [
            { id: 'ex1', name: 'Bench Press' },
            { id: 'new1', name: 'LB21 Test Lift', createdById: 'coach1' },
          ],
          superset: true,
        },
        'confirm',
      );

      await component.openExercisePicker();

      expect(component.cards.map((c) => c.exerciseId)).toEqual([
        'ex1',
        'ex1',
        'new1',
      ]);
      expect(component.cards[0].supersetGroup).toBeNull();
      expect(component.cards[1].supersetGroup).toMatch(uuidPattern);
      expect(component.cards[2].supersetGroup).toBe(
        component.cards[1].supersetGroup,
      );
      expect(component.exercisesList.some((e) => e.id === 'new1')).toBeTrue();
    });

    it('adding the same superset twice gives 2 separate superset blocks', async () => {
      createComponentWithNoId();
      const pair = [
        { id: 'ex1', name: 'Bench Press' },
        { id: 'ex2', name: 'Row' },
      ];
      component.addExercises(pair, true);
      component.addExercises(pair, true);
      fixture.detectChanges();

      const groups = component.cards.map((c) => c.supersetGroup);
      expect(component.cards.map((c) => c.exerciseId)).toEqual([
        'ex1',
        'ex2',
        'ex1',
        'ex2',
      ]);
      expect(groups[0]).toBe(groups[1]);
      expect(groups[2]).toBe(groups[3]);
      expect(groups[2]).not.toBe(groups[0]);
      expect(
        fixture.nativeElement.querySelectorAll('ion-card.superset-card').length,
      ).toBe(2);
    });

    it('a superset of 2 gives both cards one shared id, and every card in the PATCH body carries it', async () => {
      createComponentWithNoId();
      stubPicker(
        {
          exercises: [
            { id: 'ex1', name: 'Bench Press' },
            { id: 'ex2', name: 'Row' },
          ],
          superset: true,
        },
        'confirm',
      );

      await component.openExercisePicker();

      const [a, b] = component.cards;
      expect(a.supersetGroup).toMatch(uuidPattern);
      expect(b.supersetGroup).toBe(a.supersetGroup);
      const id = a.supersetGroup;

      a.newWeight = 100;
      a.newReps = 5;
      component.addSetToExercise(a);
      const w9 = answerCreate();
      expect(cardSummary(patchBody(w9))).toEqual([['ex1', 1, id, [5]]]);

      b.newWeight = 60;
      b.newReps = 10;
      component.addSetToExercise(b);
      expect(cardSummary(patchBody(w9))).toEqual([
        ['ex1', 1, id, [5]],
        ['ex2', 2, id, [10]],
      ]);

      fixture.detectChanges();
      expect(fixture.nativeElement.querySelectorAll('.superset-block').length).toBe(1);
    });

    it('non-superset cards are saved with supersetGroup null, keeping their card and set ids', () => {
      createComponentWithNoId();
      loadWorkout('w10', [card('c1', 'ex1', 'Bench Press', [5])]);

      component.toggleSetCompletion(component.cards[0].sets[0]);

      expect(patchBody('w10').exercises).toEqual([
        {
          id: 'c1',
          exerciseId: 'ex1',
          order: 1,
          supersetGroup: null,
          sets: [{ id: 'c1-s1', reps: 5, weight: 100, order: 1, made: null }],
        },
      ]);
    });

    it('a self tick sends made true in the full PATCH, an untick sends made null, and no result fields are sent', () => {
      createComponentWithNoId();
      const unticked = card('c1', 'ex1', 'Bench Press', [5]);
      unticked.sets[0].made = null;
      loadWorkout('w14', [unticked]);
      const tick = () =>
        (el('.set-row ion-button ion-icon[name="checkmark"]').parentElement as HTMLElement).click();

      tick();
      const ticked = patchBody('w14');
      expect(ticked.exercises[0].sets).toEqual([
        { id: 'c1-s1', reps: 5, weight: 100, order: 1, made: true },
      ]);
      expect(ticked.status).toBeUndefined();

      tick();
      expect(patchBody('w14').exercises[0].sets[0].made).toBeNull();
      httpTesting.expectNone((req) => req.url.includes('/sets/'));
    });

    it('loading cards that share a supersetGroup renders one superset block with both members next to each other', () => {
      createComponentWithNoId();
      const sg = '11111111-1111-4111-8111-111111111111';
      loadWorkout('w11', [
        card('c1', 'ex1', 'Bench Press', [5], sg),
        card('c2', 'ex3', 'Curl', [10]),
        card('c3', 'ex2', 'Row', [8], sg),
      ]);

      const blocks = fixture.nativeElement.querySelectorAll('.superset-block');
      expect(blocks.length).toBe(1);
      expect(blocks[0].querySelector('.superset-label').textContent).toContain('SUPERSET');
      const blockTitles = Array.from(
        blocks[0].querySelectorAll('.exercise-card .exercise-title'),
      ).map((e: any) => e.textContent.trim());
      expect(blockTitles).toEqual(['Bench Press', 'Row']);
      expect(fixture.nativeElement.querySelectorAll('.exercise-card').length).toBe(3);
    });

    it('removing 1 of 2 superset exercises clears the remaining card, and the next save sends supersetGroup null', () => {
      createComponentWithNoId();
      const sg = '22222222-2222-4222-8222-222222222222';
      loadWorkout('w12', [
        card('c1', 'ex1', 'Bench Press', [5], sg),
        card('c2', 'ex2', 'Row', [8, 8], sg),
      ]);
      expect(fixture.nativeElement.querySelectorAll('.superset-block').length).toBe(1);

      component.removeExercise(component.cards[0]);

      const body = patchBody('w12');
      expect(body.exercises.length).toBe(1);
      expect(body.exercises[0]).toEqual(
        jasmine.objectContaining({ id: 'c2', order: 1, supersetGroup: null }),
      );
      expect(body.exercises[0].sets.length).toBe(2);

      expect(component.cards[0].supersetGroup).toBeNull();
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelectorAll('.superset-block').length).toBe(0);
    });

    it('a stored superset with only 1 member left loads as a normal card with no supersetGroup', () => {
      createComponentWithNoId();
      loadWorkout('w13', [
        card('c1', 'ex1', 'Bench Press', [5], '33333333-3333-4333-8333-333333333333'),
      ]);

      expect(component.cards[0].supersetGroup).toBeNull();
      expect(fixture.nativeElement.querySelectorAll('.superset-block').length).toBe(0);
    });

    describe('card order', () => {
      const sg = '66666666-6666-4666-8666-666666666666';
      const names = { ex1: 'Back Squat', ex2: 'Front Squat', ex3: 'Curl', ex9: 'Snatch' };

      // Curl, then a superset [Back Squat (2 sets) + Front Squat], saved with
      // gaps in order and returned in shuffled order; replaces Back Squat
      // with Snatch and returns the PATCH body
      async function replaceFirstSupersetMember(id: string) {
        const curl = { ...card('c3', 'ex3', 'Curl', [10]), order: 10 };
        const back = { ...card('c1', 'ex1', 'Back Squat', [5, 3], sg), order: 20 };
        const front = { ...card('c2', 'ex2', 'Front Squat', [6], sg), order: 40 };
        back.sets = [back.sets[1], back.sets[0]];
        loadWorkout(id, [front, back, curl]);
        stubPicker({ exercises: [{ id: 'ex9', name: 'Snatch' }], superset: false }, 'confirm');

        await chooseInMenu('Back Squat', 'replace');

        return patchBody(id);
      }

      it('renders cards, superset members and sets in saved order when the API returns them out of order', () => {
        createComponentWithNoId();
        const row = { ...card('c2', 'ex2', 'Row', [8], sg), order: 3 };
        const curl = { ...card('c3', 'ex3', 'Curl', [10], null), order: 1 };
        const bench = { ...card('c1', 'ex1', 'Bench Press', [5, 4], sg), order: 2 };
        bench.sets = [bench.sets[1], bench.sets[0]];
        loadWorkout('w40', [row, curl, bench]);

        expect(component.cards.map((c) => c.exerciseId)).toEqual(['ex3', 'ex1', 'ex2']);
        expect(component.cards[1].sets.map((s) => s.reps)).toEqual([5, 4]);
        expect(titles()).toEqual(['Curl', 'Bench Press', 'Row']);
        expect(memberTitles()).toEqual(['Bench Press', 'Row']);
      });

      it('after replacing the first superset member, the PATCH sends cards by position with the replaced card first in the superset, keeping its id and sets', async () => {
        createComponentWithNoId();
        const body = await replaceFirstSupersetMember('w41');

        expect(body.exercises).toEqual([
          {
            id: 'c3',
            exerciseId: 'ex3',
            order: 1,
            supersetGroup: null,
            sets: [{ id: 'c3-s1', reps: 10, weight: 100, order: 1, made: true }],
          },
          {
            id: 'c1',
            exerciseId: 'ex9',
            order: 2,
            supersetGroup: sg,
            sets: [
              { id: 'c1-s1', reps: 5, weight: 100, order: 1, made: true },
              { id: 'c1-s2', reps: 3, weight: 100, order: 2, made: true },
            ],
          },
          {
            id: 'c2',
            exerciseId: 'ex2',
            order: 3,
            supersetGroup: sg,
            sets: [{ id: 'c2-s1', reps: 6, weight: 100, order: 1, made: true }],
          },
        ]);
      });

      it('a reload of the saved cards, in any response order, shows the same cards in the same order', async () => {
        createComponentWithNoId();
        const body = await replaceFirstSupersetMember('w42');

        // Same component, another workout id, so the GET runs again
        const saved = savedResponse('w42b', body, names);
        saved.exercises.reverse();
        loadResponse(saved);

        expect(titles()).toEqual(['Curl', 'Snatch', 'Front Squat']);
        expect(memberTitles()).toEqual(['Snatch', 'Front Squat']);
        expect(component.cards[1].sets.map((s) => s.reps)).toEqual([5, 3]);
      });

      it('a set added to an earlier card after a later card has sets stays in its card; card order is unchanged', () => {
        createComponentWithNoId();
        loadWorkout('w43', [
          card('c1', 'ex1', 'Bench Press', [5]),
          card('c2', 'ex2', 'Row', [8]),
        ]);

        const bench = component.cards[0];
        bench.newWeight = 100;
        bench.newReps = 4;
        component.addSetToExercise(bench);

        const body = patchBody('w43');
        expect(cardSummary(body)).toEqual([
          ['ex1', 1, null, [5, 4]],
          ['ex2', 2, null, [8]],
        ]);
        expect(body.exercises[0].sets.map((s: any) => [s.id, s.order])).toEqual([
          ['c1-s1', 1],
          [bench.sets[1].id, 2],
        ]);
      });

      it('the draft-create PATCH orders cards by position, not logging time', () => {
        createComponentWithNoId();
        component.addExercises([{ id: 'ex3', name: 'Curl' }]);
        component.addExercises(
          [
            { id: 'ex1', name: 'Bench Press' },
            { id: 'ex2', name: 'Row' },
          ],
          true,
        );
        const [curl, , row] = component.cards;

        // The later card gets its set first, then the earlier one while the POST is pending;
        // each save sends the cards with sets by position
        row.newWeight = 60;
        row.newReps = 8;
        component.addSetToExercise(row);
        curl.newWeight = 20;
        curl.newReps = 10;
        component.addSetToExercise(curl);

        const w44 = answerCreate();
        expect(cardSummary(patchBody(w44))).toEqual([['ex2', 1, row.supersetGroup, [8]]]);
        expect(cardSummary(patchBody(w44))).toEqual([
          ['ex3', 1, null, [10]],
          ['ex2', 2, row.supersetGroup, [8]],
        ]);
      });
    });

    describe('superset card', () => {
      const sg = '44444444-4444-4444-8444-444444444444';

      // Curl, then a superset of Bench Press (2 sets) and Row
      function loadSuperset(id: string) {
        loadWorkout(id, [
          card('c3', 'ex3', 'Curl', [10], null, 20),
          card('c1', 'ex1', 'Bench Press', [5, 4], sg),
          card('c2', 'ex2', 'Row', [8], sg, 60),
        ]);
      }

      it('draws a superset of 2 as exactly 1 ion-card holding both members', () => {
        createComponentWithNoId();
        loadWorkout('w20', [
          card('c1', 'ex1', 'Bench Press', [5], sg),
          card('c2', 'ex2', 'Row', [8], sg),
        ]);

        const cards = fixture.nativeElement.querySelectorAll('ion-card');
        expect(cards.length).toBe(1);
        expect(cards[0].getAttribute('role')).toBe('group');
        expect(cards[0].getAttribute('aria-label')).toBe('Superset');
        expect(cards[0].textContent).toContain('SUPERSET');
        expect(cards[0].textContent).toContain('Bench Press');
        expect(cards[0].textContent).toContain('Row');
        expect(cards[0].querySelectorAll('ion-card').length).toBe(0);
        expect(cards[0].querySelectorAll('.set-row').length).toBe(2);
        expect(cards[0].querySelectorAll('.add-set-row').length).toBe(2);
      });

      // ion-card drops a host aria-label once it loads, so the name must come
      // from aria-labelledby pointing at the SUPERSET label inside the group
      function expectNamedSuperset(group: HTMLElement, memberNames: string[]) {
        const labelId = group.getAttribute('aria-labelledby');
        expect(labelId).toBeTruthy();
        const label = document.getElementById(labelId!);
        expect(label).toBeTruthy();
        expect(label!.textContent!.trim().toLowerCase()).toBe('superset');
        expect(group.contains(label)).toBeTrue();
        const groupTitles = Array.from(group.querySelectorAll('.exercise-title')).map(
          (t) => t.textContent!.trim(),
        );
        expect(groupTitles).toEqual(memberNames);
      }

      it('each superset group is named by its own SUPERSET label, which contains both members', () => {
        createComponentWithNoId();
        const sg2 = '55555555-5555-4555-8555-555555555555';
        loadWorkout('w29', [
          card('c1', 'ex1', 'Bench Press', [5], sg),
          card('c2', 'ex2', 'Row', [8], sg),
          card('c3', 'ex3', 'Curl', [10], sg2),
          card('c4', 'ex4', 'Dip', [12], sg2),
        ]);

        const groups = Array.from(
          fixture.nativeElement.querySelectorAll('[role="group"]'),
        ) as HTMLElement[];
        expect(groups.length).toBe(2);
        expect(groups[0].getAttribute('aria-labelledby')).not.toBe(
          groups[1].getAttribute('aria-labelledby'),
        );
        expectNamedSuperset(groups[0], ['Bench Press', 'Row']);
        expectNamedSuperset(groups[1], ['Curl', 'Dip']);
      });

      it("each member's ⋯ menu offers Replace, History, Delete superset and Remove; a standalone card's has no Delete superset", async () => {
        createComponentWithNoId();
        loadSuperset('w21');

        const offered = async (name: string) => {
          await chooseInMenu(name, '');
          const [actions, header] = menuSpy.open.calls.mostRecent().args;
          return [header, actions.map((a) => [a.id, a.text, !!a.destructive])];
        };
        for (const name of ['Bench Press', 'Row']) {
          expect(await offered(name)).toEqual([
            name,
            [
              ['replace', 'Replace', false],
              ['history', 'History', false],
              ['delete-superset', 'Delete superset', true],
              ['remove', 'Remove', true],
            ],
          ]);
        }
        expect(await offered('Curl')).toEqual([
          'Curl',
          [
            ['replace', 'Replace', false],
            ['history', 'History', false],
            ['remove', 'Remove', true],
          ],
        ]);
        expect(buttonsLabelled('Delete superset')).toEqual([]);
        httpTesting.expectNone((req) => req.method === 'PATCH');
      });

      it('confirming Delete superset removes both members, and the PATCH has neither card', async () => {
        createComponentWithNoId();
        loadSuperset('w22');
        const createSpy = stubConfirm('destructive');

        await chooseInMenu('Bench Press', 'delete-superset');

        expect(createSpy).toHaveBeenCalledWith(
          jasmine.objectContaining({
            title: 'Delete superset?',
            message: 'Removes 2 exercises and their sets',
            confirmLabel: 'Delete superset',
          }),
        );
        expect(component.cards.map((c) => c.exerciseId)).toEqual(['ex3']);
        expect(cardSummary(patchBody('w22'))).toEqual([['ex3', 1, null, [10]]]);

        fixture.detectChanges();
        expect(fixture.nativeElement.querySelectorAll('.superset-card').length).toBe(0);
        expect(fixture.nativeElement.querySelectorAll('ion-card').length).toBe(1);
      });

      it('cancelling Delete superset changes nothing and sends no request', async () => {
        createComponentWithNoId();
        loadSuperset('w23');
        stubConfirm('cancel');

        await component.removeSuperset(sg);

        httpTesting.expectNone(
          (req) => req.url === workoutsUrl || req.url.startsWith(`${workoutsUrl}/`),
        );
        expect(component.cards.map((c) => c.exerciseId)).toEqual(['ex3', 'ex1', 'ex2']);
        expect(component.cards.map((c) => c.sets.length)).toEqual([1, 2, 1]);
        expect(component.cards.map((c) => c.supersetGroup)).toEqual([null, sg, sg]);
      });

      it('deleting one member turns the other into a standalone card, saved with supersetGroup null', async () => {
        createComponentWithNoId();
        loadSuperset('w24');

        await chooseInMenu('Bench Press', 'remove');

        expect(confirmSpy.confirm).not.toHaveBeenCalled();
        const body = patchBody('w24');
        expect(cardSummary(body)).toEqual([
          ['ex3', 1, null, [10]],
          ['ex2', 2, null, [8]],
        ]);
        expect(body.exercises.map((c: any) => c.id)).toEqual(['c3', 'c2']);

        fixture.detectChanges();
        expect(fixture.nativeElement.querySelectorAll('.superset-card').length).toBe(0);
        const cardTitles = Array.from(
          fixture.nativeElement.querySelectorAll('ion-card.exercise-card .exercise-title'),
        ).map((t: any) => t.textContent.trim());
        expect(cardTitles).toEqual(['Curl', 'Row']);
      });

      it('Replace swaps the exercise in place and PATCHes the card with the new exerciseId, same id, superset and sets', async () => {
        createComponentWithNoId();
        loadSuperset('w25');
        const createSpy = stubPicker(
          { exercises: [{ id: 'ex9', name: 'Incline Press' }], superset: false },
          'confirm',
        );

        await chooseInMenu('Bench Press', 'replace');

        const props = createSpy.calls.mostRecent().args[0]!.componentProps as any;
        expect(props.mode).toBe('replace');
        expect(props.excludeIds).toBeUndefined();

        expect(component.cards.map((c) => c.exerciseId)).toEqual(['ex3', 'ex9', 'ex2']);
        expect(component.cards[1].exerciseName).toBe('Incline Press');
        expect(component.cards[1].supersetGroup).toBe(sg);
        expect(component.cards[1].sets.length).toBe(2);
        expect(component.exercisesList.some((e) => e.id === 'ex9')).toBeTrue();

        const body = patchBody('w25');
        expect(body.exercises.map((c: any) => c.exerciseId)).toEqual(['ex3', 'ex9', 'ex2']);
        expect(body.exercises[1]).toEqual({
          id: 'c1',
          exerciseId: 'ex9',
          order: 2,
          supersetGroup: sg,
          sets: [
            { id: 'c1-s1', reps: 5, weight: 100, order: 1, made: true },
            { id: 'c1-s2', reps: 4, weight: 100, order: 2, made: true },
          ],
        });

        fixture.detectChanges();
        expect(memberTitles()).toEqual(['Incline Press', 'Row']);
      });

      it('the standalone card ⋯ button is labelled with the exercise name', () => {
        createComponentWithNoId();
        loadSuperset('w27');

        const curl = buttonsLabelled('Curl options');
        expect(curl.length).toBe(1);
        expect(curl[0].closest('ion-card.exercise-card')).toBeTruthy();
      });

      it('Replace on a standalone card swaps the exercise in place, keeps its sets and leaves supersetGroup null', async () => {
        createComponentWithNoId();
        loadSuperset('w28');
        stubPicker(
          { exercises: [{ id: 'ex9', name: 'Hammer Curl' }], superset: false },
          'confirm',
        );

        await chooseInMenu('Curl', 'replace');

        expect(component.cards.map((c) => c.exerciseId)).toEqual(['ex9', 'ex1', 'ex2']);
        expect(component.cards[0].exerciseName).toBe('Hammer Curl');
        expect(component.cards[0].supersetGroup).toBeNull();

        const body = patchBody('w28');
        expect(cardSummary(body)).toEqual([
          ['ex9', 1, null, [10]],
          ['ex1', 2, sg, [5, 4]],
          ['ex2', 3, sg, [8]],
        ]);
        expect(body.exercises[0]).toEqual(
          jasmine.objectContaining({ id: 'c3', exerciseId: 'ex9', supersetGroup: null }),
        );
        expect(body.exercises[0].sets[0]).toEqual(
          jasmine.objectContaining({ id: 'c3-s1', weight: 20, reps: 10 }),
        );

        fixture.detectChanges();
        expect(el('ion-card.exercise-card .exercise-title').textContent!.trim()).toBe('Hammer Curl');
      });

      it('dismissing the replace picker with nothing changes nothing and sends no request', async () => {
        createComponentWithNoId();
        loadSuperset('w26');
        stubPicker(null, 'cancel');

        await component.replaceExercise(component.cards[1]);

        httpTesting.expectNone(
          (req) => req.url === workoutsUrl || req.url.startsWith(`${workoutsUrl}/`),
        );
        expect(component.cards.map((c) => c.exerciseId)).toEqual(['ex3', 'ex1', 'ex2']);
        expect(component.cards[1].exerciseName).toBe('Bench Press');
        expect(component.cards[1].sets.length).toBe(2);
      });
    });

    describe('remove set guard', () => {
      function removeSetButtons(): any[] {
        return Array.from(
          fixture.nativeElement.querySelectorAll('ion-item-option[aria-label^="Remove set"]'),
        );
      }

      it('shows the same red trash button as deleting a workout, and a full swipe removes the set too', () => {
        createComponentWithNoId();
        loadWorkout('w32', [card('c1', 'ex1', 'Bench Press', [5, 4])]);

        const button = removeSetButtons()[0];
        expect(button.classList).toContain('swipe-delete');
        expect(button.querySelector('ion-icon').name).toBe('trash-outline');
        expect(button.textContent.trim()).toBe('Remove');

        button.parentElement.dispatchEvent(new CustomEvent('ionSwipe', { detail: { side: 'end' } }));
        expect(patchBody('w32').exercises[0].sets.map((s: any) => s.id)).toEqual(['c1-s2']);
      });

      it('has no remove-set button on a card with 1 set, and removeSet on it changes nothing and sends no PATCH', () => {
        createComponentWithNoId();
        loadWorkout('w30', [card('c1', 'ex1', 'Bench Press', [5])]);

        expect(removeSetButtons()).toEqual([]);

        const set = component.cards[0].sets[0];
        component.removeSet(set);

        httpTesting.expectNone(
          (req) => req.url === workoutsUrl || req.url.startsWith(`${workoutsUrl}/`),
        );
        expect(component.cards[0].sets).toEqual([set]);
        expect(current().cards[0].sets).toEqual([set]);
      });

      it('with 2 sets, removing one PATCHes 1 set and the remaining set has no button', () => {
        createComponentWithNoId();
        loadWorkout('w31', [card('c1', 'ex1', 'Bench Press', [5, 4])]);

        const buttons = removeSetButtons();
        expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Remove set 1', 'Remove set 2']);

        buttons[0].click();

        const body = patchBody('w31');
        expect(body.exercises[0].sets).toEqual([
          { id: 'c1-s2', reps: 4, weight: 100, order: 1, made: true },
        ]);

        fixture.detectChanges();
        expect(removeSetButtons()).toEqual([]);
      });

      it('has no remove-set button on a superset member with 1 set', () => {
        createComponentWithNoId();
        const sg = '99999999-9999-4999-8999-999999999999';
        loadWorkout('w32', [
          card('c1', 'ex1', 'Bench Press', [5, 4], sg),
          card('c2', 'ex2', 'Row', [8], sg),
        ]);

        const rowCard = component.cards.find((c) => c.exerciseId === 'ex2')!;
        expect(rowCard.sets.length).toBe(1);
        // Both of the other member's sets
        expect(removeSetButtons().map((b) => b.getAttribute('aria-label'))).toEqual(['Remove set 1', 'Remove set 2']);

        component.removeSet(rowCard.sets[0]);
        httpTesting.expectNone((req) => req.method === 'PATCH');
        expect(rowCard.sets.length).toBe(1);
      });
    });

    describe('same exercise on more than one card', () => {
      const sg = '77777777-7777-4777-8777-777777777777';

      it('replace mode lists all exercises: the picker gets the full list and no excludeIds', async () => {
        createComponentWithNoId();
        loadWorkout('w50', [
          card('c1', 'ex1', 'Bench Press', [5]),
          card('c2', 'ex2', 'Row', [8]),
        ]);
        const all = [
          { id: 'ex1', name: 'Bench Press' },
          { id: 'ex2', name: 'Row' },
          { id: 'ex3', name: 'Curl' },
        ];
        component.exercisesList = all;
        const createSpy = stubPicker(null, 'cancel');

        await component.replaceExercise(component.cards[0]);

        const props = createSpy.calls.mostRecent().args[0]!.componentProps as any;
        expect(props.mode).toBe('replace');
        expect(props.exercises).toBe(all);
        expect(props.excludeIds).toBeUndefined();
      });

      it('replacing a card with an exercise already on another card shows it on both, saves it in place and reloads as separate cards', async () => {
        createComponentWithNoId();
        loadWorkout('w51', [
          card('c3', 'ex3', 'Curl', [10]),
          card('c1', 'ex1', 'Bench Press', [5, 4], sg),
          card('c2', 'ex2', 'Row', [8], sg),
        ]);
        stubPicker({ exercises: [{ id: 'ex3', name: 'Curl' }], superset: false }, 'confirm');

        await component.replaceExercise(component.cards[1]);

        expect(component.cards.map((c) => [c.exerciseId, c.supersetGroup])).toEqual([
          ['ex3', null],
          ['ex3', sg],
          ['ex2', sg],
        ]);
        const body = patchBody('w51');
        expect(body.exercises.map((c: any) => c.id)).toEqual(['c3', 'c1', 'c2']);
        expect(cardSummary(body)).toEqual([
          ['ex3', 1, null, [10]],
          ['ex3', 2, sg, [5, 4]],
          ['ex2', 3, sg, [8]],
        ]);
        fixture.detectChanges();
        expect(titles()).toEqual(['Curl', 'Curl', 'Row']);
        expect(memberTitles()).toEqual(['Curl', 'Row']);

        // Same component, another workout id, so the GET runs again
        loadResponse(savedResponse('w51b', body, { ex2: 'Row', ex3: 'Curl' }));

        expect(titles()).toEqual(['Curl', 'Curl', 'Row']);
        expect(memberTitles()).toEqual(['Curl', 'Row']);
        expect(
          component.cards.map((c) => [c.exerciseId, c.supersetGroup, c.sets.map((s) => s.reps)]),
        ).toEqual([
          ['ex3', null, [10]],
          ['ex3', sg, [5, 4]],
          ['ex2', sg, [8]],
        ]);
      });

      it('2 adjacent cards with the same exercise in one superset are saved as 2 cards and reload as 2 cards in one superset block', async () => {
        createComponentWithNoId();
        loadWorkout('w55', [
          card('c1', 'ex1', 'Bench Press', [5], sg),
          card('c2', 'ex2', 'Row', [8], sg),
        ]);
        stubPicker({ exercises: [{ id: 'ex1', name: 'Bench Press' }], superset: false }, 'confirm');

        await component.replaceExercise(component.cards[1]);

        const body = patchBody('w55');
        expect(body.exercises.length).toBe(2);
        expect(body.exercises.map((c: any) => c.id)).toEqual(['c1', 'c2']);
        expect(cardSummary(body)).toEqual([
          ['ex1', 1, sg, [5]],
          ['ex1', 2, sg, [8]],
        ]);

        loadResponse(savedResponse('w55b', body, { ex1: 'Bench Press' }));

        expect(component.cards.length).toBe(2);
        expect(fixture.nativeElement.querySelectorAll('.superset-block').length).toBe(1);
        expect(fixture.nativeElement.querySelectorAll('ion-card').length).toBe(1);
        expect(memberTitles()).toEqual(['Bench Press', 'Bench Press']);
        expect(
          component.cards.map((c) => [c.id, c.supersetGroup, c.sets.map((s) => s.reps)]),
        ).toEqual([
          ['c1', sg, [5]],
          ['c2', sg, [8]],
        ]);
      });

      it('2 adjacent standalone cards with the same exercise are saved as 2 cards and reload as 2 cards', async () => {
        createComponentWithNoId();
        loadWorkout('w56', [
          card('c1', 'ex1', 'Bench Press', [5]),
          card('c2', 'ex2', 'Row', [8, 6]),
        ]);
        stubPicker({ exercises: [{ id: 'ex1', name: 'Bench Press' }], superset: false }, 'confirm');

        await component.replaceExercise(component.cards[1]);

        const body = patchBody('w56');
        expect(cardSummary(body)).toEqual([
          ['ex1', 1, null, [5]],
          ['ex1', 2, null, [8, 6]],
        ]);

        loadResponse(savedResponse('w56b', body, { ex1: 'Bench Press' }));

        expect(component.cards.map((c) => [c.id, c.sets.map((s) => s.reps)])).toEqual([
          ['c1', [5]],
          ['c2', [8, 6]],
        ]);
        expect(fixture.nativeElement.querySelectorAll('.superset-block').length).toBe(0);
        expect(fixture.nativeElement.querySelectorAll('ion-card.exercise-card').length).toBe(2);
        expect(titles()).toEqual(['Bench Press', 'Bench Press']);
      });

      it('deleting one of two cards with the same exercise removes only that card', async () => {
        createComponentWithNoId();
        loadWorkout('w52', [
          card('c1', 'ex1', 'Bench Press', [5, 4]),
          card('c2', 'ex2', 'Row', [8]),
          card('c3', 'ex1', 'Bench Press', [3]),
        ]);
        expect(component.cards.map((c) => c.exerciseId)).toEqual(['ex1', 'ex2', 'ex1']);

        expect(buttonsLabelled('Bench Press options').length).toBe(2);
        await chooseInMenu('Bench Press', 'remove');

        const body = patchBody('w52');
        expect(body.exercises.map((c: any) => c.id)).toEqual(['c2', 'c3']);
        expect(cardSummary(body)).toEqual([
          ['ex2', 1, null, [8]],
          ['ex1', 2, null, [3]],
        ]);
        expect(component.cards.map((c) => [c.exerciseId, c.sets.length])).toEqual([
          ['ex2', 1],
          ['ex1', 1],
        ]);
      });

      it('Delete superset keeps a standalone card with the same exercise as a member', async () => {
        createComponentWithNoId();
        loadWorkout('w53', [
          card('c1', 'ex1', 'Bench Press', [5]),
          card('c2', 'ex1', 'Bench Press', [3], sg),
          card('c3', 'ex2', 'Row', [8], sg),
        ]);
        const createSpy = stubConfirm('destructive');

        // The second Bench Press card is the superset member
        await chooseInMenu('Bench Press', 'delete-superset', 1);

        expect(createSpy).toHaveBeenCalledWith(
          jasmine.objectContaining({ message: 'Removes 2 exercises and their sets' }),
        );
        const body = patchBody('w53');
        expect(body.exercises.map((c: any) => c.id)).toEqual(['c1']);
        expect(cardSummary(body)).toEqual([['ex1', 1, null, [5]]]);
        expect(component.cards.map((c) => [c.exerciseId, c.sets.length])).toEqual([['ex1', 1]]);
      });

      it('non-adjacent cards with the same exercise load as separate cards', () => {
        createComponentWithNoId();
        loadWorkout('w54', [
          card('c1', 'ex1', 'Bench Press', [5]),
          card('c2', 'ex2', 'Row', [8]),
          card('c3', 'ex1', 'Bench Press', [4]),
        ]);

        expect(component.cards.map((c) => [c.exerciseId, c.sets.map((s) => s.reps)])).toEqual([
          ['ex1', [5]],
          ['ex2', [8]],
          ['ex1', [4]],
        ]);
        expect(titles()).toEqual(['Bench Press', 'Row', 'Bench Press']);
        expect(fixture.nativeElement.querySelectorAll('ion-card').length).toBe(3);
      });
    });
  });

  describe('assigned workout', () => {
    const sg = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

    function plannedSet(
      id: string,
      reps: number,
      weight: number | null,
      made: boolean | null = null,
      notes: string | null = null,
    ): WorkoutSet {
      return { id, reps, weight, order: 0, made, actualReps: null, actualWeight: null, notes };
    }

    function plannedCard(
      id: string,
      exerciseId: string,
      name: string,
      sets: WorkoutSet[],
      supersetGroup: string | null = null,
    ): WorkoutCard {
      return {
        id,
        exerciseId,
        exercise: { id: exerciseId, name },
        order: 0,
        supersetGroup,
        sets: sets.map((s, j) => ({ ...s, workoutExerciseId: id, order: j + 1 })),
      };
    }

    // Squat (made, missed, unset with a null weight), Squat again,
    // then a superset of Bench and Row
    function loadAssigned(id = 'a1', coachName: string | null = 'Coach Kim') {
      const response: Workout = {
        ...workoutResponse(id, [
          plannedCard('c1', 'squat', 'Squat', [
            plannedSet('s1', 5, 100, true, 'Pause at the bottom'),
            plannedSet('s2', 5, 100, false),
            plannedSet('s3', 3, null),
          ]),
          plannedCard('c2', 'squat', 'Squat', [plannedSet('s4', 8, 80)]),
          plannedCard('c3', 'bench', 'Bench', [plannedSet('s5', 6, 60)], sg),
          plannedCard('c4', 'row', 'Row', [plannedSet('s6', 10, 50)], sg),
        ]),
        name: 'Day 1',
        status: 'PLANNED',
        assignedById: 'coach1',
        assignedBy: { id: 'coach1', name: coachName },
      };
      createComponentWithNoId();
      loadResponse(response);
    }

    function setUrl(workoutId: string, setId: string) {
      return `${workoutsUrl}/${workoutId}/sets/${setId}`;
    }

    function resultRequests(workoutId: string, setId: string) {
      return httpTesting.match(
        (req) => req.method === 'PATCH' && req.url === setUrl(workoutId, setId),
      );
    }

    /** Flushes the single pending result PATCH of a set and returns its body */
    function resultBody(workoutId: string, setId: string) {
      const req = httpTesting.expectOne(
        (r) => r.method === 'PATCH' && r.url === setUrl(workoutId, setId),
      );
      const body = JSON.parse(JSON.stringify(req.request.body));
      req.flush({});
      return body;
    }

    function setRows(): HTMLElement[] {
      return Array.from(fixture.nativeElement.querySelectorAll('.set-row:not(.set-head)'));
    }

    function madeButtons(): HTMLElement[] {
      return Array.from(fixture.nativeElement.querySelectorAll('ion-button.made-col'));
    }

    /** Sets an actual input's model and fires its ionChange, as a commit on blur does */
    function enterActual(rowIndex: number, field: 'actualReps' | 'actualWeight', value: any) {
      const set = component.cards.reduce<any[]>((all, c) => all.concat(c.sets), [])[rowIndex];
      set[field] = value;
      const input = setRows()[rowIndex].querySelector(
        field === 'actualReps' ? 'ion-input.actual-reps' : 'ion-input.actual-weight',
      )!;
      input.dispatchEvent(new CustomEvent('ionChange'));
    }

    it('shows the coach badge, the name and date read-only, and the plan per set', () => {
      loadAssigned();

      expect(el('.coach-badge').textContent!.trim()).toBe('Coach · Coach Kim');
      expect(el('.workout-title').textContent!.trim()).toBe('Day 1');
      expect(
        Array.from(fixture.nativeElement.querySelectorAll('.set-row:not(.set-head) .set-plan')).map((p: any) =>
          p.textContent.trim(),
        ),
      ).toEqual(['5 × 100 kg', '5 × 100 kg', '3 × —', '8 × 80 kg', '6 × 60 kg', '10 × 50 kg']);
      expect(el('.set-notes').textContent!.trim()).toBe('Pause at the bottom');
      expect(fixture.nativeElement.querySelectorAll('.set-notes').length).toBe(1);

      // Actual inputs show the planned value as placeholder
      const first = setRows()[0];
      expect((first.querySelector('ion-input.actual-reps') as any).placeholder).toBe('5');
      expect((first.querySelector('ion-input.actual-weight') as any).placeholder).toBe('100');
      expect((setRows()[2].querySelector('ion-input.actual-weight') as any).placeholder).toBe('kg');

      // One block per card in card order: duplicates stay separate, the superset is one block
      expect(titles()).toEqual(['Squat', 'Squat', 'Bench', 'Row']);
      expect(memberTitles()).toEqual(['Bench', 'Row']);
      expect(fixture.nativeElement.querySelectorAll('.superset-label').length).toBe(1);
      expect(fixture.nativeElement.querySelectorAll('.add-set-row').length).toBe(4);
      expect(el('.complete-btn')).toBeTruthy();
    });

    it('renders no structural controls: no name or date editing, add exercise, delete, superset delete, replace or self tick', () => {
      loadAssigned();

      for (const selector of [
        '.workout-name-input',
        'ion-datetime-button',
        'ion-datetime',
        '.add-exercise-btn',
        'ion-button[aria-label="Delete superset"]',
        'ion-button[aria-label^="Replace"]',
        'ion-button[aria-label^="Remove"]',
        'ion-icon[name="checkmark"]',
      ]) {
        expect(fixture.nativeElement.querySelector(selector))
          .withContext(selector)
          .toBeNull();
      }
    });

    it('falls back to "Coach" when the coach has no name', () => {
      loadAssigned('a2', null);

      expect(el('.coach-badge').textContent!.trim()).toBe('Coach');
    });

    it('renders made, missed and unset sets with distinct icon, color and label', () => {
      loadAssigned();

      // Angular binds name/color as element properties on Ionic components
      const rendered = madeButtons()
        .slice(0, 3)
        .map((b) => [
          (b.querySelector('ion-icon') as HTMLIonIconElement).name,
          (b as HTMLIonButtonElement).color,
          b.getAttribute('aria-label'),
        ]);

      expect(rendered).toEqual([
        ['checkmark-sharp', 'success', 'Made. Tap to mark as missed'],
        ['close-sharp', 'danger', 'Missed. Tap to clear result'],
        ['checkmark-outline', 'medium', 'No result. Tap to mark as made'],
      ]);
    });

    it('entering actual 3 × 105 sends nothing while the set is unlogged; tapping made then sends exactly {actualReps:3, actualWeight:105, made:true}', () => {
      loadAssigned();

      enterActual(2, 'actualReps', 3);
      enterActual(2, 'actualWeight', 105);
      httpTesting.expectNone((req) => req.method === 'PATCH');

      madeButtons()[2].click();

      expect(resultBody('a1', 's3')).toEqual({ actualReps: 3, actualWeight: 105, made: true });
      httpTesting.expectNone((req) => req.url === `${workoutsUrl}/a1`);
    });

    it('cycles unset -> made -> missed -> unset with one PATCH per tap, each sent after the previous response', () => {
      loadAssigned();
      const button = madeButtons()[2];

      button.click();
      button.click();
      button.click();
      expect(component.cards[0].sets[2].made).toBeNull();

      const bodies = [0, 1, 2].map(() => {
        const pending = resultRequests('a1', 's3');
        expect(pending.length).toBe(1);
        const body = JSON.parse(JSON.stringify(pending[0].request.body));
        pending[0].flush({});
        return body;
      });

      expect(bodies).toEqual([
        { made: true, actualReps: null, actualWeight: null },
        { made: false, actualReps: null, actualWeight: null },
        { made: null, actualReps: null, actualWeight: null },
      ]);
    });

    it('set writes send in order: each waits for the previous response, on the same set or another', () => {
      loadAssigned();

      enterActual(0, 'actualReps', 4);
      madeButtons()[0].click(); // made -> missed

      const first = resultRequests('a1', 's1');
      expect(first.length).toBe(1);
      expect(first[0].request.body).toEqual({ made: true, actualReps: 4, actualWeight: null });

      // Another set waits too, so responses apply in the order the server saw the writes
      madeButtons()[3].click();
      httpTesting.expectNone((req) => req.url === setUrl('a1', 's4'));

      first[0].flush({});
      expect(resultBody('a1', 's1')).toEqual({ made: false, actualReps: 4, actualWeight: null });
      expect(resultBody('a1', 's4')).toEqual({ made: true, actualReps: null, actualWeight: null });
    });

    it('a failed result save keeps the value with no connection toast, and sends it again before the next queued save', () => {
      loadAssigned();

      madeButtons()[2].click();
      madeButtons()[2].click();
      resultRequests('a1', 's3')[0].flush('failed', { status: 500, statusText: 'Server Error' });

      expect(toastControllerSpy.create).not.toHaveBeenCalled();
      expect(component.cards[0].sets[2].made).toBeFalse();
      void outbox().replay();
      expect(resultBody('a1', 's3')).toEqual({ made: true, actualReps: null, actualWeight: null });
      expect(resultBody('a1', 's3')).toEqual({ made: false, actualReps: null, actualWeight: null });
    });

    it('editing an actual value of a logged set sends its whole result, rounding decimal reps and sending a cleared input as null', () => {
      loadAssigned();

      enterActual(0, 'actualReps', '8.5');
      expect(resultBody('a1', 's1')).toEqual({ made: true, actualReps: 9, actualWeight: null });

      enterActual(0, 'actualWeight', 102.5);
      expect(resultBody('a1', 's1')).toEqual({ made: true, actualReps: 9, actualWeight: 102.5 });

      // Cleared = as planned
      enterActual(0, 'actualReps', '');
      expect(resultBody('a1', 's1')).toEqual({ made: true, actualReps: null, actualWeight: 102.5 });
    });

    it('Add set posts the entered set to its own card, rounding reps, and keeps the returned id', () => {
      loadAssigned();
      // The second Squat card, so the request must target its own card id
      const squat2 = component.cards[1];
      squat2.newWeight = 90;
      squat2.newReps = '7.4' as any;

      component.addSetToExercise(squat2);

      const req = httpTesting.expectOne(
        (r) => r.method === 'POST' && r.url === `${workoutsUrl}/a1/cards/c2/sets`,
      );
      const added = squat2.sets[1].id;
      expect(added).toMatch(uuid);
      expect(req.request.body).toEqual({ id: added, reps: 7, weight: 90, made: true });
      expect(squat2.sets.length).toBe(2);
      expect(squat2.newWeight).toBeNull();
      req.flush({ ...plannedSet(added, 7, 90, true), order: 2, workoutExerciseId: 'c2' });

      expect(squat2.sets[1].id).toBe(added);
      fixture.detectChanges();
      expect(setRows().length).toBe(7);
      httpTesting.expectNone((r) => r.url === `${workoutsUrl}/a1`);
    });

    it('a result tapped on a set whose add is still pending waits for the POST, then PATCHes the same id', () => {
      loadAssigned();
      const squat2 = component.cards[1];
      squat2.newWeight = 90;
      squat2.newReps = 7;
      component.addSetToExercise(squat2);
      fixture.detectChanges();

      madeButtons()[4].click(); // the new set: made -> missed
      httpTesting.expectNone((r) => r.method === 'PATCH');

      const added = squat2.sets[1].id;
      httpTesting
        .expectOne((r) => r.method === 'POST' && r.url === `${workoutsUrl}/a1/cards/c2/sets`)
        .flush({ ...plannedSet(added, 7, 90, true), order: 2 });

      expect(resultBody('a1', added)).toEqual({ made: false, actualReps: null, actualWeight: null });
    });

    it('a failed Add set keeps the set, shows no connection toast, and posts it again with the same id', () => {
      loadAssigned();
      const squat2 = component.cards[1];
      squat2.newWeight = 90;
      squat2.newReps = 7;
      component.addSetToExercise(squat2);
      const added = squat2.sets[1].id;

      const failed = httpTesting.expectOne(
        (r) => r.method === 'POST' && r.url === `${workoutsUrl}/a1/cards/c2/sets`,
      );
      const body = JSON.parse(JSON.stringify(failed.request.body));
      failed.flush('failed', { status: 500, statusText: 'Server Error' });

      expect(squat2.sets.map((s) => s.id)).toEqual(['s4', added]);
      expect(toastControllerSpy.create).not.toHaveBeenCalled();

      void outbox().replay();
      const retry = httpTesting.expectOne(
        (r) => r.method === 'POST' && r.url === `${workoutsUrl}/a1/cards/c2/sets`,
      );
      expect(retry.request.body).toEqual(body);
      expect(body.id).toBe(added);
      retry.flush({ ...plannedSet(added, 7, 90, true), order: 2 });
    });

    it('Finish sends a PATCH with only status COMPLETED, then goes to the dashboard', () => {
      loadAssigned();

      (el('.complete-btn') as HTMLElement).click();

      expect(patchBody('a1')).toEqual({ status: 'COMPLETED' });
      expect(router.navigate).toHaveBeenCalledWith(['/today']);
      expect(current().status).toBe('COMPLETED');
    });

    it('works in pounds for an lb user: plans in lb, typed 225 sent as 102.06 kg and shown as 225', () => {
      TestBed.inject(WeightUnitService).setUnit('lb');
      loadAssigned();

      expect(
        Array.from(fixture.nativeElement.querySelectorAll('.set-row:not(.set-head) .set-plan')).map((p: any) =>
          p.textContent.trim(),
        ),
      ).toEqual(['5 × 220.5 lb', '5 × 220.5 lb', '3 × —', '8 × 176.4 lb', '6 × 132.3 lb', '10 × 110.2 lb']);
      expect((setRows()[0].querySelector('ion-input.actual-weight') as any).placeholder).toBe('220.5');
      expect((setRows()[2].querySelector('ion-input.actual-weight') as any).placeholder).toBe('lb');

      enterActual(0, 'actualWeight', 225);
      expect(resultBody('a1', 's1')).toEqual({ made: true, actualReps: null, actualWeight: 102.06 });
      fixture.detectChanges();
      expect(current().cards[0].sets[0].actualWeight).toBe(225);
    });

    it('converts a pound value added on an assigned card to kg', () => {
      TestBed.inject(WeightUnitService).setUnit('lb');
      loadAssigned();
      const squat = current().cards[1];
      squat.newWeight = 225;
      squat.newReps = 5;
      component.addSetToExercise(squat);
      const req = httpTesting.expectOne(
        (r) => r.method === 'POST' && r.url === `${workoutsUrl}/a1/cards/c2/sets`,
      );
      expect(req.request.body).toEqual({ id: squat.sets[1].id, reps: 5, weight: 102.06, made: true });
      req.flush({ id: squat.sets[1].id });
    });

    // Past these the server's int4 and numeric(6,2) columns can't store the value
    it('caps typed actual reps and weight at what the server stores', () => {
      loadAssigned();

      enterActual(0, 'actualReps', 56361537411);
      expect(resultBody('a1', 's1')).toEqual({ made: true, actualReps: 2147483647, actualWeight: null });
      enterActual(0, 'actualWeight', 99999);
      expect(resultBody('a1', 's1')).toEqual({ made: true, actualReps: 2147483647, actualWeight: 9999.99 });
      expect(current().cards[0].sets[0].actualWeight).toBe(9999.99);
    });

    it('caps the weight and reps of an added set; in pounds, 22046.2 lb is 9999.99 kg', () => {
      TestBed.inject(WeightUnitService).setUnit('lb');
      loadAssigned();
      const squat = current().cards[1];
      squat.newWeight = 99999;
      squat.newReps = 56361537411;
      component.addSetToExercise(squat);
      const req = httpTesting.expectOne(
        (r) => r.method === 'POST' && r.url === `${workoutsUrl}/a1/cards/c2/sets`,
      );
      expect(req.request.body).toEqual({ id: squat.sets[1].id, reps: 2147483647, weight: 9999.99, made: true });
      req.flush({ id: squat.sets[1].id });
    });
  });

  describe('removing an added set of a locked workout', () => {
    const coach = { assignedById: 'coach1', assignedBy: { id: 'coach1', name: 'Kim' } };
    const program = { source: 'program' as const, program: { enrollmentId: 'en1', name: 'Sample Program' } };

    /** Squat with the planned s1 and s2 and the user's own s3 */
    function loadLocked(extra: Partial<Workout> = coach, change: (squat: WorkoutCard) => void = () => undefined) {
      const squat = card('c1', 'ex1', 'Back Squat', [5, 5, 3]);
      squat.sets.forEach((s, i) => (s.id = `s${i + 1}`));
      // An API without the field, one that says no, and an added set
      squat.sets[1].addedByUser = false;
      squat.sets[2].addedByUser = true;
      change(squat);
      createComponentWithNoId();
      loadResponse({ ...workoutResponse('a50', [squat]), ...extra });
    }

    function removeButtons(): HTMLElement[] {
      return Array.from(fixture.nativeElement.querySelectorAll('ion-item-option[aria-label^="Remove set"]'));
    }

    const labels = () => removeButtons().map((b) => b.getAttribute('aria-label'));
    const ids = () => component.cards[0].sets.map((s) => s.id);
    const removal = (setId: string) =>
      httpTesting.expectOne((r) => r.method === 'DELETE' && r.url === `${workoutsUrl}/a50/sets/${setId}`);

    for (const [label, extra] of [
      ['coach', coach],
      ['program', program],
    ] as const) {
      it(`${label}: only an added set can be swiped away, which sends its DELETE and no cards`, () => {
        loadLocked(extra);
        expect(labels()).toEqual(['Remove set 3']);
        const button = removeButtons()[0];
        expect(button.textContent!.trim()).toBe('Remove');

        button.click();
        fixture.detectChanges();
        expect(ids()).toEqual(['s1', 's2']);
        expect(confirmSpy.confirm).not.toHaveBeenCalled();
        const request = removal('s3');
        expect(request.request.body).toBeNull();
        request.flush({ workoutPb: { hasPb: false, pbSetIds: [] } });
        expect(toastControllerSpy.create).not.toHaveBeenCalled();
      });
    }

    it('a planned set stays, also when removeSet is called on it', async () => {
      loadLocked();
      await component.removeSet(component.cards[0].sets[0]);
      expect(ids()).toEqual(['s1', 's2', 's3']);
      httpTesting.expectNone((r) => r.method === 'DELETE');
    });

    it('an added row shows what a planned one does: target, inputs, result, percent and notes', () => {
      loadLocked(coach, (squat) =>
        squat.sets.forEach((s) => Object.assign(s, { reps: 5, notes: 'Belt on', prescribedPercent: 70, made: null })),
      );
      const rows = Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('.set-row'));
      const shown = (row: HTMLElement) =>
        [row, ...Array.from(row.querySelectorAll<HTMLElement>('*'))].map((e) => [e.tagName, e.className.replace(/ ?active/, '')]);
      expect(rows[2].closest('ion-item.set-item')).not.toBeNull();
      expect(rows[1].closest('ion-item')).toBeNull();
      expect(shown(rows[2])).toEqual(shown(rows[1]));
      expect(rows[2].querySelector('.set-plan')!.textContent).toBe('5 × 100 kg');
      expect(fixture.nativeElement.querySelectorAll('.set-notes').length).toBe(3);
      expect(fixture.nativeElement.querySelectorAll('.set-prescription').length).toBe(3);
    });

    it('a result is logged on an added row as on a planned one', () => {
      loadLocked(coach, (squat) => (squat.sets[2].made = null));
      const ticks = fixture.nativeElement.querySelectorAll('.set-row ion-button.tick');
      ticks[2].click();
      const patch = httpTesting.expectOne(`${workoutsUrl}/a50/sets/s3`);
      expect(patch.request.body).toEqual({ made: true, actualReps: null, actualWeight: null });
      patch.flush({});
    });

    it("removes the card's only set when the user added it, and shows the first row again", () => {
      loadLocked(coach, (squat) => (squat.sets = [squat.sets[2]]));
      expect(labels()).toEqual(['Remove set 1']);
      removeButtons()[0].click();
      fixture.detectChanges();
      removal('s3').flush({});
      expect(component.cards.map((c) => c.sets.length)).toEqual([0]);
      expect(el('.new-set-row')).not.toBeNull();
    });

    it('a set added here can be removed at once; its DELETE waits for its POST', () => {
      loadLocked();
      component.copyLastSet(component.cards[0]);
      fixture.detectChanges();
      expect(labels()).toEqual(['Remove set 3', 'Remove set 4']);
      const added = component.cards[0].sets[3].id;

      removeButtons()[1].click();
      expect(ids()).toEqual(['s1', 's2', 's3']);
      const post = httpTesting.expectOne((r) => r.method === 'POST' && r.url === `${workoutsUrl}/a50/cards/c1/sets`);
      expect(post.request.body.id).toBe(added);
      httpTesting.expectNone((r) => r.method === 'DELETE');
      post.flush({ id: added });
      removal(added).flush({});
    });

    it('its answer moves the trophy to the set that now has the best, unless that set changed since', () => {
      loadLocked(coach, (squat) => (squat.sets[2].pb = true));
      const [first, second, third] = component.cards[0].sets;
      component.toggleMade(first);
      httpTesting.expectOne(`${workoutsUrl}/a50/sets/s1`).flush({});
      void component.removeSet(third);
      const request = removal('s3');
      component.toggleMade(second);
      request.flush({ workoutPb: { hasPb: true, pbSetIds: ['s1', 's2'] } });
      expect([first.pb, second.pb]).toEqual([true, false]);
      httpTesting.expectOne(`${workoutsUrl}/a50/sets/s2`).flush({});
    });

    it("an earlier result of the removed set, from before a restart, doesn't pass for the removal's answer", () => {
      loadLocked(coach, (squat) => (squat.sets[0].made = null));
      const [first, , third] = component.cards[0].sets;
      void outbox().enqueue({ method: 'PATCH', path: '/workouts/a50/sets/s3', body: { made: true }, workoutId: 'a50', label: 'x' });
      component.toggleMade(first);
      // As the tap would predict it with bars
      first.pb = true;
      void component.removeSet(third);
      const stale = { workoutPb: { hasPb: false, pbSetIds: [] } };
      httpTesting.expectOne((r) => r.method === 'PATCH' && r.url === `${workoutsUrl}/a50/sets/s3`).flush(stale);
      expect(first.pb).toBeTrue();
      httpTesting.expectOne(`${workoutsUrl}/a50/sets/s1`).flush({});
      removal('s3').flush(stale);
      expect(first.pb).toBeFalse();
    });

    it('a value left in a row as it is removed is not saved', () => {
      loadLocked();
      const third = component.cards[0].sets[2];
      void component.removeSet(third);
      third.actualReps = 2;
      component.actualChanged(third);
      removal('s3').flush({});
      httpTesting.expectNone((r) => r.method === 'PATCH');
      expect(outbox().pendingCount()).toBe(0);
    });

    it('a self-made workout is still saved as a whole', () => {
      createComponentWithNoId();
      const squat = card('c1', 'ex1', 'Back Squat', [5, 5]);
      squat.sets[1].addedByUser = true;
      loadWorkout('w50', [squat]);
      expect(labels()).toEqual(['Remove set 1', 'Remove set 2']);
      removeButtons()[1].click();
      expect(patchBody('w50').exercises[0].sets.map((s: any) => s.id)).toEqual(['c1-s1']);
    });
  });

  describe('program workout', () => {
    function programSet(id: string, weight: number, percent: number, reference: string): WorkoutSet {
      return {
        id,
        reps: 3,
        weight,
        order: 1,
        made: null,
        actualReps: null,
        actualWeight: null,
        notes: null,
        prescribedPercent: percent,
        referenceExerciseId: reference,
      };
    }

    function loadProgramWorkout() {
      const squat = card('c1', 'squat', 'Back Squat', [5]);
      squat.sets = [programSet('s1', 97.5, 70, 'squat')];
      const pause = card('c2', 'pause', 'Pause Squat', [3]);
      pause.sets = [programSet('s2', 77.5, 55, 'squat')];
      const row = card('c3', 'row', 'Barbell Row', [8]);
      row.sets[0].weight = null;
      const response: Workout = {
        ...workoutResponse('pw1', [squat, pause, row]),
        name: 'Sample: Squat Day',
        status: 'PLANNED',
        source: 'program',
        program: { enrollmentId: 'en1', name: 'Sample Powerlifting Program' },
      };
      createComponentWithNoId();
      loadResponse(response);
    }

    it('shows a "Program · name" badge linking to the active program', () => {
      loadProgramWorkout();
      expect(el('.program-badge').textContent!.trim()).toBe('Program · Sample Powerlifting Program');
      expect(el('.coach-badge')).toBeNull();
    });

    it('renders no structural controls, like an assigned workout', () => {
      loadProgramWorkout();
      expect(current().assigned).toBeTrue();
      for (const selector of [
        '.workout-name-input',
        'ion-datetime-button',
        '.add-exercise-btn',
        'ion-button[aria-label="Delete superset"]',
        'ion-button[aria-label^="Replace"]',
        'ion-button[aria-label^="Remove"]',
        'ion-icon[name="checkmark"]',
      ]) {
        expect(fixture.nativeElement.querySelector(selector)).withContext(selector).toBeNull();
      }
      expect(fixture.nativeElement.querySelectorAll('ion-button.made-col').length).toBe(3);
    });

    it('logs a set with the same PATCH body as an assigned workout', () => {
      loadProgramWorkout();
      component.toggleMade(current().cards[0].sets[0]);
      const req = httpTesting.expectOne(
        (r) => r.method === 'PATCH' && r.url === `${workoutsUrl}/pw1/sets/s1`,
      );
      expect(req.request.body).toEqual({ made: true, actualReps: null, actualWeight: null });
      req.flush({});
    });

    it('shows the prescribed percent and reference lift under the target', () => {
      loadProgramWorkout();
      const prescriptions = Array.from<HTMLElement>(
        fixture.nativeElement.querySelectorAll('.set-prescription'),
      ).map((p) => p.textContent!.trim());
      expect(prescriptions).toEqual(['70% of Back Squat', '55% of Back Squat']);
    });
  });

  describe('personal best trophy', () => {
    const names = { ex1: 'Back Squat' };

    /** Per shown set row, whether it has a trophy */
    function trophies(): boolean[] {
      return Array.from<HTMLElement>(
        fixture.nativeElement.querySelectorAll('.set-row:not(.set-head)'),
      ).map((row) => !!row.querySelector('.pb-trophy'));
    }

    /** Answers the pending PATCH of a manual workout, marking the sets with the given ids as PBs */
    function flushSave(id: string, pbIds: string[]) {
      const req = httpTesting.expectOne(
        (r) => r.method === 'PATCH' && r.url === `${workoutsUrl}/${id}`,
      );
      const saved = savedResponse(id, JSON.parse(JSON.stringify(req.request.body)), names);
      saved.exercises.forEach((c) => c.sets.forEach((s) => (s.pb = pbIds.includes(s.id))));
      saved.hasPb = pbIds.length > 0;
      req.flush(saved);
      fixture.detectChanges();
    }

    it('shows a labelled trophy on loaded sets marked pb', () => {
      const squat = card('c1', 'ex1', 'Back Squat', [1, 1]);
      squat.sets[1].pb = true;
      createComponentWithNoId();
      loadWorkout('w90', [squat]);

      expect(trophies()).toEqual([false, true]);
      expect(el('.set-row .pb-trophy').getAttribute('aria-label')).toBe('Personal best');
    });

    it('a self save response marking a set pb shows its trophy at once; a later pb false hides it', () => {
      createComponentWithNoId();
      loadWorkout('w91', [card('c1', 'ex1', 'Back Squat', [5])]);
      const [squat] = component.cards;

      squat.newWeight = 120;
      squat.newReps = 1;
      component.addSetToExercise(squat);
      flushSave('w91', [squat.sets[1].id]);
      expect(trophies()).toEqual([false, true]);

      component.toggleSetCompletion(squat.sets[1]);
      flushSave('w91', []);
      expect(trophies()).toEqual([false, false]);
    });

    it("a draft's first save shows the trophies its response marks", () => {
      createComponentWithNoId();
      component.addExercises([{ id: 'ex1', name: 'Back Squat' }]);
      const [squat] = component.cards;
      squat.newWeight = 120;
      squat.newReps = 1;
      component.addSetToExercise(squat);

      const w92 = answerCreate();
      flushSave(w92, [squat.sets[0].id]);

      expect(trophies()).toEqual([true]);
    });

    describe('assigned and program sets', () => {
      function assignedSet(id: string, overrides: Partial<WorkoutSet> = {}): WorkoutSet {
        return {
          id,
          reps: 1,
          weight: 120,
          order: 1,
          made: null,
          actualReps: null,
          actualWeight: null,
          notes: null,
          ...overrides,
        };
      }

      function loadLocked(id: string, extra: Partial<Workout>) {
        const squat = card('c1', 'ex1', 'Back Squat', [1]);
        squat.sets = [assignedSet('s1'), { ...assignedSet('s2'), order: 2 }];
        createComponentWithNoId();
        loadResponse({ ...workoutResponse(id, [squat]), status: 'PLANNED', ...extra });
      }

      function resultRequest(workoutId: string, setId: string) {
        return httpTesting.expectOne(
          (r) => r.method === 'PATCH' && r.url === `${workoutsUrl}/${workoutId}/sets/${setId}`,
        );
      }

      const coach = { assignedById: 'coach1', assignedBy: { id: 'coach1', name: 'Kim' } };
      const program = {
        source: 'program' as const,
        program: { enrollmentId: 'en1', name: 'Sample Powerlifting Program' },
      };

      for (const [label, extra] of [
        ['assigned', coach],
        ['program', program],
      ] as const) {
        it(`${label}: a set result response with pb true shows the trophy; pb false hides it`, () => {
          loadLocked('a9', extra);
          const set = component.cards[0].sets[0];

          component.toggleMade(set);
          resultRequest('a9', 's1').flush(assignedSet('s1', { made: true, pb: true }));
          fixture.detectChanges();
          expect(trophies()).toEqual([true, false]);

          component.toggleMade(set);
          resultRequest('a9', 's1').flush(assignedSet('s1', { made: false, pb: false }));
          fixture.detectChanges();
          expect(trophies()).toEqual([false, false]);
        });
      }

      it("a set result's workoutPb moves the trophy to the set it names and clears the set itself", () => {
        loadLocked('a9', coach);
        const [first, second] = component.cards[0].sets;

        component.toggleMade(second);
        resultRequest('a9', 's2').flush({
          ...assignedSet('s2', { made: true }),
          order: 2,
          pb: true,
          workoutPb: { hasPb: true, pbSetIds: ['s2'] },
        });
        fixture.detectChanges();
        expect(trophies()).toEqual([false, true]);

        // Missing the heavier set makes the earlier one the PB
        component.toggleMade(second);
        resultRequest('a9', 's2').flush({
          ...assignedSet('s2', { made: false }),
          order: 2,
          pb: false,
          workoutPb: { hasPb: true, pbSetIds: ['s1'] },
        });
        fixture.detectChanges();
        expect(first.pb).toBeTrue();
        expect(trophies()).toEqual([true, false]);
      });

      it('an added set shows the trophy its response marks', () => {
        loadLocked('a9', coach);
        const [squat] = component.cards;
        squat.newWeight = 125;
        squat.newReps = 1;
        component.addSetToExercise(squat);
        httpTesting
          .expectOne((r) => r.method === 'POST' && r.url === `${workoutsUrl}/a9/cards/c1/sets`)
          .flush({ ...assignedSet(squat.sets[2].id, { made: true, weight: 125, pb: true }), order: 3 });
        fixture.detectChanges();

        expect(trophies()).toEqual([false, false, true]);
      });

      it('writes to two sets apply in order, so the trophies match the later write', () => {
        loadLocked('a9', coach);
        const [first, second] = component.cards[0].sets;

        component.toggleMade(first);
        component.toggleMade(second);
        // The second write is held until the first answers
        httpTesting.expectNone((r) => r.url === `${workoutsUrl}/a9/sets/s2`);

        resultRequest('a9', 's1').flush({
          ...assignedSet('s1', { made: true }),
          pb: true,
          workoutPb: { hasPb: true, pbSetIds: ['s1'] },
        });
        resultRequest('a9', 's2').flush({
          ...assignedSet('s2', { made: true }),
          order: 2,
          pb: true,
          workoutPb: { hasPb: true, pbSetIds: ['s2'] },
        });
        fixture.detectChanges();

        expect(trophies()).toEqual([false, true]);
      });

      it("an added set's workoutPb updates the other sets too", () => {
        const squat = card('c1', 'ex1', 'Back Squat', [1]);
        squat.sets = [{ ...assignedSet('s1', { made: true }), pb: true }, { ...assignedSet('s2'), order: 2 }];
        createComponentWithNoId();
        loadResponse({ ...workoutResponse('a9', [squat]), status: 'PLANNED', ...coach });
        expect(trophies()).toEqual([true, false]);

        const [loggerCard] = component.cards;
        loggerCard.newWeight = 125;
        loggerCard.newReps = 1;
        component.addSetToExercise(loggerCard);
        httpTesting
          .expectOne((r) => r.method === 'POST' && r.url === `${workoutsUrl}/a9/cards/c1/sets`)
          .flush({
            ...assignedSet(loggerCard.sets[2].id, { made: true, weight: 125 }),
            order: 3,
            pb: true,
            workoutPb: { hasPb: true, pbSetIds: ['s2', loggerCard.sets[2].id] },
          });
        fixture.detectChanges();

        expect(trophies()).toEqual([false, true, true]);
      });
    });
  });

  describe('instant trophy', () => {
    /** Per shown set row, whether it has a trophy */
    function trophies(): boolean[] {
      fixture.detectChanges();
      return Array.from<HTMLElement>(
        fixture.nativeElement.querySelectorAll('.set-row:not(.set-head)'),
      ).map((row) => !!row.querySelector('.pb-trophy'));
    }

    function pendingPatch(id: string) {
      return httpTesting.expectOne((r) => r.method === 'PATCH' && r.url === `${workoutsUrl}/${id}`);
    }

    function resultRequest(workoutId: string, setId: string) {
      return httpTesting.expectOne(
        (r) => r.method === 'PATCH' && r.url === `${workoutsUrl}/${workoutId}/sets/${setId}`,
      );
    }

    /** A max-trackable Back Squat card with a 1RM bar of 100 kg; null = no bars sent */
    function squatCard(
      sets: Partial<WorkoutSet>[],
      pbBars: WorkoutCard['pbBars'] | null = { 1: 100, 2: null, 3: null },
    ) {
      const c = card('c1', 'ex1', 'Back Squat', sets.map(() => 1));
      c.exercise!.isMaxTrackable = true;
      c.pbBars = pbBars ?? undefined;
      c.sets = c.sets.map((s, i) => ({ ...s, ...sets[i] }));
      return c;
    }

    function loadManual(c: WorkoutCard) {
      createComponentWithNoId();
      loadResponse(workoutResponse('w70', [c]));
    }

    function loadLocked(c: WorkoutCard, extra: Partial<Workout>) {
      createComponentWithNoId();
      loadResponse({ ...workoutResponse('a70', [c]), status: 'PLANNED', ...extra });
    }

    const coach = { assignedById: 'coach1', assignedBy: { id: 'coach1', name: 'Kim' } };
    const program = {
      source: 'program' as const,
      program: { enrollmentId: 'en1', name: 'Sample Powerlifting Program' },
    };

    it('manual made toggle: a set heavier than the bar shows its trophy before the save answers', () => {
      loadManual(squatCard([{ weight: 105, made: null }]));
      component.toggleSetCompletion(component.cards[0].sets[0]);
      const patch = pendingPatch('w70');
      expect(trophies()).toEqual([true]);

      const saved = workoutResponse('w70', [squatCard([{ weight: 105, made: true, pb: true }])]);
      patch.flush(saved);
      expect(trophies()).toEqual([true]);
    });

    it('manual add set: a new heavier single shows its trophy before the save answers', () => {
      loadManual(squatCard([{ weight: 60 }]));
      const [squat] = component.cards;
      squat.newWeight = 110;
      squat.newReps = 1;
      component.addSetToExercise(squat);
      const patch = pendingPatch('w70');
      expect(trophies()).toEqual([false, true]);
      patch.flush({});
    });

    it('a set equal to the bar shows no trophy', () => {
      loadManual(squatCard([{ weight: 100, made: null }]));
      component.toggleSetCompletion(component.cards[0].sets[0]);
      const patch = pendingPatch('w70');
      expect(trophies()).toEqual([false]);
      patch.flush({});
    });

    it('a wrong guess is corrected by the response', () => {
      loadManual(squatCard([{ weight: 105, made: null }]));
      component.toggleSetCompletion(component.cards[0].sets[0]);
      const patch = pendingPatch('w70');
      expect(trophies()).toEqual([true]);

      patch.flush(workoutResponse('w70', [squatCard([{ weight: 105, made: true, pb: false }])]));
      expect(trophies()).toEqual([false]);
    });

    it('a card without bars shows nothing until the response marks the set', () => {
      loadManual(squatCard([{ weight: 105, made: null }], null));
      component.toggleSetCompletion(component.cards[0].sets[0]);
      const patch = pendingPatch('w70');
      expect(trophies()).toEqual([false]);

      patch.flush(workoutResponse('w70', [squatCard([{ weight: 105, made: true, pb: true }])]));
      expect(trophies()).toEqual([true]);
    });

    it('takes max-trackable from the exercise list when the card has no exercise data', () => {
      const c = squatCard([{ weight: 105, made: null }]);
      delete c.exercise!.isMaxTrackable;
      fixture = TestBed.createComponent(WorkoutLoggerPage);
      component = fixture.componentInstance;
      fixture.detectChanges();
      httpTesting
        .expectOne(`${workoutsUrl}/exercises`)
        .flush([{ id: 'ex1', name: 'Back Squat', isMaxTrackable: true }]);
      loadResponse(workoutResponse('w70', [c]));

      component.toggleSetCompletion(component.cards[0].sets[0]);
      const patch = pendingPatch('w70');
      expect(trophies()).toEqual([true]);
      patch.flush({});
    });

    it('bars from a save response let the next tap predict', () => {
      loadManual(squatCard([{ weight: 105, made: null }, { weight: 110, made: null }], null));
      const [first, second] = component.cards[0].sets;
      component.toggleSetCompletion(first);
      pendingPatch('w70').flush(
        workoutResponse('w70', [
          squatCard([{ weight: 105, made: true }, { weight: 110, made: null }], { 1: 100, 2: null, 3: null }),
        ]),
      );
      expect(component.cards[0].pbBars).toEqual({ 1: 100, 2: null, 3: null });

      component.toggleSetCompletion(second);
      const patch = pendingPatch('w70');
      expect(trophies()).toEqual([false, true]);
      patch.flush({});
    });

    it('does not trophy a set lighter than another trophied set of the same reps', () => {
      loadManual(squatCard([{ weight: 110, made: true, pb: true }, { weight: 105, made: null }]));
      component.toggleSetCompletion(component.cards[0].sets[1]);
      const patch = pendingPatch('w70');
      expect(trophies()).toEqual([true, false]);
      patch.flush({});
    });

    for (const [label, extra] of [
      ['assigned', coach],
      ['program', program],
    ] as const) {
      it(`${label} made toggle shows the trophy before the result answers; missing it clears it at once`, () => {
        loadLocked(squatCard([{ weight: 105, made: null }]), extra);
        const [set] = component.cards[0].sets;

        component.toggleMade(set); // unset -> made
        const made = resultRequest('a70', 'c1-s1');
        expect(trophies()).toEqual([true]);
        made.flush({ ...set, id: 'c1-s1', order: 1, made: true, pb: true, workoutPb: { hasPb: true, pbSetIds: ['c1-s1'] } });
        expect(trophies()).toEqual([true]);

        component.toggleMade(set); // made -> missed
        const missed = resultRequest('a70', 'c1-s1');
        expect(trophies()).toEqual([false]);
        missed.flush({ ...set, id: 'c1-s1', order: 1, made: false, pb: false, workoutPb: { hasPb: false, pbSetIds: [] } });
        expect(trophies()).toEqual([false]);
      });
    }

    it('assigned add set predicts the trophy before the POST answers', () => {
      loadLocked(squatCard([{ weight: 60, made: true }]), coach);
      const [squat] = component.cards;
      squat.newWeight = 120;
      squat.newReps = 1;
      component.addSetToExercise(squat);
      const post = httpTesting.expectOne(
        (r) => r.method === 'POST' && r.url === `${workoutsUrl}/a70/cards/c1/sets`,
      );
      expect(trophies()).toEqual([false, true]);
      post.flush({ id: 's9', reps: 1, weight: 120, order: 2, made: true, actualReps: null, actualWeight: null, notes: null, pb: true });
    });

    it('converts an lb actual weight to kg before comparing with the bar', () => {
      TestBed.inject(WeightUnitService).setUnit('lb');
      loadLocked(squatCard([{ weight: 90, made: true }, { weight: 90, made: true }]), coach);
      const [heavier, lighter] = component.cards[0].sets;

      heavier.actualWeight = 225; // 102.06 kg
      component.actualChanged(heavier);
      lighter.actualWeight = 220; // 99.79 kg
      component.actualChanged(lighter);
      expect(trophies()).toEqual([true, false]);

      resultRequest('a70', 'c1-s1').flush({});
      resultRequest('a70', 'c1-s2').flush({});
    });

    it('refetches the workout after the history modal closes and copies only the bars', async () => {
      let dismiss!: () => void;
      const modal = jasmine.createSpyObj<HTMLIonModalElement>('HTMLIonModalElement', ['present', 'onDidDismiss']);
      modal.present.and.resolveTo();
      modal.onDidDismiss.and.returnValue(new Promise((resolve) => (dismiss = () => resolve({} as any))));
      modalCtrlSpy.create.and.resolveTo(modal);
      loadManual(squatCard([{ weight: 95, made: null }]));

      const opened = component.openHistory(component.cards[0]);
      await fixture.whenStable();
      httpTesting.expectNone((r) => r.method === 'GET' && r.url === `${workoutsUrl}/w70`);

      dismiss();
      await opened;
      const refetched = workoutResponse('w70', [
        squatCard([{ weight: 999, made: true }], { 1: 90, 2: null, 3: null }),
      ]);
      refetched.name = 'Changed elsewhere';
      httpTesting.expectOne((r) => r.method === 'GET' && r.url === `${workoutsUrl}/w70`).flush(refetched);

      expect(component.cards[0].pbBars).toEqual({ 1: 90, 2: null, 3: null });
      expect(current().name).toBe('Saved Workout');
      expect(component.cards[0].sets[0].weight).toBe(95);
      expect(component.cards[0].sets[0].made).toBeNull();

      // 95 kg now beats the lowered bar (the refetched set wasn't a PB, so pb stays false)
      component.toggleSetCompletion(component.cards[0].sets[0]);
      const patch = pendingPatch('w70');
      expect(trophies()).toEqual([true]);
      patch.flush({});
    });

    it('after the history modal closes, a set whose entry was removed loses its trophy', async () => {
      let dismiss!: () => void;
      const modal = jasmine.createSpyObj<HTMLIonModalElement>('HTMLIonModalElement', ['present', 'onDidDismiss']);
      modal.present.and.resolveTo();
      modal.onDidDismiss.and.returnValue(new Promise((resolve) => (dismiss = () => resolve({} as any))));
      modalCtrlSpy.create.and.resolveTo(modal);
      loadManual(squatCard([{ weight: 105, made: true, pb: true }, { weight: 60, made: true }]));
      expect(trophies()).toEqual([true, false]);

      const opened = component.openHistory(component.cards[0]);
      await fixture.whenStable();
      dismiss();
      await opened;
      const refetched = workoutResponse('w70', [
        squatCard([{ weight: 999, made: false, pb: false }, { weight: 60, made: true }], { 1: 90, 2: null, 3: null }),
      ]);
      refetched.name = 'Changed elsewhere';
      httpTesting.expectOne((r) => r.method === 'GET' && r.url === `${workoutsUrl}/w70`).flush(refetched);

      expect(trophies()).toEqual([false, false]);
      expect(current().name).toBe('Saved Workout');
      expect(component.cards[0].sets[0].weight).toBe(105);
      expect(component.cards[0].sets[0].made).toBeTrue();
    });

    describe('stale responses', () => {
      /** The pending PATCH's body, answered with each set's pb by id (as sent: ids kept, new ones given) */
      function answerPatch(req: ReturnType<typeof pendingPatch>, pbIds: string[]) {
        const body = JSON.parse(JSON.stringify(req.request.body));
        const saved = savedResponse('w70', body, { ex1: 'Back Squat' });
        saved.exercises.forEach((c) => c.sets.forEach((s) => (s.pb = pbIds.includes(s.id))));
        req.flush(saved);
      }

      it('self workout: a save answered before a newer tap does not clear that tap\'s trophy', () => {
        loadManual(squatCard([{ weight: 105, made: null }, { weight: 110, made: null }]));
        const [c, b] = component.cards[0].sets;

        component.toggleSetCompletion(c);
        const first = pendingPatch('w70');
        component.toggleSetCompletion(b);
        httpTesting.expectNone((r) => r.method === 'PATCH');
        expect(trophies()).toEqual([true, true]);

        // Built when B was still unmade: B is not a PB in it
        answerPatch(first, ['c1-s1']);
        expect(trophies()).toEqual([true, true]);

        answerPatch(pendingPatch('w70'), ['c1-s1', 'c1-s2']);
        expect(trophies()).toEqual([true, true]);
      });

      it("self workout: a touched set's own later response still corrects a wrong guess", () => {
        loadManual(squatCard([{ weight: 105, made: null }, { weight: 110, made: null }]));
        const [c, b] = component.cards[0].sets;

        component.toggleSetCompletion(c);
        const first = pendingPatch('w70');
        component.toggleSetCompletion(b);
        answerPatch(first, ['c1-s1']);
        expect(trophies()).toEqual([true, true]);

        answerPatch(pendingPatch('w70'), ['c1-s1']);
        expect(trophies()).toEqual([true, false]);
      });

      it('assigned workout: an earlier set result does not clear a newer tap\'s trophy', () => {
        loadLocked(squatCard([{ weight: 105, made: null }, { weight: 110, made: null }]), coach);
        const [c, b] = component.cards[0].sets;

        component.toggleMade(c);
        component.toggleMade(b);
        expect(trophies()).toEqual([true, true]);

        resultRequest('a70', 'c1-s1').flush({
          ...c, id: 'c1-s1', order: 1, pb: true, workoutPb: { hasPb: true, pbSetIds: ['c1-s1'] },
        });
        expect(trophies()).toEqual([true, true]);

        resultRequest('a70', 'c1-s2').flush({
          ...b, id: 'c1-s2', order: 2, pb: false, workoutPb: { hasPb: true, pbSetIds: ['c1-s1'] },
        });
        // B's own answer settles it
        expect(trophies()).toEqual([true, false]);
      });

      it('the refetch after the history modal keeps a trophy predicted for a save still pending', async () => {
        const modal = jasmine.createSpyObj<HTMLIonModalElement>('HTMLIonModalElement', ['present', 'onDidDismiss']);
        modal.present.and.resolveTo();
        modal.onDidDismiss.and.resolveTo({} as any);
        modalCtrlSpy.create.and.resolveTo(modal);
        loadManual(squatCard([{ weight: 105, made: null }]));

        component.toggleSetCompletion(component.cards[0].sets[0]);
        const save = pendingPatch('w70');
        expect(trophies()).toEqual([true]);

        await component.openHistory(component.cards[0]);
        // Served before the save: the set is unmade and not a PB
        httpTesting
          .expectOne((r) => r.method === 'GET' && r.url === `${workoutsUrl}/w70`)
          .flush(workoutResponse('w70', [squatCard([{ weight: 105, made: null, pb: false }])]));
        expect(trophies()).toEqual([true]);

        answerPatch(save, ['c1-s1']);
        expect(trophies()).toEqual([true]);
      });
    });
  });

  describe('exercise history', () => {
    it('opens the history modal of the exercise from its name', async () => {
      const squat = card('c1', 'squat', 'Back Squat', [3, 2]);
      const modal = jasmine.createSpyObj<HTMLIonModalElement>('HTMLIonModalElement', [
        'present',
        'onDidDismiss',
      ]);
      modal.present.and.resolveTo();
      // Still open
      modal.onDidDismiss.and.returnValue(new Promise(() => {}));
      modalCtrlSpy.create.and.resolveTo(modal);
      createComponentWithNoId();
      loadResponse(workoutResponse('w1', [squat]));

      (el('.exercise-name-btn') as HTMLButtonElement).click();
      await fixture.whenStable();

      expect(modalCtrlSpy.create).toHaveBeenCalledWith(
        jasmine.objectContaining({
          component: ExerciseHistoryModalComponent,
          componentProps: {
            exerciseId: 'squat',
            exerciseName: 'Back Squat',
          },
        }),
      );
      expect(modal.present).toHaveBeenCalled();
    });
  });

  describe('leaving to the dashboard', () => {
    afterEach(() => {
      localStorage.removeItem('token');
      localStorage.removeItem('access_token');
      localStorage.removeItem('refresh_token');
    });

    const cases = [
      { role: 'COACH', url: '/coach/clients' },
      { role: 'CLIENT', url: '/today' },
    ] as const;

    for (const { role, url } of cases) {
      describe(`as a ${role}`, () => {
        beforeEach(() => {
          TestBed.inject(AuthService).setSession(fakeToken(role));
        });

        it(`the back button falls back to ${url}`, () => {
          createComponentWithNoId();
          expect((el('ion-back-button') as any).defaultHref).toBe(url);
        });

        it(`completing an empty draft goes to ${url}`, () => {
          createComponentWithNoId();
          component.completeWorkout();
          expect(router.navigate).toHaveBeenCalledWith([url]);
        });

        it(`completing a draft goes to ${url} once it is created`, () => {
          createComponentWithNoId();
          component.addExercises([{ id: 'ex1', name: 'Bench Press' }]);
          const c = component.cards[0];
          c.newWeight = 100;
          c.newReps = 5;
          component.addSetToExercise(c);
          component.completeWorkout();

          const w2 = answerCreate();
          expect(patchBody(w2).status).toBe('IN_PROGRESS');
          expect(router.navigate).not.toHaveBeenCalledWith([url]);
          expect(patchBody(w2).status).toBe('COMPLETED');

          expect(router.navigate).toHaveBeenCalledWith([url]);
        });

        it(`completing a saved workout goes to ${url}`, () => {
          createComponentWithNoId();
          loadWorkout('w9', [card('c1', 'ex1', 'Bench Press', [5])]);
          component.completeWorkout();

          expect(patchBody('w9').status).toBe('COMPLETED');
          expect(router.navigate).toHaveBeenCalledWith([url]);
        });
      });
    }
  });

  describe('resume bar', () => {
    let completed: jasmine.Spy;

    beforeEach(() => {
      completed = spyOn(TestBed.inject(ActiveWorkoutService), 'completed');
    });

    it('minimises with a chevron-down back button', () => {
      createComponentWithNoId();
      const back = el('ion-back-button') as HTMLIonBackButtonElement;
      expect(back.icon).toBe('chevron-down');
      expect(back.getAttribute('aria-label')).toBe('Minimise workout');
    });

    it('hides a saved workout once its completion is saved', () => {
      createComponentWithNoId();
      loadWorkout('w9', [card('c1', 'ex1', 'Bench Press', [5])]);

      component.completeWorkout();
      const patchReq = httpTesting.expectOne(
        (req) => req.method === 'PATCH' && req.url === `${workoutsUrl}/w9`,
      );
      expect(completed).not.toHaveBeenCalled();
      patchReq.flush({});

      expect(completed).toHaveBeenCalledOnceWith('w9');
    });

    it('hides a new workout once it is created and completed', () => {
      createComponentWithNoId();
      component.exercisesList = [{ id: 'ex1', name: 'Bench Press' }];
      component.addExercises([{ id: 'ex1', name: 'Bench Press' }]);
      const c = component.cards[0];
      c.newWeight = 100;
      c.newReps = 5;
      component.addSetToExercise(c);
      component.completeWorkout();
      const w10 = answerCreate();
      patchBody(w10);
      expect(completed).not.toHaveBeenCalled();
      patchBody(w10);

      expect(completed).toHaveBeenCalledOnceWith(w10);
    });

    it('keeps the workout when the API turns the completion away', () => {
      createComponentWithNoId();
      loadWorkout('w11', [card('c1', 'ex1', 'Bench Press', [5])]);

      component.completeWorkout();
      httpTesting
        .expectOne((req) => req.method === 'PATCH' && req.url === `${workoutsUrl}/w11`)
        .flush('gone', { status: 404, statusText: 'Not Found' });
      fixture.detectChanges();

      expect(completed).not.toHaveBeenCalled();
    });
  });

  describe('logger layout', () => {
    function setOf(id: string, reps: number, weight: number | null, made: boolean | null): WorkoutSet {
      return { id, reps, weight, order: 0, made, actualReps: null, actualWeight: null, notes: null };
    }

    function apiCard(id: string, exerciseId: string, name: string, sets: WorkoutSet[], supersetGroup: string | null = null): WorkoutCard {
      return {
        id,
        exerciseId,
        exercise: { id: exerciseId, name },
        order: 0,
        supersetGroup,
        sets: sets.map((s, j) => ({ ...s, workoutExerciseId: id, order: j + 1 })),
      };
    }

    const coach = { assignedById: 'coach1', assignedBy: { id: 'coach1', name: 'Kim' } };

    /** Exercise names of the expanded and collapsed cards, in order */
    function cardStates(): [string, boolean][] {
      return Array.from<HTMLElement>(
        fixture.nativeElement.querySelectorAll('.exercise-card'),
      ).map((c) => [
        c.querySelector('.exercise-title')!.textContent!.trim(),
        !!c.querySelector('.set-row'),
      ]);
    }

    function progressText(): string {
      return el('.set-progress .progress-count').textContent!.trim();
    }

    describe('header and progress', () => {
      it('counts made and missed sets over all sets, and the bar shows the same', () => {
        createComponentWithNoId();
        loadResponse({
          ...workoutResponse('w101', [
            apiCard('c1', 'ex1', 'Squat', [setOf('s1', 5, 100, true), setOf('s2', 5, 100, false)]),
            apiCard('c2', 'ex2', 'Row', [setOf('s3', 8, 60, null), setOf('s4', 8, 60, null)]),
          ]),
        });

        expect(progressText()).toBe('2 of 4 sets');
        const bar = el('.set-progress [role="progressbar"]');
        expect(bar.getAttribute('aria-valuenow')).toBe('2');
        expect(bar.getAttribute('aria-valuemax')).toBe('4');

        component.toggleSetCompletion(component.cards[1].sets[0]);
        fixture.detectChanges();
        expect(progressText()).toBe('3 of 4 sets');
        patchBody('w101');
      });

      it('shows the name in the header and Finish with the same enablement as Complete', () => {
        createComponentWithNoId();
        fixture.detectChanges();
        const finish = () => el('ion-button.finish-btn') as HTMLIonButtonElement;
        expect(el('.logger-title input, .logger-title ion-input')).toBeTruthy();
        expect(finish().textContent!.trim()).toBe('Finish');
        expect(finish().disabled).toBeTrue();

        component.addExercises([{ id: 'ex1', name: 'Bench Press' }]);
        const c = component.cards[0];
        c.newWeight = 100;
        c.newReps = 5;
        component.addSetToExercise(c);
        fixture.detectChanges();
        expect(finish().disabled).toBeFalse();
        httpTesting.expectOne((req) => req.method === 'POST' && req.url === workoutsUrl);
      });

      it('shows a Done pill instead of Finish once completed', () => {
        createComponentWithNoId();
        loadResponse({
          ...workoutResponse('w102', [apiCard('c1', 'ex1', 'Squat', [setOf('s1', 5, 100, true)])]),
          status: 'COMPLETED',
        });

        expect(el('ion-button.finish-btn')).toBeNull();
        expect(el('.logger-header app-status-pill').textContent!.trim()).toBe('Done');
      });

      it('a program workout shows "Week w · Day d" from its active enrollment', () => {
        createComponentWithNoId();
        const workout: Workout = {
          ...workoutResponse('pw5', [apiCard('c1', 'ex1', 'Squat', [setOf('s1', 3, 100, null)])]),
          date: '2026-01-14T00:00:00.000Z',
          status: 'PLANNED',
          source: 'program',
          program: { enrollmentId: 'en1', name: 'Sample' },
        };
        queryParamsSubject.next({ id: 'pw5' });
        httpTesting.expectOne(`${workoutsUrl}/pw5`).flush(workout);
        httpTesting.expectOne(enrollmentUrl).flush({
          active: {
            id: 'en1',
            status: 'ACTIVE',
            startDate: '2026-01-05',
            workouts: [
              { ...workout, id: 'pw4', date: '2026-01-07T00:00:00.000Z' },
              { ...workout, id: 'pw6', date: '2026-01-16T00:00:00.000Z' },
              workout,
            ],
          },
        });
        fixture.detectChanges();

        expect(el('.set-progress .program-position').textContent!.trim()).toBe('Week 2 · Day 1');
      });

      it('a program workout without an active enrollment, or a manual one, shows no week', () => {
        createComponentWithNoId();
        loadResponse({
          ...workoutResponse('pw7', [apiCard('c1', 'ex1', 'Squat', [setOf('s1', 3, 100, null)])]),
          status: 'PLANNED',
          source: 'program',
          program: { enrollmentId: 'en9', name: 'Old' },
        });
        expect(el('.program-position')).toBeNull();

        loadWorkout('w103', [apiCard('c1', 'ex1', 'Squat', [setOf('s1', 3, 100, null)])]);
        httpTesting.expectNone(enrollmentUrl);
        expect(el('.program-position')).toBeNull();
      });
    });

    describe('collapsed cards', () => {
      it('expands the card holding the first unlogged set and collapses the others', () => {
        createComponentWithNoId();
        loadResponse(
          workoutResponse('w110', [
            apiCard('c1', 'ex1', 'Squat', [setOf('s1', 5, 100, true)]),
            apiCard('c2', 'ex2', 'Bench', [setOf('s2', 5, 60, true), setOf('s3', 5, 60, null)]),
            apiCard('c3', 'ex3', 'Row', [setOf('s4', 8, 50, null)]),
          ]),
          false,
        );

        expect(cardStates()).toEqual([
          ['Squat', false],
          ['Bench', true],
          ['Row', false],
        ]);
        const collapsed = Array.from<HTMLElement>(
          fixture.nativeElement.querySelectorAll('.card-toggle[aria-expanded="false"]'),
        );
        expect(collapsed.length).toBe(2);
        // Plan line and logged/total
        expect(collapsed[0].textContent).toContain('1 × 5 @ 100 kg');
        expect(collapsed[0].textContent).toContain('1/1');
        expect(collapsed[1].textContent).toContain('0/1');
      });

      it('expands a collapsed card on tap and collapses it again', () => {
        createComponentWithNoId();
        loadResponse(
          workoutResponse('w111', [
            apiCard('c1', 'ex1', 'Squat', [setOf('s1', 5, 100, null)]),
            apiCard('c2', 'ex2', 'Row', [setOf('s2', 8, 50, null)]),
          ]),
          false,
        );

        (el('.card-toggle[aria-expanded="false"]') as HTMLElement).click();
        fixture.detectChanges();
        expect(cardStates()).toEqual([
          ['Squat', true],
          ['Row', true],
        ]);

        buttonsLabelled('Collapse Row')[0].click();
        fixture.detectChanges();
        expect(cardStates()).toEqual([
          ['Squat', true],
          ['Row', false],
        ]);
      });

      it('moves to the next card once the open card is fully logged', () => {
        createComponentWithNoId();
        loadResponse(
          workoutResponse('w112', [
            apiCard('c1', 'ex1', 'Squat', [setOf('s1', 5, 100, null)]),
            apiCard('c2', 'ex2', 'Row', [setOf('s2', 8, 50, null)]),
          ]),
          false,
        );

        component.toggleSetCompletion(component.cards[0].sets[0]);
        fixture.detectChanges();
        expect(cardStates()).toEqual([
          ['Squat', false],
          ['Row', true],
        ]);
        patchBody('w112');
      });

      it('with every set logged, every card is expanded', () => {
        createComponentWithNoId();
        loadResponse(
          workoutResponse('w113', [
            apiCard('c1', 'ex1', 'Squat', [setOf('s1', 5, 100, true)]),
            apiCard('c2', 'ex2', 'Row', [setOf('s2', 8, 50, false)]),
          ]),
          false,
        );
        expect(cardStates()).toEqual([
          ['Squat', true],
          ['Row', true],
        ]);
      });

      it('a superset expands and collapses as one block', () => {
        const sg = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
        createComponentWithNoId();
        loadResponse(
          workoutResponse('w114', [
            apiCard('c1', 'ex1', 'Squat', [setOf('s1', 5, 100, null)]),
            apiCard('c2', 'ex2', 'Bench', [setOf('s2', 5, 60, null)], sg),
            apiCard('c3', 'ex3', 'Row', [setOf('s3', 8, 50, null)], sg),
          ]),
          false,
        );
        expect(cardStates()).toEqual([
          ['Squat', true],
          ['Bench', false],
          ['Row', false],
        ]);
        expect(memberTitles()).toEqual(['Bench', 'Row']);

        (el('.superset-card .card-toggle') as HTMLElement).click();
        fixture.detectChanges();
        expect(cardStates()).toEqual([
          ['Squat', true],
          ['Bench', true],
          ['Row', true],
        ]);
      });
    });

    describe('⋯ menu', () => {
      it('Remove calls the same method as the old remove button', async () => {
        createComponentWithNoId();
        loadWorkout('w120', [card('c1', 'ex1', 'Bench Press', [5]), card('c2', 'ex2', 'Row', [8])]);
        const remove = spyOn(component, 'removeExercise').and.callThrough();

        await chooseInMenu('Row', 'remove');

        expect(remove).toHaveBeenCalledTimes(1);
        expect(remove.calls.mostRecent().args[0].exerciseName).toBe('Row');
        expect(cardSummary(patchBody('w120'))).toEqual([['ex1', 1, null, [5]]]);
      });

      it('History opens the rep max history, and cancelling does nothing', async () => {
        createComponentWithNoId();
        loadWorkout('w121', [card('c1', 'ex1', 'Bench Press', [5])]);
        const history = spyOn(component, 'openHistory').and.resolveTo();

        await chooseInMenu('Bench Press', 'history');
        expect(history).toHaveBeenCalledOnceWith(component.cards[0]);

        await chooseInMenu('Bench Press', null as any);
        expect(history).toHaveBeenCalledTimes(1);
        httpTesting.expectNone((req) => req.method === 'PATCH');
      });

      for (const [label, extra] of [
        ['coach', coach],
        ['program', { source: 'program' as const, program: { enrollmentId: 'en1', name: 'P' } }],
      ] as const) {
        it(`a ${label} workout's menu offers History only`, async () => {
          createComponentWithNoId();
          loadResponse({
            ...workoutResponse('a120', [apiCard('c1', 'ex1', 'Squat', [setOf('s1', 5, 100, null)])]),
            status: 'PLANNED',
            ...extra,
          });

          await chooseInMenu('Squat', '');
          const [actions] = menuSpy.open.calls.mostRecent().args;
          expect(actions.map((a) => a.id)).toEqual(['history']);
        });
      }

      it('a manual workout has a dashed Add exercise button; a locked one has none', () => {
        createComponentWithNoId();
        expect(el('.add-exercise-btn').textContent!.trim()).toBe('Add exercise');

        loadResponse({
          ...workoutResponse('a121', [apiCard('c1', 'ex1', 'Squat', [setOf('s1', 5, 100, null)])]),
          status: 'PLANNED',
          ...coach,
        });
        expect(el('.add-exercise-btn')).toBeNull();
      });
    });

    describe('set table', () => {
      function rows(): HTMLElement[] {
        return Array.from(fixture.nativeElement.querySelectorAll('.set-row:not(.set-head)'));
      }

      /** Types into a set input and commits it, as leaving the field does */
      function commit(input: Element, value: string) {
        input.dispatchEvent(new CustomEvent('ionChange', { detail: { value } }));
        fixture.detectChanges();
      }

      it('a manual set edits its own kg and reps; an lb user is sent kg', () => {
        TestBed.inject(WeightUnitService).setUnit('lb');
        createComponentWithNoId();
        loadWorkout('w130', [card('c1', 'ex1', 'Bench Press', [5])]);

        const kg = rows()[0].querySelector('ion-input.set-weight')!;
        expect((kg as any).value).toBe(220.5);
        commit(kg, '225');
        expect(patchBody('w130').exercises[0].sets).toEqual([
          { id: 'c1-s1', reps: 5, weight: 102.06, order: 1, made: true },
        ]);
        expect((rows()[0].querySelector('ion-input.set-weight') as any).value).toBe(225);

        commit(rows()[0].querySelector('ion-input.set-reps')!, '7.6');
        expect(patchBody('w130').exercises[0].sets[0]).toEqual(
          jasmine.objectContaining({ reps: 8, weight: 102.06 }),
        );
      });

      it('caps a typed weight and reps at what the server stores, and a negative weight at 0', () => {
        createComponentWithNoId();
        loadWorkout('w135', [card('c1', 'ex1', 'Bench Press', [5])]);

        commit(rows()[0].querySelector('ion-input.set-weight')!, '56361537411');
        expect(patchBody('w135').exercises[0].sets[0]).toEqual(jasmine.objectContaining({ weight: 9999.99 }));
        commit(rows()[0].querySelector('ion-input.set-reps')!, '56361537411');
        expect(patchBody('w135').exercises[0].sets[0]).toEqual(
          jasmine.objectContaining({ reps: 2147483647, weight: 9999.99 }),
        );
        commit(rows()[0].querySelector('ion-input.set-weight')!, '-20');
        expect(patchBody('w135').exercises[0].sets[0]).toEqual(jasmine.objectContaining({ weight: 0 }));
      });

      it('a cleared or zero reps entry keeps the set as it was and sends nothing', () => {
        createComponentWithNoId();
        loadWorkout('w131', [card('c1', 'ex1', 'Bench Press', [5])]);

        commit(rows()[0].querySelector('ion-input.set-reps')!, '');
        commit(rows()[0].querySelector('ion-input.set-reps')!, '0');
        httpTesting.expectNone((req) => req.method === 'PATCH');
        expect(component.cards[0].sets[0].reps).toBe(5);
      });

      it('"+ Add set" adds an unlogged set with the previous set\'s values', () => {
        createComponentWithNoId();
        loadWorkout('w132', [card('c1', 'ex1', 'Bench Press', [5, 3], null, 90)]);

        (el('.add-set-btn') as HTMLElement).click();

        expect(patchBody('w132').exercises[0].sets).toEqual([
          { id: 'c1-s1', reps: 5, weight: 90, order: 1, made: true },
          { id: 'c1-s2', reps: 3, weight: 90, order: 2, made: true },
          { id: component.cards[0].sets[2].id, reps: 3, weight: 90, order: 3, made: null },
        ]);
        fixture.detectChanges();
        expect(rows().length).toBe(3);
      });

      it('"+ Add set" on a locked card posts a copy of the previous plan, unlogged', () => {
        createComponentWithNoId();
        loadResponse({
          ...workoutResponse('a130', [apiCard('c1', 'ex1', 'Squat', [setOf('s1', 5, 100, true)])]),
          status: 'PLANNED',
          ...coach,
        });

        (el('.add-set-btn') as HTMLElement).click();

        const post = httpTesting.expectOne(
          (r) => r.method === 'POST' && r.url === `${workoutsUrl}/a130/cards/c1/sets`,
        );
        const added = component.cards[0].sets[1].id;
        expect(added).toMatch(uuid);
        expect(post.request.body).toEqual({ id: added, reps: 5, weight: 100, made: null });
        post.flush({ ...setOf(added, 5, 100, null), order: 2 });
        expect(component.cards[0].sets.map((s) => s.id)).toEqual(['s1', added]);
      });

      it("a card without sets shows an entry row whose tick logs the first set", () => {
        createComponentWithNoId();
        component.addExercises([{ id: 'ex1', name: 'Bench Press' }]);
        fixture.detectChanges();

        expect(el('.add-set-btn')).toBeNull();
        const tick = () => el('.new-set-row ion-button.tick') as HTMLIonButtonElement;
        expect(tick().disabled).toBeTrue();

        const add = spyOn(component, 'addSetToExercise').and.callThrough();
        component.cards[0].newWeight = 100;
        component.cards[0].newReps = 5;
        fixture.detectChanges();
        expect(tick().disabled).toBeFalse();
        tick().click();

        expect(add).toHaveBeenCalledOnceWith(component.cards[0]);
        httpTesting.expectOne((req) => req.method === 'POST' && req.url === workoutsUrl);
      });

      it('swipe-to-remove is off on a card\'s only set and on locked workouts', () => {
        createComponentWithNoId();
        loadWorkout('w133', [card('c1', 'ex1', 'Bench Press', [5]), card('c2', 'ex2', 'Row', [8, 8])]);
        const sliders = Array.from<any>(fixture.nativeElement.querySelectorAll('ion-item-sliding'));
        expect(sliders.map((s) => s.disabled)).toEqual([true, false, false]);

        loadResponse({
          ...workoutResponse('a131', [apiCard('c1', 'ex1', 'Squat', [setOf('s1', 5, 100, null), setOf('s2', 5, 100, null)])]),
          status: 'PLANNED',
          ...coach,
        });
        expect(fixture.nativeElement.querySelectorAll('ion-item-sliding').length).toBe(0);
        expect(rows().length).toBe(2);
      });

      it('marks logged rows done and the first unlogged row active', () => {
        createComponentWithNoId();
        loadResponse(
          {
            ...workoutResponse('a132', [
              apiCard('c1', 'ex1', 'Squat', [setOf('s1', 5, 100, true), setOf('s2', 5, 100, null), setOf('s3', 5, 100, null)]),
            ]),
            status: 'IN_PROGRESS',
            ...coach,
          },
          false,
        );
        expect(rows().map((r) => [r.classList.contains('done'), r.classList.contains('active')])).toEqual([
          [true, false],
          [false, true],
          [false, false],
        ]);
      });
    });
  });

  describe('rest timer', () => {
    const restBar = () => el('.rest-bar');
    const restTime = () => el('.rest-bar .rest-time').textContent!.trim();
    const restButton = (text: string) =>
      Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('.rest-bar button')).find(
        (b) => b.textContent!.trim() === text,
      )!;
    const headerPlanLines = () =>
      Array.from<HTMLElement>(
        fixture.nativeElement.querySelectorAll('.exercise-heading .plan-line'),
      ).map((p) => p.textContent!.replace(/\s+/g, ' ').trim());

    /** A self-made workout whose sets are not logged yet */
    function loadUnlogged(id = 'w201') {
      const squat = card('c1', 'ex1', 'Squat', [5, 5, 5]);
      squat.sets.forEach((s) => (s.made = null));
      createComponentWithNoId();
      loadWorkout(id, [squat]);
    }

    function tickSet(n: number) {
      buttonsLabelled(`Mark set ${n} done`)[0].click();
      fixture.detectChanges();
    }

    /** Lets Ionic's own pending work finish so fakeAsync ends with no timers */
    function settle() {
      flush();
      discardPeriodicTasks();
    }

    it('ticking a set shows the bar at the default, counting down, and it hides at 0', fakeAsync(() => {
      loadUnlogged();
      expect(restBar()).toBeNull();

      tickSet(1);
      patchBody('w201');
      expect(restTime()).toBe('2:00');
      expect(el('.rest-bar .rest-label').textContent!.trim()).toBe('Rest');
      expect(el('.rest-bar .rest-time').getAttribute('role')).toBe('timer');

      tick(1000);
      fixture.detectChanges();
      expect(restTime()).toBe('1:59');

      tick(119_000);
      fixture.detectChanges();
      expect(restBar()).toBeNull();
      settle();
    }));

    it('+15s adds 15 seconds and Skip hides the bar', fakeAsync(() => {
      loadUnlogged();
      tickSet(1);
      patchBody('w201');
      tick(36_000);

      restButton('+15s').click();
      fixture.detectChanges();
      expect(restTime()).toBe('1:39');

      restButton('Skip').click();
      fixture.detectChanges();
      expect(restBar()).toBeNull();
      expect(component.rest.remaining()).toBeNull();
      settle();
    }));

    it('a new logged set restarts it; unticking leaves it running', fakeAsync(() => {
      loadUnlogged();
      tickSet(1);
      patchBody('w201');
      tick(30_000);

      tickSet(2);
      patchBody('w201');
      expect(restTime()).toBe('2:00');

      tick(10_000);
      buttonsLabelled('Mark set 2 not done')[0].click();
      fixture.detectChanges();
      patchBody('w201');
      expect(restTime()).toBe('1:50');
      component.rest.stop();
      settle();
    }));

    it('logging the first set of a new exercise starts it', fakeAsync(() => {
      createComponentWithNoId();
      component.addExercises([{ id: 'ex1', name: 'Bench Press' }]);
      const c = component.cards[0];
      c.newWeight = 100;
      c.newReps = 5;
      component.addSetToExercise(c);
      fixture.detectChanges();
      httpTesting.expectOne((req) => req.method === 'POST' && req.url === workoutsUrl);
      expect(restTime()).toBe('2:00');
      component.rest.stop();
      settle();
    }));

    it('a plan-locked set starts it on its first tap only (made), not on missed or cleared', fakeAsync(() => {
      const squat = card('c1', 'ex1', 'Back Squat', [3, 3]);
      squat.sets.forEach((s) => (s.made = null));
      createComponentWithNoId();
      loadResponse({
        ...workoutResponse('a20', [squat]),
        status: 'PLANNED',
        assignedById: 'coach1',
        assignedBy: { id: 'coach1', name: 'Kim' },
      });
      const set = component.cards[0].sets[0];
      const result = () =>
        httpTesting
          .expectOne((r) => r.method === 'PATCH' && r.url === `${workoutsUrl}/a20/sets/c1-s1`)
          .flush({ ...squat.sets[0], made: set.made });

      component.toggleMade(set);
      result();
      fixture.detectChanges();
      expect(restTime()).toBe('2:00');

      restButton('Skip').click();
      component.toggleMade(set);
      result();
      fixture.detectChanges();
      expect(set.made).toBeFalse();
      expect(restBar()).toBeNull();

      component.toggleMade(set);
      result();
      fixture.detectChanges();
      expect(set.made).toBeNull();
      expect(restBar()).toBeNull();
      settle();
    }));

    it('with the default Off no bar appears and the plan line has no rest', fakeAsync(() => {
      TestBed.inject(RestTimeService).set(0);
      loadUnlogged();
      expect(headerPlanLines()).toEqual(['3 × 5 @ 100 kg']);

      tickSet(1);
      patchBody('w201');
      expect(restBar()).toBeNull();
      settle();
    }));

    it('an expanded card shows the default rest in its plan line; a collapsed card does not', () => {
      TestBed.inject(RestTimeService).set(90);
      const squat = card('c1', 'ex1', 'Squat', [5]);
      squat.sets.forEach((s) => (s.made = null));
      createComponentWithNoId();
      loadResponse(workoutResponse('w202', [squat, card('c2', 'ex2', 'Row', [8])]), false);

      expect(headerPlanLines()).toEqual(['1 × 5 @ 100 kg · rest 1:30']);
      expect(el('.collapsed-summary .plan-line').textContent!.trim()).toBe('1 × 8 @ 100 kg');
    });

    it('stays dark in light mode', () => {
      loadUnlogged();
      component.rest.start(60);
      fixture.detectChanges();
      document.documentElement.setAttribute('data-theme', 'light');
      try {
        const style = getComputedStyle(restBar());
        expect(style.backgroundColor).toBe('rgb(20, 21, 24)');
        expect(getComputedStyle(el('.rest-bar .rest-time')).color).toBe('rgb(243, 243, 241)');
      } finally {
        document.documentElement.removeAttribute('data-theme');
        component.rest.stop();
      }
    });

    it('leaving the logger ends it', fakeAsync(() => {
      loadUnlogged();
      tickSet(1);
      patchBody('w201');
      const rest = component.rest;
      fixture.destroy();
      expect(rest.remaining()).toBeNull();
      settle();
    }));
  });

  describe('elapsed timer', () => {
    const elapsed = () => el('.logger-header .elapsed');
    const elapsedText = () => elapsed().textContent!.replace(/\s+/g, ' ').trim();
    const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();

    /** Lets Ionic's own pending work finish so fakeAsync ends with no timers */
    function settle() {
      flush();
      discardPeriodicTasks();
    }

    function loadLockedPlanned(id: string) {
      const squat = card('c1', 'ex1', 'Back Squat', [3, 3]);
      squat.sets.forEach((s) => (s.made = null));
      createComponentWithNoId();
      loadResponse({
        ...workoutResponse(id, [squat]),
        status: 'PLANNED',
        assignedById: 'coach1',
        assignedBy: { id: 'coach1', name: 'Kim' },
      });
      return squat;
    }

    it('counts from the stored start time under the workout name', fakeAsync(() => {
      createComponentWithNoId();
      loadResponse({
        ...workoutResponse('w301', [card('c1', 'ex1', 'Squat', [5])]),
        startedAt: ago(1122),
      });
      expect(elapsedText()).toBe('Elapsed 18:42');
      expect(elapsed().getAttribute('role')).toBe('timer');

      tick(1000);
      fixture.detectChanges();
      expect(elapsedText()).toBe('Elapsed 18:43');
      fixture.destroy();
      settle();
    }));

    it('is hidden for a workout with no stored start time', () => {
      createComponentWithNoId();
      loadWorkout('w302', [card('c1', 'ex1', 'Squat', [5])]);
      expect(elapsed()).toBeNull();
    });

    it('is hidden on a completed workout', () => {
      createComponentWithNoId();
      loadResponse({
        ...workoutResponse('w303', [card('c1', 'ex1', 'Squat', [5])]),
        status: 'COMPLETED',
        startedAt: ago(600),
      });
      expect(elapsed()).toBeNull();
    });

    it('starts on a plan-locked workout when the first set result comes back', fakeAsync(() => {
      const squat = loadLockedPlanned('a30');
      expect(elapsed()).toBeNull();
      const set = component.cards[0].sets[0];
      const answer = (workoutStartedAt: string) =>
        httpTesting
          .expectOne((r) => r.method === 'PATCH' && r.url === `${workoutsUrl}/a30/sets/c1-s1`)
          .flush({ ...squat.sets[0], made: set.made, workoutStartedAt });

      component.toggleMade(set);
      answer(ago(0));
      fixture.detectChanges();
      expect(elapsedText()).toBe('Elapsed 0:00');

      tick(61_000);
      fixture.detectChanges();
      expect(elapsedText()).toBe('Elapsed 1:01');

      // The first start stays
      component.toggleMade(set);
      answer(ago(3600));
      fixture.detectChanges();
      expect(elapsedText()).toBe('Elapsed 1:01');
      fixture.destroy();
      settle();
    }));

    it('stays hidden while set results come back without a start time', fakeAsync(() => {
      const squat = loadLockedPlanned('a31');
      const set = component.cards[0].sets[0];
      component.toggleMade(set);
      httpTesting
        .expectOne((r) => r.method === 'PATCH' && r.url === `${workoutsUrl}/a31/sets/c1-s1`)
        .flush({ ...squat.sets[0], made: true, workoutStartedAt: null });
      fixture.detectChanges();
      expect(elapsed()).toBeNull();
      fixture.destroy();
      settle();
    }));

    it('starts on a new workout when its first save comes back', fakeAsync(() => {
      createComponentWithNoId();
      component.addExercises([{ id: 'ex1', name: 'Bench Press' }]);
      const c = component.cards[0];
      c.newWeight = 100;
      c.newReps = 5;
      component.addSetToExercise(c);
      const w304 = answerCreate();
      fixture.detectChanges();
      expect(elapsed()).toBeNull();

      httpTesting
        .expectOne((req) => req.method === 'PATCH' && req.url === `${workoutsUrl}/${w304}`)
        .flush({ ...workoutResponse(w304, []), startedAt: ago(0) });
      fixture.detectChanges();
      expect(elapsedText()).toBe('Elapsed 0:00');
      fixture.destroy();
      settle();
    }));

    it('stops when the workout is finished', fakeAsync(() => {
      createComponentWithNoId();
      loadResponse({
        ...workoutResponse('w305', [card('c1', 'ex1', 'Squat', [5])]),
        startedAt: ago(300),
      });
      component.completeWorkout();
      httpTesting
        .expectOne((req) => req.method === 'PATCH' && req.url === `${workoutsUrl}/w305`)
        .flush({});
      fixture.detectChanges();
      expect(elapsed()).toBeNull();
      expect(component.elapsed.seconds()).toBeNull();
      settle();
    }));
  });

  describe('note for athlete', () => {
    const cardNotes = () =>
      Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('.card-note')).map((n) =>
        n.textContent!.replace(/\s+/g, ' ').trim(),
      );

    it('shows the coach\'s card note under the card title, next to readable set notes', () => {
      const squat = { ...card('c1', 'ex1', 'Back Squat', [3, 3]), notes: 'Pause 2 s at the bottom' };
      squat.sets[0].notes = 'Belt on';
      createComponentWithNoId();
      loadResponse({
        ...workoutResponse('a40', [squat, card('c2', 'ex2', 'Row', [8])]),
        assignedById: 'coach1',
        assignedBy: { id: 'coach1', name: 'Kim' },
      });

      expect(cardNotes()).toEqual(['Coach note: Pause 2 s at the bottom']);
      const heading = el('.exercise-heading');
      expect(heading.querySelector('.card-note')).not.toBeNull();
      expect(heading.querySelector('.exercise-title')!.textContent).toContain('Back Squat');
      expect(el('.set-notes').textContent!.trim()).toBe('Belt on');
    });

    it('a collapsed card does not show it', () => {
      const squat = card('c1', 'ex1', 'Back Squat', [3]);
      squat.sets[0].made = null;
      createComponentWithNoId();
      loadResponse(
        {
          ...workoutResponse('a41', [squat, { ...card('c2', 'ex2', 'Row', [8]), notes: 'Strict' }]),
          assignedById: 'coach1',
          assignedBy: { id: 'coach1', name: 'Kim' },
        },
        false,
      );
      expect(cardNotes()).toEqual([]);
      expandCards();
      expect(cardNotes()).toEqual(['Coach note: Strict']);
    });
  });
});
