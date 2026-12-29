import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { ToastController } from '@ionic/angular';
import { StatsPage } from './stats.page';
import { WorkoutListItemComponent } from '../../shared/components/workout-list-item/workout-list-item.component';
import { environment } from '../../../environments/environment';
import { AuthService } from '../../core/auth.service';
import { fakeToken } from '../../core/auth.testing';
import { OUTBOX_PLATFORM } from '../../core/outbox.service';
import { FakeOutboxPlatform } from '../../core/outbox.testing';
import { SetClipsService } from '../../core/set-clips.service';
import { Workout, WorkoutStatus } from '../../core/workout.service';
import { WeightUnitService } from '../../core/weight-unit.service';
import { ConfirmSheetService } from '../../shared/ui/confirm-sheet.component';

// Saturday 10 Oct 2026, a minute before midnight on the device
const NOW = new Date(2026, 9, 10, 23, 59);

function workout(
  id: string,
  day: string,
  status: WorkoutStatus = 'COMPLETED',
  totalWeightLifted = 100,
): Workout {
  return {
    id,
    name: `Workout ${id}`,
    date: `${day}T00:00:00.000Z`,
    status,
    totalWeightLifted,
    assignedById: null,
    assignedBy: null,
    exercises: [],
  };
}

describe('StatsPage', () => {
  let component: StatsPage;
  let fixture: ComponentFixture<StatsPage>;
  let httpMock: HttpTestingController;
  let toastControllerSpy: jasmine.SpyObj<ToastController>;
  let toastSpy: jasmine.SpyObj<HTMLIonToastElement>;
  let endToast: (role: 'timeout' | 'cancel') => void;
  let storage: FakeOutboxPlatform;
  let confirmSheet: jasmine.SpyObj<ConfirmSheetService>;

  // Polls until the condition holds; slider close() timing varies
  function flushMicrotasks(
    condition: () => boolean,
    timeoutMs = 1000,
  ): Promise<void> {
    const start = Date.now();
    return new Promise((resolve, reject) => {
      const check = () => {
        if (condition()) {
          resolve();
          return;
        }
        if (Date.now() - start > timeoutMs) {
          reject(new Error('flushMicrotasks: condition not met in time'));
          return;
        }
        setTimeout(check, 10);
      };
      check();
    });
  }

  beforeEach(() => {
    toastSpy = jasmine.createSpyObj('HTMLIonToastElement', ['present', 'onDidDismiss', 'dismiss']);
    toastSpy.present.and.resolveTo();
    // Each test ends the undo toast itself
    toastSpy.onDidDismiss.and.returnValue(new Promise((r) => (endToast = (role) => r({ role }))));

    toastControllerSpy = jasmine.createSpyObj('ToastController', ['create']);
    toastControllerSpy.create.and.resolveTo(toastSpy);

    storage = new FakeOutboxPlatform();
    confirmSheet = jasmine.createSpyObj('ConfirmSheetService', ['confirm']);
    confirmSheet.confirm.and.resolveTo(false);

    TestBed.configureTestingModule({
      imports: [StatsPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ToastController, useValue: toastControllerSpy },
        { provide: OUTBOX_PLATFORM, useValue: storage },
        { provide: ConfirmSheetService, useValue: confirmSheet },
      ],
    });
    fixture = TestBed.createComponent(StatsPage);
    component = fixture.componentInstance;
    component.now = () => NOW;
    fixture.detectChanges();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should create', () => {
    component.ionViewWillEnter();
    expect(component).toBeTruthy();
    httpMock.expectOne(`${environment.apiUrl}/workouts`).flush([]);
  });

  it('includes assigned workouts with the coach badge and no delete option', () => {
    component.ionViewWillEnter();
    httpMock.expectOne(`${environment.apiUrl}/workouts`).flush([
      {
        id: 'assigned-1',
        name: 'Coach Squats',
        date: '2026-09-27',
        status: 'COMPLETED',
        totalWeightLifted: 300,
        assignedById: 'coach-1',
        assignedBy: { id: 'coach-1', name: 'Coach Carter' },
        exercises: [],
      },
      {
        id: 'workout-1',
        name: 'Leg Day',
        date: '2026-09-28',
        status: 'COMPLETED',
        totalWeightLifted: 500,
        assignedById: null,
        assignedBy: null,
        exercises: [],
      },
    ]);
    fixture.detectChanges();

    const items: HTMLElement[] = Array.from(
      fixture.nativeElement.querySelectorAll('app-workout-list-item'),
    );
    expect(items.length).toBe(2);
    const item = (name: string) =>
      items.find((i) => i.querySelector('.row-title')?.textContent?.trim() === name)!;
    expect(item('Coach Squats').querySelector('.coach-badge')?.textContent?.trim()).toBe('Coach');
    expect(item('Coach Squats').querySelector('ion-item-option')).toBeNull();
    expect(item('Leg Day').querySelector('.coach-badge')).toBeNull();
    expect(item('Leg Day').querySelector('ion-item-option')).toBeTruthy();
  });

  describe('page visits', () => {
    const workoutsUrl = `${environment.apiUrl}/workouts`;
    const completed = (id: string, name: string) => ({
      id,
      name,
      date: '2026-09-28',
      status: 'COMPLETED',
      totalWeightLifted: 500,
      assignedById: null,
      assignedBy: null,
      exercises: [],
    });

    it('makes no request until the page is entered', () => {
      httpMock.expectNone(workoutsUrl);
      component.ionViewWillEnter();
      httpMock.expectOne(workoutsUrl).flush([]);
    });

    it('reloads on every visit and keeps the current list while reloading', () => {
      component.ionViewWillEnter();
      httpMock.expectOne(workoutsUrl).flush([completed('w1', 'Leg Day')]);
      fixture.detectChanges();

      component.ionViewWillEnter();
      const reload = httpMock.expectOne(workoutsUrl);
      fixture.detectChanges();
      expect(
        fixture.nativeElement.querySelectorAll('app-workout-list-item').length,
      ).toBe(1);

      reload.flush([completed('w1', 'Leg Day'), completed('w2', 'Push Day')]);
      fixture.detectChanges();
      const items: HTMLElement[] = Array.from(
        fixture.nativeElement.querySelectorAll('app-workout-list-item'),
      );
      expect(items.length).toBe(2);
      expect(items[1].textContent).toContain('Push Day');
    });
  });

  describe('workouts view', () => {
    const url = `${environment.apiUrl}/workouts`;

    function enter(workouts: Workout[]) {
      component.ionViewWillEnter();
      httpMock.expectOne(url).flush(workouts);
      fixture.detectChanges();
    }

    function names(): string[] {
      return Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('.row-title')).map(
        (t) => t.textContent!.trim(),
      );
    }

    function tiles(): string[][] {
      return Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('app-stat-tiles .tile')).map(
        (t) => [
          t.querySelector('.tile-label')!.textContent!.trim(),
          t.querySelector('.tile-value')!.textContent!.trim(),
          t.querySelector('.tile-unit')?.textContent?.trim() ?? '',
        ],
      );
    }

    it('is the History tab root: compact and large title, the Workouts/Lifts control pinned, no back button', () => {
      enter([]);
      const title = (sel: string) => fixture.nativeElement.querySelector(sel).textContent.trim();
      expect(title('app-tab-header ion-title')).toBe('History');
      expect(title('app-large-title ion-title')).toBe('History');
      // The Workouts/Lifts control is pinned with the compact bar
      expect(fixture.nativeElement.querySelector('app-tab-header ion-segment')).toBeTruthy();
      expect(fixture.nativeElement.querySelector('ion-back-button')).toBeNull();
      const segment = fixture.nativeElement.querySelector('ion-segment');
      expect(segment.value).toBe('workouts');
      expect(
        Array.from<HTMLElement>(segment.querySelectorAll('ion-segment-button')).map((b) => b.textContent!.trim()),
      ).toEqual(['Workouts', 'Lifts']);
    });

    it('leaves out planned workouts still to come and shows past planned ones as Missed', () => {
      enter([
        workout('tomorrow', '2026-10-11', 'PLANNED'),
        workout('started-tomorrow', '2026-10-11', 'IN_PROGRESS'),
        workout('today', '2026-10-10', 'PLANNED'),
        workout('missed', '2026-10-01', 'PLANNED', 0),
      ]);
      expect(names()).toEqual(['Workout started-tomorrow', 'Workout today', 'Workout missed']);
      const subs = Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('.row-sub')).map(
        (t) => t.textContent!.trim(),
      );
      expect(subs).toEqual(['In progress', 'Today', 'Missed']);
    });

    it('groups by month, newest first, with the year on months of other years', () => {
      enter([
        workout('a', '2026-09-30'),
        workout('b', '2025-03-09'),
        workout('c', '2026-10-05'),
        workout('d', '2026-10-09'),
      ]);
      const headings = Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('.month-heading')).map(
        (h) => h.textContent!.trim(),
      );
      expect(headings).toEqual(['October', 'September', 'March 2025']);
      const dividers = Array.from<any>(fixture.nativeElement.querySelectorAll('ion-item-divider.month-heading'));
      expect(dividers.map((d) => d.sticky)).toEqual([true, true, true]);
      expect(names()).toEqual(['Workout d', 'Workout c', 'Workout a', 'Workout b']);
    });

    it("counts only this week's completed and in-progress workouts in the tiles", () => {
      enter([
        workout('mon', '2026-10-05', 'COMPLETED', 1000),
        workout('fri', '2026-10-09', 'IN_PROGRESS', 157),
        workout('missed', '2026-10-07', 'PLANNED', 0),
        workout('last-sunday', '2026-10-04', 'COMPLETED', 500),
      ]);
      expect(tiles()).toEqual([
        ['This week', '2', 'sessions'],
        ['Volume', '1,157', 'kg'],
      ]);
    });

    it('shows volume in pounds for an lb user', () => {
      TestBed.inject(WeightUnitService).setUnit('lb');
      enter([workout('mon', '2026-10-05', 'COMPLETED', 500)]);
      expect(tiles()[1]).toEqual(['Volume', '1,102', 'lb']);
      expect(fixture.nativeElement.querySelector('.row-volume').textContent.replace(/\s+/g, '')).toBe('1,102lb');
    });

    it('says so when there are no workouts yet', () => {
      enter([workout('later', '2026-10-20', 'PLANNED')]);
      expect(fixture.nativeElement.querySelector('.empty-state').textContent.trim()).toBe(
        'No workouts yet. Finished and started sessions show up here.',
      );
    });
  });

  describe('delete with undo', () => {
    const url = `${environment.apiUrl}/workouts`;
    const thisWeek = [workout('a', '2026-10-09', 'COMPLETED', 300), workout('b', '2026-10-06', 'COMPLETED', 200)];
    const rows = () =>
      Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('.row-title')).map((t) => t.textContent!.trim());
    const tileValues = () =>
      Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('app-stat-tiles .tile-value')).map((t) =>
        t.textContent!.trim(),
      );

    function enterAndDelete() {
      component.ionViewWillEnter();
      httpMock.expectOne(url).flush(thisWeek);
      fixture.detectChanges();
      const deleting = component.deleteWorkout(component.workouts![0]);
      fixture.detectChanges();
      return deleting;
    }

    it('hides the row and updates the tiles at once, with an undo toast, and sends nothing yet', async () => {
      const deleting = enterAndDelete();
      expect(rows()).toEqual(['Workout b']);
      expect(tileValues()).toEqual(['1', '200']);
      httpMock.expectNone(`${url}/a`);

      await flushMicrotasks(() => toastControllerSpy.create.calls.count() > 0);
      expect(toastControllerSpy.create).toHaveBeenCalledWith(
        jasmine.objectContaining({
          header: 'Workout deleted',
          message: 'Workout a · Fri 9 Oct',
          duration: 5000,
          position: 'bottom',
          cssClass: 'undo-toast',
          buttons: [{ text: 'Undo', role: 'cancel' }],
        }),
      );
      endToast('cancel');
      await deleting;
    });

    it('sends the DELETE when the toast runs out, and the row stays gone', async () => {
      const deleting = enterAndDelete();
      await flushMicrotasks(() => toastSpy.present.calls.count() > 0);
      endToast('timeout');
      await flushMicrotasks(() => {
        const reqs = httpMock.match({ method: 'DELETE', url: `${url}/a` });
        reqs.forEach((r) => r.flush(null));
        return reqs.length > 0;
      });
      expect(await deleting).toBe('deleted');
      fixture.detectChanges();
      expect(rows()).toEqual(['Workout b']);
      expect(component.workouts!.map((w) => w.id)).toEqual(['b']);
    });

    it("deletes the workout's set videos from the phone with it, not before", async () => {
      const keepSets = spyOn(TestBed.inject(SetClipsService), 'keepSets').and.resolveTo();
      const deleting = enterAndDelete();
      await flushMicrotasks(() => toastSpy.present.calls.count() > 0);
      expect(keepSets).not.toHaveBeenCalled();
      endToast('timeout');
      await flushMicrotasks(() => {
        const reqs = httpMock.match({ method: 'DELETE', url: `${url}/a` });
        reqs.forEach((r) => r.flush(null));
        return reqs.length > 0;
      });
      await deleting;
      expect(keepSets).toHaveBeenCalledOnceWith('a', []);
    });

    it('asks before deleting a workout with a video, also when no workout was opened since the app started', async () => {
      TestBed.inject(AuthService).setSession(fakeToken('CLIENT', { id: 'u1' }));
      storage.data.set('set-clips.u1', JSON.stringify([{ setId: 's1', workoutId: 'a', file: 'clip-1.mp4' }]));
      component.ionViewWillEnter();
      httpMock.expectOne(url).flush([workout('a', '2026-10-09', 'IN_PROGRESS', 0)]);
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve));

      fixture.nativeElement.querySelector('ion-item-option').click();
      await new Promise((resolve) => setTimeout(resolve));
      expect(confirmSheet.confirm).toHaveBeenCalledTimes(1);
      expect(rows()).toEqual(['Workout a']);
      expect(toastControllerSpy.create).not.toHaveBeenCalled();
    });

    it('Undo puts the row and the totals back and sends nothing', async () => {
      const deleting = enterAndDelete();
      await flushMicrotasks(() => toastSpy.present.calls.count() > 0);
      endToast('cancel');
      expect(await deleting).toBe('undone');
      fixture.detectChanges();
      expect(rows()).toEqual(['Workout a', 'Workout b']);
      expect(tileValues()).toEqual(['2', '500']);
      httpMock.expectNone(`${url}/a`);
    });

    it('a failed DELETE puts the row back and says so', async () => {
      const deleting = enterAndDelete();
      await flushMicrotasks(() => toastSpy.present.calls.count() > 0);
      endToast('timeout');
      await flushMicrotasks(() => {
        const reqs = httpMock.match({ method: 'DELETE', url: `${url}/a` });
        reqs.forEach((r) => r.flush('nope', { status: 500, statusText: 'Error' }));
        return reqs.length > 0;
      });
      expect(await deleting).toBe('failed');
      fixture.detectChanges();
      expect(rows()).toEqual(['Workout a', 'Workout b']);
      expect(toastControllerSpy.create).toHaveBeenCalledWith(
        jasmine.objectContaining({ message: "Couldn't delete the workout", color: 'danger' }),
      );
    });

    it('a reload while the toast is up keeps the row hidden', async () => {
      const deleting = enterAndDelete();
      component.ionViewWillEnter();
      httpMock.expectOne(url).flush(thisWeek);
      fixture.detectChanges();
      expect(rows()).toEqual(['Workout b']);
      await flushMicrotasks(() => toastSpy.present.calls.count() > 0);
      endToast('cancel');
      await deleting;
    });
  });

  describe('lifts view', () => {
    const api = environment.apiUrl;

    function showLifts(bests: unknown[], exercises: unknown[]) {
      component.ionViewWillEnter();
      httpMock.expectOne(`${api}/workouts`).flush([]);
      component.onViewChange('lifts');
      httpMock.expectOne(`${api}/lifts/best`).flush(bests);
      httpMock.expectOne(`${api}/workouts/exercises`).flush(exercises);
      fixture.detectChanges();
    }

    const best = (exerciseId: string, weightKg: number, achievedOn: string) => ({
      exerciseId,
      weightKg,
      unit: 'kg',
      achievedOn,
      source: 'LOGGED_SET',
    });

    const exercises = [
      { id: 'squat', name: 'Back Squat' },
      { id: 'bench', name: 'Bench Press' },
      { id: 'clean', name: 'Clean' },
    ];

    function rows(): string[][] {
      return Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('.lift-row')).map((row) =>
        ['.lift-name', '.lift-date', '.lift-weight', '.lift-unit'].map((p) => row.querySelector(p)!.textContent!.trim()),
      );
    }

    it('lists one row per best 1RM, sorted by exercise name, with its date', () => {
      showLifts([best('clean', 90, '2026-09-01'), best('squat', 140, '2026-10-10'), best('bench', 102.5, '2026-08-15')], exercises);
      expect(rows()).toEqual([
        ['Back Squat', 'Oct 10, 2026', '140', 'kg'],
        ['Bench Press', 'Aug 15, 2026', '102.5', 'kg'],
        ['Clean', 'Sep 1, 2026', '90', 'kg'],
      ]);
      expect(fixture.nativeElement.querySelector('app-stat-tiles')).toBeNull();
    });

    it('shows the bests in pounds for an lb user', () => {
      TestBed.inject(WeightUnitService).setUnit('lb');
      showLifts([best('squat', 100, '2026-10-10')], exercises);
      expect(rows()).toEqual([['Back Squat', 'Oct 10, 2026', '220.5', 'lb']]);
    });

    it("opens the exercise's detail on tap", () => {
      const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
      showLifts([best('bench', 100, '2026-10-10')], exercises);
      (fixture.nativeElement.querySelector('.lift-row') as HTMLElement).click();
      expect(navigate).toHaveBeenCalledWith(['/history/lifts', 'bench']);
    });

    it('says how to get a lift listed when there are no bests', () => {
      showLifts([], exercises);
      expect(fixture.nativeElement.querySelector('.lifts-empty').textContent.trim()).toBe(
        'No lifts yet. Log a 1–3 rep set or add an entry.',
      );
    });

    it('opens on the Lifts view when the URL asks for it', () => {
      spyOnProperty(TestBed.inject(Router), 'url').and.returnValue('/history?view=lifts');
      component.ionViewWillEnter();
      httpMock.expectOne(`${api}/workouts`).flush([]);
      httpMock.expectOne(`${api}/lifts/best`).flush([]);
      httpMock.expectOne(`${api}/workouts/exercises`).flush(exercises);
      fixture.detectChanges();
      expect(component.view).toBe('lifts');
      expect(fixture.nativeElement.querySelector('ion-segment').value).toBe('lifts');
    });

    it('reloads the bests on every visit while the Lifts view is open', () => {
      showLifts([best('squat', 100, '2026-10-10')], exercises);
      component.ionViewWillEnter();
      httpMock.expectOne(`${api}/workouts`).flush([]);
      httpMock.expectOne(`${api}/lifts/best`).flush([best('squat', 105, '2026-10-11')]);
      httpMock.expectNone(`${api}/workouts/exercises`);
      fixture.detectChanges();
      expect(rows()[0][2]).toBe('105');
    });
  });
});
