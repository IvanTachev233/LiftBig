import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { Subject } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { fakeToken } from '../../core/auth.testing';
import { OUTBOX_PLATFORM, OutboxService } from '../../core/outbox.service';
import { FakeOutboxPlatform } from '../../core/outbox.testing';
import { ReadCacheService } from '../../core/read-cache.service';
import { SetClipsService } from '../../core/set-clips.service';
import { SET_RECORDER } from '../../core/set-recorder';
import { FakeSetRecorder, recording } from '../../core/set-recorder.testing';
import { SetUploadsService } from '../../core/set-uploads.service';
import { VIDEO_STILLS } from '../../core/video-stills';
import { VideoStillsService } from '../../core/video-stills.service';
import { FakeVideoStills } from '../../core/video-stills.testing';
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
  let platform: FakeOutboxPlatform;
  let recorder: FakeSetRecorder;
  let stills: FakeVideoStills;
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

  const places = () => rows().map((r) => r.querySelector('app-video-place')!.textContent!.trim());
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };
  /** Films a set on the given day of December; gives the video's id */
  const film = async (setId: string, day: number, hour = 12) => {
    recorder.next = recording({ file: `${setId}.mp4`, recordedAt: new Date(2026, 11, day, hour).toISOString() });
    const clips = TestBed.inject(SetClipsService);
    await clips.film({ setId, workoutId: 'w1', exerciseName: `Set ${setId}`, weight: 60, reps: 5 });
    await settle();
    return clips.forSet(setId)!.videoId!;
  };
  const online = (connected: boolean) => {
    TestBed.inject(OutboxService).online.set(connected);
    fixture.detectChanges();
  };
  const note = () => el().querySelector('.note')?.textContent?.trim() ?? null;
  const arrives = (v: UploadedVideo) => {
    (TestBed.inject(SetUploadsService) as unknown as { arrivals: Subject<UploadedVideo> }).arrivals.next(v);
    fixture.detectChanges();
  };

  beforeEach(async () => {
    requests = [];
    platform = new FakeOutboxPlatform();
    recorder = new FakeSetRecorder();
    stills = new FakeVideoStills();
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
        { provide: OUTBOX_PLATFORM, useValue: platform },
        { provide: SET_RECORDER, useValue: recorder },
        { provide: VIDEO_STILLS, useValue: stills },
      ],
    });
    TestBed.inject(AuthService).setSession(fakeToken('CLIENT', { id: 'u1' }));
    await TestBed.inject(ReadCacheService).start();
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
    expect(rows()[0].getAttribute('aria-label')).toBe('Play video: Clean and Jerk, 92.5 kg × 1, Mon 28 Dec, Uploaded');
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
    expect(rows()[0].querySelector('.video-name')!.textContent!.trim()).toBe('Filmed Mon 28 Dec, 18:42');
    expect(rows()[0].querySelector('.video-figures')).toBeNull();
    expect(rows()[0].getAttribute('aria-label')).toBe('Play video: Filmed Mon 28 Dec, 18:42, Uploaded');
  });

  it('says so when there are no videos', () => {
    enter();
    answer([]);
    expect(el().querySelector('.empty-state[role="status"]')!.textContent).toContain('No videos yet');
    expect(tryAgain()).toEqual([]);
  });

  for (const [status, message] of [
    [0, "You're offline"],
    [500, "Couldn't load your uploaded videos"],
  ] as const) {
    it(`explains a first page that fails with ${status} and tries again when asked`, () => {
      const text = () => el().querySelector('.note, .problem')?.textContent ?? null;
      enter();
      refuse(status);
      expect(spinner()).toBeNull();
      expect(text()).toContain(message);
      expect(el().querySelector('.empty-state')).toBeNull();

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
    expect(el().querySelector('.empty-state[role="status"]')!.textContent).toContain("Uploading videos isn't available");
    expect(tryAgain()).toEqual([]);
  });

  it('shows the list on the next visit once the user can upload', () => {
    enter();
    refuse(403);
    enter();
    answer([video('a', 28)]);
    expect(names()).toEqual(['Lift a']);
    expect(el().querySelector('.empty-state[role="status"]')).toBeNull();
  });

  it('takes the list away when the user can no longer upload', () => {
    enter();
    answer([video('a', 28)], 'next-1');
    scroll();
    refuse(403);
    expect(rows()).toEqual([]);
    expect(scroller()).toBeNull();
    expect(el().querySelector('.empty-state[role="status"]')!.textContent).toContain("Uploading videos isn't available");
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
    expect(note()).toContain("You're offline. Videos on this phone still play.");
    tryAgain()[0].click();
    answer([video('a', 27)]);
    expect(note()).toBeNull();
  });

  it("never shows one user's videos to the next one", () => {
    enter();
    answer([video('a', 27)]);
    TestBed.inject(AuthService).setSession(fakeToken('CLIENT', { id: 'u2' }));
    enter();
    expect(rows()).toEqual([]);
    expect(spinner()).not.toBeNull();
  });

  it("never shows a video that arrived for one user among the next one's stored videos", async () => {
    enter();
    answer([]);
    arrives(video('of-u1', 28));
    TestBed.inject(AuthService).setSession(fakeToken('CLIENT', { id: 'u2' }));
    enter();
    answer([video('of-u2', 27)]);
    TestBed.inject(AuthService).setSession(fakeToken('CLIENT', { id: 'u1' }));
    enter();
    answer([video('of-u1', 28)]);
    arrives(video('new-of-u1', 29));
    TestBed.inject(AuthService).setSession(fakeToken('CLIENT', { id: 'u2' }));
    enter();
    expect(names()).toEqual(['Lift of-u2']);
  });

  it('moves the focus to the next video, then to the last one, when one is deleted', async () => {
    document.body.appendChild(fixture.nativeElement);
    player.open.and.resolveTo({ gone: true });
    enter();
    answer([video('a', 28), video('b', 27), video('c', 26)]);
    for (const [tapped, focused] of [[1, 'Lift c'], [1, 'Lift a']] as const) {
      rows()[tapped].click();
      await settle();
      await settle();
      expect(document.activeElement?.querySelector('.video-name')?.textContent?.trim()).toBe(focused);
    }
  });

  it('plays the video that was tapped', () => {
    enter();
    const second = video('b', 27);
    answer([video('a', 28), second]);
    rows()[1].click();
    expect(player.open).toHaveBeenCalledOnceWith(second, undefined);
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

  describe('videos on this phone', () => {
    it('are listed with the uploaded ones by when they were filmed, each with its place', async () => {
      await film('s1', 29);
      await film('s2', 26);
      enter();
      answer([video('a', 28), video('b', 25)]);
      expect(names()).toEqual(['Set s1', 'Lift a', 'Set s2', 'Lift b']);
      expect(places()).toEqual(['On this phone', 'Uploaded', 'On this phone', 'Uploaded']);
      expect(rows()[0].getAttribute('aria-label')).toBe('Play video: Set s1, 60 kg × 5, Tue 29 Dec, On this phone');
    });

    it('are there at once, before the uploaded ones have come', async () => {
      await film('s1', 29);
      enter();
      expect(names()).toEqual(['Set s1']);
      expect(spinner()).not.toBeNull();
      answer([]);
      expect(names()).toEqual(['Set s1']);
      expect(spinner()).toBeNull();
    });

    it('wait for the page they belong to, so rows never push in above them', async () => {
      await film('s1', 20);
      enter();
      answer([video('a', 28)], 'next-1');
      expect(names()).toEqual(['Lift a']);
      scroll();
      answer([video('b', 22)]);
      expect(names()).toEqual(['Lift a', 'Lift b', 'Set s1']);
    });

    it('show also when older pages fail to load', async () => {
      await film('s1', 20);
      enter();
      answer([video('a', 28)], 'next-1');
      scroll();
      refuse(500);
      expect(names()).toEqual(['Lift a', 'Set s1']);
    });

    it('show without the vision flag too, with no word about uploading', async () => {
      await film('s1', 29);
      enter();
      refuse(403);
      expect(names()).toEqual(['Set s1']);
      expect(el().querySelector('.empty-state')).toBeNull();
      expect(el().textContent).not.toContain("isn't available");
    });

    it('are listed once when the API has them already', async () => {
      const id = await film('s1', 28);
      enter();
      answer([video(id, 28), video('a', 27)]);
      expect(names()).toEqual(['Set s1', 'Lift a']);
    });

    it('play from the phone', async () => {
      const id = await film('s1', 29);
      enter();
      answer([]);
      rows()[0].click();
      await settle();
      const [opened, fileUrl] = player.open.calls.mostRecent().args;
      expect(opened.id).toBe(id);
      expect(fileUrl).toBe('http://localhost/clips/s1.mp4');
    });

    it('open with the word that the file is missing when it cannot be read', async () => {
      await film('s1', 29);
      enter();
      answer([]);
      recorder.files.clear();
      rows()[0].click();
      await settle();
      expect(player.open.calls.mostRecent().args[1]).toBeNull();
    });
  });

  describe('without a connection', () => {
    it('keeps the uploaded videos of the last visit after a restart, says what plays, and loads by itself once back', async () => {
      enter();
      answer([video('a', 28)]);
      await film('s1', 29);
      fixture.destroy();
      fixture = TestBed.createComponent(GalleryPage);
      fixture.componentInstance.now = () => new Date(2026, 11, 29, 20, 0);
      online(false);
      enter();
      expect(spinner()).toBeNull();
      expect(names()).toEqual(['Set s1', 'Lift a']);
      refuse(0);
      expect(names()).toEqual(['Set s1', 'Lift a']);
      expect(places()).toEqual(['On this phone', 'Uploaded · needs internet']);
      expect(note()).toContain("You're offline. Videos on this phone still play.");
      expect(tryAgain()).toEqual([]);

      const before = requests.length;
      online(true);
      expect(requests.length).toBe(before + 1);
      answer([video('b', 28), video('a', 27)]);
      expect(note()).toBeNull();
      expect(names()).toEqual(['Set s1', 'Lift b', 'Lift a']);
    });

    it('has its place for the note from the start, so a screen reader hears it', () => {
      enter();
      const region = el().querySelector('.offline')!;
      expect(region.getAttribute('role')).toBe('status');
      expect(region.textContent!.trim()).toBe('');
      online(false);
      expect(el().querySelector('.offline')).toBe(region);
      expect(region.textContent).toContain("You're offline");
    });

    it("doesn't claim that there are no videos", () => {
      online(false);
      enter();
      refuse(0);
      expect(note()).toContain("You're offline");
      expect(el().querySelector('.empty-state')).toBeNull();
    });
  });

  describe('a video that arrives', () => {
    it('while the list is open is added, once', () => {
      enter();
      answer([video('a', 27)]);
      arrives(video('b', 28));
      arrives(video('b', 28));
      expect(names()).toEqual(['Lift b', 'Lift a']);
    });

    it('is listed once when a later page has it too', () => {
      enter();
      answer([video('a', 27)], 'next-1');
      arrives(video('old', 20));
      scroll();
      answer([video('b', 22), video('old', 20)]);
      expect(names()).toEqual(['Lift a', 'Lift b', 'Lift old']);
    });

    it('while the first page is on its way is not lost when that page lacks it', () => {
      enter();
      arrives(video('b', 28));
      answer([video('a', 27)]);
      expect(names()).toEqual(['Lift b', 'Lift a']);
    });
  });

  it('forgets that a set has an uploaded video once a full list lacks it, e.g. deleted on another phone', async () => {
    const uploads = TestBed.inject(SetUploadsService);
    const ids = spyOn(uploads, 'uploadedIds').and.returnValue(['a', 'gone']);
    const forget = spyOn(uploads, 'forgetVideo').and.resolveTo();
    enter();
    // Only a full list says what is gone
    answer([video('a', 28)], 'next-1');
    expect(forget).not.toHaveBeenCalled();
    enter();
    // Arrived after this list was asked for
    ids.and.returnValue(['a', 'gone', 'new']);
    answer([video('a', 28)]);
    expect(forget).toHaveBeenCalledOnceWith('gone');
  });

  it('forgets nothing when the first page is the stored one, which can lack a newer video', async () => {
    enter();
    answer([video('a', 28)], 'next-1');
    const uploads = TestBed.inject(SetUploadsService);
    spyOn(uploads, 'uploadedIds').and.returnValue(['new']);
    const forget = spyOn(uploads, 'forgetVideo').and.resolveTo();
    const keepOnly = spyOn(TestBed.inject(VideoStillsService), 'keepOnly').and.resolveTo();
    enter();
    requests[requests.length - 1].error(new HttpErrorResponse({ status: 503 }));
    fixture.detectChanges();
    scroll();
    answer([video('b', 27)]);
    expect(names()).toEqual(['Lift a', 'Lift b']);
    expect(forget).not.toHaveBeenCalled();
    expect(keepOnly).not.toHaveBeenCalled();
  });

  it("leaves the next user's pictures alone when the last page comes after a sign-out", () => {
    const keepOnly = spyOn(TestBed.inject(VideoStillsService), 'keepOnly').and.resolveTo();
    enter();
    answer([video('a', 28)], 'next-1');
    scroll();
    TestBed.inject(AuthService).setSession(fakeToken('CLIENT', { id: 'u2' }));
    answer([video('b', 27)]);
    expect(keepOnly).not.toHaveBeenCalled();
  });

  describe('stills', () => {
    const images = () => rows().map((r) => r.querySelector('img')?.getAttribute('src') ?? null);

    it('are made of videos on this phone and shown for those that have one, else an icon', async () => {
      const id = await film('s1', 29);
      stills.add('a');
      enter();
      answer([video('a', 28), video('b', 27)]);
      await settle();
      expect(images()).toEqual([`http://localhost/stills/${id}.jpg`, 'http://localhost/stills/a.jpg', null]);
      expect(rows()[2].querySelector('.video-tile ion-icon')).not.toBeNull();
      expect(stills.make).toHaveBeenCalledOnceWith(id, { file: 's1.mp4' });
    });

    it('fall back to the icon when the picture cannot be made', async () => {
      stills.make.and.rejectWith({ code: 'UNREADABLE' });
      await film('s1', 29);
      enter();
      answer([]);
      await settle();
      expect(images()).toEqual([null]);
    });

    it('are deleted once their video is gone, e.g. deleted on another phone', async () => {
      await film('s1', 29);
      enter();
      answer([]);
      await settle();
      expect(stills.ids().length).toBe(1);
      platform.data.set('video-stills.u1', JSON.stringify([...stills.ids(), 'old']));
      stills.add('old');
      enter();
      answer([]);
      await settle();
      expect(stills.ids()).not.toContain('old');
      expect(stills.ids().length).toBe(1);
    });
  });

  it('says nothing of an analysis, and has no control but its rows', () => {
    enter();
    answer([video('a', 28)]);
    expect(el().querySelectorAll('button, ion-button, ion-segment, a').length).toBe(1);
    expect(el().textContent).not.toMatch(/filter|analys/i);
  });
});
