import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { Subject } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { fakeToken } from '../../core/auth.testing';
import { UploadedVideo, VideoPage, VideosService } from '../../core/videos.service';
import { WeightUnitService } from '../../core/weight-unit.service';
import { UploadedVideoPlayerService } from '../../shared/components/uploaded-video-modal/uploaded-video-player.service';
import { GalleryPage } from './gallery.page';

const video = (id: string, day: number, more: Partial<UploadedVideo> = {}): UploadedVideo => ({
  id,
  exerciseName: `Lift ${id}`,
  weight: 100,
  reps: 3,
  recordedAt: new Date(2026, 11, day, 18, 42).toISOString(),
  ...more,
});

describe('GalleryPage', () => {
  let fixture: ComponentFixture<GalleryPage>;
  let videos: jasmine.SpyObj<VideosService>;
  let player: jasmine.SpyObj<UploadedVideoPlayerService>;
  /** One per request for a page, in order */
  let requests: Subject<VideoPage>[];

  const el = () => fixture.nativeElement as HTMLElement;
  const rows = () => Array.from(el().querySelectorAll<HTMLButtonElement>('ul button'));
  const names = () => rows().map((r) => r.querySelector('.video-name')!.textContent!.trim());
  const spinner = () => el().querySelector('[role="progressbar"]');
  const scroller = () => el().querySelector('ion-infinite-scroll') as HTMLIonInfiniteScrollElement | null;
  const tryAgain = () =>
    Array.from(el().querySelectorAll<HTMLElement>('ion-button')).filter((b) => b.textContent?.trim() === 'Try again');

  const enter = () => {
    fixture.componentInstance.ionViewWillEnter();
    fixture.detectChanges();
  };
  const answer = (list: UploadedVideo[], nextCursor: string | null = null) => {
    const request = requests[requests.length - 1];
    request.next({ videos: list, nextCursor });
    request.complete();
    fixture.detectChanges();
  };
  const refuse = (status: number) => {
    requests[requests.length - 1].error(new HttpErrorResponse({ status }));
    fixture.detectChanges();
  };
  /** The end of the list scrolls into view */
  const scroll = () => {
    const complete = jasmine.createSpy('complete').and.resolveTo();
    Object.defineProperty(scroller()!, 'complete', { value: complete, configurable: true });
    scroller()!.dispatchEvent(new CustomEvent('ionInfinite'));
    fixture.detectChanges();
    return complete;
  };

  beforeEach(() => {
    requests = [];
    videos = jasmine.createSpyObj<VideosService>('VideosService', ['list']);
    videos.list.and.callFake(() => {
      requests.push(new Subject());
      return requests[requests.length - 1];
    });
    player = jasmine.createSpyObj<UploadedVideoPlayerService>('UploadedVideoPlayerService', ['open']);
    player.open.and.resolveTo({ gone: false });
    TestBed.configureTestingModule({
      imports: [GalleryPage],
      providers: [
        provideHttpClient(),
        { provide: VideosService, useValue: videos },
        { provide: UploadedVideoPlayerService, useValue: player },
      ],
    });
    TestBed.inject(AuthService).setSession(fakeToken('CLIENT', { id: 'u1' }));
    fixture = TestBed.createComponent(GalleryPage);
    fixture.componentInstance.now = () => new Date(2026, 11, 29, 20, 0);
    fixture.detectChanges();
  });

  afterEach(() => localStorage.clear());

  it('shows a named spinner until the first page is there', () => {
    enter();
    expect(spinner()!.getAttribute('aria-label')).toBe('Loading videos');
    answer([video('a', 28)]);
    expect(spinner()).toBeNull();
    expect(rows().length).toBe(1);
  });

  it('lists the videos in the order of the API, page after page', () => {
    enter();
    answer([video('c', 28), video('a', 27)], 'next-1');
    const complete = scroll();
    expect(videos.list.calls.mostRecent().args).toEqual(['next-1']);
    expect(complete).not.toHaveBeenCalled();
    answer([video('d', 26), video('b', 25)], 'next-2');
    expect(complete).toHaveBeenCalled();
    scroll();
    expect(videos.list.calls.mostRecent().args).toEqual(['next-2']);
    answer([video('e', 24)]);
    expect(names()).toEqual(['Lift c', 'Lift a', 'Lift d', 'Lift b', 'Lift e']);
    expect(scroller()).toBeNull();
    expect(requests.length).toBe(3);
  });

  it('shows and names each video by its exercise, weight, reps and date', () => {
    enter();
    answer([video('a', 28, { exerciseName: 'Clean and Jerk', weight: 92.5, reps: 1 })]);
    const lines = Array.from(rows()[0].querySelectorAll('.video-name, .video-figures > *'));
    expect(lines.map((line) => line.textContent)).toEqual(['Clean and Jerk', '92.5 kg × 1', 'Mon 28 Dec']);
    expect(rows()[0].getAttribute('aria-label')).toBe('Play video: Clean and Jerk, 92.5 kg × 1, Mon 28 Dec');
  });

  it("follows the user's weight unit", () => {
    enter();
    answer([video('a', 28)]);
    TestBed.inject(WeightUnitService).setUnit('lb');
    fixture.detectChanges();
    expect(rows()[0].textContent).toContain('220.5 lb × 3');
    expect(rows()[0].getAttribute('aria-label')).toContain('220.5 lb × 3');
  });

  it('shows when a video was filmed if it has no exercise, weight or reps', () => {
    enter();
    answer([video('a', 28, { exerciseName: null, weight: null, reps: null })]);
    expect(rows()[0].textContent!.trim()).toBe('Filmed Mon 28 Dec, 18:42');
    expect(rows()[0].getAttribute('aria-label')).toBe('Play video: Filmed Mon 28 Dec, 18:42');
  });

  it('says so when there are no videos', () => {
    enter();
    answer([]);
    expect(el().querySelector('[role="status"]')!.textContent).toContain('No uploaded videos yet');
    expect(tryAgain()).toEqual([]);
  });

  for (const [status, message] of [
    [0, "You're offline"],
    [500, "Couldn't load your videos"],
  ] as const) {
    it(`explains a first page that fails with ${status} and tries again when asked`, () => {
      enter();
      refuse(status);
      expect(spinner()).toBeNull();
      expect(el().querySelector('[role="alert"]')!.textContent).toContain(message);

      tryAgain()[0].click();
      fixture.detectChanges();
      expect(el().querySelector('[role="alert"]')).toBeNull();
      expect(spinner()).not.toBeNull();
      answer([video('a', 28)]);
      expect(rows().length).toBe(1);
    });
  }

  it('explains the empty gallery of a user who cannot upload yet, without a retry', () => {
    enter();
    refuse(403);
    expect(spinner()).toBeNull();
    expect(el().querySelector('[role="alert"]')).toBeNull();
    expect(el().querySelector('[role="status"]')!.textContent).toContain("Uploading videos isn't available");
    expect(tryAgain()).toEqual([]);
  });

  it('shows the list on the next visit once the user can upload', () => {
    enter();
    refuse(403);
    enter();
    answer([video('a', 28)]);
    expect(names()).toEqual(['Lift a']);
    expect(el().querySelector('[role="status"]')).toBeNull();
  });

  it('takes the list away when the user can no longer upload', () => {
    enter();
    answer([video('a', 28)], 'next-1');
    scroll();
    refuse(403);
    expect(rows()).toEqual([]);
    expect(scroller()).toBeNull();
    expect(el().querySelector('[role="status"]')!.textContent).toContain("Uploading videos isn't available");
  });

  it('keeps the list when a further page fails, and tries that page again when asked', () => {
    enter();
    answer([video('a', 28)], 'next-1');
    const complete = scroll();
    refuse(500);
    expect(complete).toHaveBeenCalled();
    expect(names()).toEqual(['Lift a']);
    expect(el().querySelector('[role="alert"]')!.textContent).toContain("Couldn't load more videos");

    tryAgain()[0].click();
    fixture.detectChanges();
    expect(videos.list.calls.mostRecent().args).toEqual(['next-1']);
    answer([video('b', 27)]);
    expect(names()).toEqual(['Lift a', 'Lift b']);
    expect(el().querySelector('[role="alert"]')).toBeNull();
  });

  it('looks for new videos on every visit, with the list still on screen', () => {
    enter();
    answer([video('a', 27)]);
    enter();
    expect(spinner()).toBeNull();
    expect(names()).toEqual(['Lift a']);
    answer([video('b', 28), video('a', 27)]);
    expect(names()).toEqual(['Lift b', 'Lift a']);
  });

  it('starts from the first page again on a visit, without a page still on its way', () => {
    enter();
    answer([video('a', 27)], 'next-1');
    const complete = scroll();
    const late = requests[1];
    enter();
    expect(late.observed).toBeFalse();
    expect(complete).toHaveBeenCalled();
    answer([video('b', 28)], 'next-2');
    expect(names()).toEqual(['Lift b']);
    scroll();
    expect(videos.list.calls.mostRecent().args).toEqual(['next-2']);
  });

  it('keeps the list on a visit without a connection, and says so', () => {
    enter();
    answer([video('a', 27)]);
    enter();
    refuse(0);
    expect(names()).toEqual(['Lift a']);
    expect(el().querySelector('[role="alert"]')!.textContent).toContain("You're offline");
    tryAgain()[0].click();
    answer([video('a', 27)]);
    expect(el().querySelector('[role="alert"]')).toBeNull();
  });

  it("never shows one user's videos to the next one", () => {
    enter();
    answer([video('a', 27)]);
    TestBed.inject(AuthService).setSession(fakeToken('CLIENT', { id: 'u2' }));
    enter();
    expect(rows()).toEqual([]);
    expect(spinner()).not.toBeNull();
  });

  it('plays the video that was tapped', () => {
    enter();
    const second = video('b', 27);
    answer([video('a', 28), second]);
    rows()[1].click();
    expect(player.open).toHaveBeenCalledOnceWith(second);
    expect(requests.length).toBe(1);
  });

  it('drops a video that turned out to be deleted', async () => {
    player.open.and.resolveTo({ gone: true });
    enter();
    answer([video('a', 28), video('b', 27)]);
    rows()[0].click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(names()).toEqual(['Lift b']);
  });

  it('has no control for what this version leaves out', () => {
    enter();
    answer([video('a', 28)]);
    expect(el().querySelectorAll('button, ion-button, ion-segment, a').length).toBe(1);
    expect(el().textContent).not.toMatch(/delete|filter|analys/i);
  });
});
