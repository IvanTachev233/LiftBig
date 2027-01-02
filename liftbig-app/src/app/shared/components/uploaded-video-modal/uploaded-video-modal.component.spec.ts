import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { signal } from '@angular/core';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { ModalController } from '@ionic/angular';
import { EMPTY, Subject } from 'rxjs';
import { AuthService } from '../../../core/auth.service';
import { fakeToken } from '../../../core/auth.testing';
import { OUTBOX_PLATFORM, OutboxService } from '../../../core/outbox.service';
import { FakeOutboxPlatform } from '../../../core/outbox.testing';
import { SetClip, SetClipsService } from '../../../core/set-clips.service';
import { VIDEO_COPIES } from '../../../core/video-copies';
import { FakeVideoCopies } from '../../../core/video-copies.testing';
import { VIDEO_STILLS } from '../../../core/video-stills';
import { FakeVideoStills } from '../../../core/video-stills.testing';
import { PlaybackLink, UploadedVideo, VideosService } from '../../../core/videos.service';
import { VideoDeletionService } from '../../video-deletion.service';
import { pictureFile } from '../video-player/video-pictures.testing';
import { VideoPlayerComponent } from '../video-player/video-player.component';
import { UploadedVideoModalComponent } from './uploaded-video-modal.component';

const VIDEO: UploadedVideo = {
  id: 'v1',
  exerciseName: 'Snatch',
  weight: 75,
  reps: 2,
  recordedAt: new Date(2026, 11, 27, 18, 42).toISOString(),
};

describe('UploadedVideoModalComponent', () => {
  let fixture: ComponentFixture<UploadedVideoModalComponent>;
  let modals: jasmine.SpyObj<ModalController>;
  let videos: jasmine.SpyObj<VideosService>;
  /** One per request for a link, in order */
  let links: Subject<PlaybackLink>[];
  let deletion: jasmine.SpyObj<VideoDeletionService>;
  let stills: FakeVideoStills;
  let copies: FakeVideoCopies;
  const clips = signal<Partial<SetClip>[]>([]);

  const el = () => fixture.nativeElement as HTMLElement;
  const video = () => el().querySelector('video');
  const alert = () => el().querySelector('[role="alert"]')?.textContent?.trim() ?? null;
  const spinner = () => el().querySelector('[role="progressbar"]');
  const player = () => fixture.debugElement.query(By.directive(VideoPlayerComponent));
  const deleteButton = () => el().querySelector<HTMLButtonElement>('button.delete');
  const button = (text: string) =>
    Array.from(el().querySelectorAll<HTMLElement>('ion-button')).find((b) => b.textContent?.trim() === text);

  const answer = (letter: string) => {
    links[links.length - 1].next({ url: `data:video/mp4;base64,${letter}`, expiresAt: '2026-12-29T18:15:00.000Z' });
    fixture.detectChanges();
  };
  const refuse = (status: number, code?: string) => {
    links[links.length - 1].error(new HttpErrorResponse({ status, error: { code } }));
    fixture.detectChanges();
  };
  const breakOff = (progressed: boolean) => {
    (player().componentInstance as VideoPlayerComponent).failed.emit({ progressed });
    fixture.detectChanges();
  };

  const open = (video: UploadedVideo = VIDEO, onGone?: () => void, fileUrl?: string | null) => {
    fixture = TestBed.createComponent(UploadedVideoModalComponent);
    // As Ionic hands over componentProps
    Object.assign(fixture.componentInstance, { video, onGone, fileUrl });
    fixture.detectChanges();
  };

  /** A day in the year of the video, as dates of another year also show theirs */
  const inTheSameYear = () => jasmine.clock().install().mockDate(new Date(2026, 11, 29, 12, 0));

  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };

  beforeEach(() => {
    links = [];
    clips.set([]);
    stills = new FakeVideoStills();
    copies = new FakeVideoCopies();
    copies.available = false;
    deletion = jasmine.createSpyObj<VideoDeletionService>('VideoDeletionService', ['delete']);
    deletion.delete.and.resolveTo(true);
    modals = jasmine.createSpyObj<ModalController>('ModalController', ['dismiss']);
    modals.dismiss.and.resolveTo(true);
    videos = jasmine.createSpyObj<VideosService>('VideosService', ['playback']);
    videos.playback.and.callFake(() => {
      links.push(new Subject());
      return links[links.length - 1];
    });
    TestBed.configureTestingModule({
      imports: [UploadedVideoModalComponent],
      providers: [
        provideHttpClient(),
        { provide: VideosService, useValue: videos },
        { provide: OUTBOX_PLATFORM, useValue: new FakeOutboxPlatform() },
        { provide: VideoDeletionService, useValue: deletion },
        { provide: SetClipsService, useValue: { mine: clips, dropped$: EMPTY } },
        { provide: VIDEO_STILLS, useValue: stills },
        { provide: VIDEO_COPIES, useValue: copies },
      ],
    });
    TestBed.overrideComponent(UploadedVideoModalComponent, {
      add: { providers: [{ provide: ModalController, useValue: modals }] },
    });
    TestBed.inject(AuthService).setSession(fakeToken('CLIENT', { id: 'u1' }));
  });

  afterEach(() => jasmine.clock().uninstall());

  it('asks for a link when it opens and plays it, with the details under the picture', () => {
    inTheSameYear();
    open();
    expect(videos.playback).toHaveBeenCalledOnceWith('v1');
    expect(spinner()!.getAttribute('aria-label')).toBe('Loading video');
    expect(video()).toBeNull();

    answer('AAAA');
    expect(spinner()).toBeNull();
    expect(video()!.getAttribute('src')).toBe('data:video/mp4;base64,AAAA');
    expect(video()!.getAttribute('aria-label')).toBe('Snatch, 75 kg × 2, Sun 27 Dec');
    expect(el().querySelector('h1')!.textContent).toContain('Snatch');
    expect(el().querySelector('.details')!.textContent).toMatch(/75 kg × 2\s*Sun 27 Dec/);
  });

  it('shows when the video was filmed if it has no exercise, weight or reps', () => {
    inTheSameYear();
    open({ ...VIDEO, exerciseName: null, weight: null, reps: null });
    expect(el().querySelector('h1')!.textContent).toContain('Filmed Sun 27 Dec, 18:42');
    expect(el().textContent).not.toContain('null');
  });

  it('gets a new link when the old one runs out while it is open, again and again', () => {
    open();
    answer('AAAA');
    const element = video();
    for (const letter of ['BBBB', 'CCCC', 'DDDD']) {
      breakOff(true);
      expect(alert()).toBeNull();
      expect(spinner()).not.toBeNull();
      answer(letter);
      expect(video()!.getAttribute('src')).toBe(`data:video/mp4;base64,${letter}`);
    }
    expect(links.length).toBe(4);
    // The same element, so it knows its place and its sound
    expect(video()).toBe(element);
  });

  it('loads again when the new link is the same as the old one', () => {
    open();
    answer('AAAA');
    const load = spyOn(video()!, 'load');
    breakOff(false);
    answer('AAAA');
    expect(load).toHaveBeenCalled();
  });

  it("says so when the video can't be played, after one more link", () => {
    open();
    answer('AAAA');
    breakOff(false);
    expect(alert()).toBeNull();
    answer('BBBB');
    breakOff(false);
    expect(alert()).toBe("This video can't be played.");
    expect(links.length).toBe(2);

    button('Try again')!.click();
    fixture.detectChanges();
    expect(links.length).toBe(3);
    expect(alert()).toBeNull();
  });

  for (const [status, message] of [
    [0, "You're offline. This video is not on this phone, so it plays once you're back online."],
    // A gateway's page, not the API's word that the video is gone
    [404, "Couldn't open this video."],
    [409, "This video isn't ready to play yet. Try again in a moment."],
    [500, "Couldn't open this video."],
    [503, "Couldn't open this video."],
  ] as const) {
    it(`explains a ${status} and tries again when asked`, () => {
      open();
      refuse(status);
      expect(alert()).toBe(message);
      expect(spinner()).toBeNull();
      expect(video()).toBeNull();

      button('Try again')!.click();
      fixture.detectChanges();
      expect(alert()).toBeNull();
      answer('AAAA');
      expect(video()).not.toBeNull();
    });
  }

  it('goes on after losing the connection while playing', () => {
    open();
    answer('AAAA');
    const element = video();
    breakOff(true);
    refuse(0);
    expect(alert()).toContain("You're offline");
    button('Try again')!.click();
    fixture.detectChanges();
    answer('BBBB');
    expect(video()).toBe(element);
    expect(alert()).toBeNull();
  });

  it('says that a video is gone, and tells who opened it', () => {
    const onGone = jasmine.createSpy('onGone');
    open(VIDEO, onGone);
    refuse(404, 'VIDEO_NOT_FOUND');
    expect(alert()).toBe('This video was deleted.');
    expect(button('Try again')).toBeUndefined();
    expect(onGone).toHaveBeenCalledTimes(1);
  });

  it('closes with its button, and drops a link that is still on its way', () => {
    open();
    el().querySelector<HTMLElement>('ion-button[aria-label="Close"]')!.click();
    expect(modals.dismiss).toHaveBeenCalledOnceWith(undefined, 'cancel');
    fixture.destroy();
    expect(links[0].observed).toBeFalse();
  });

  describe('a video on this phone', () => {
    const FILE = 'data:video/mp4;base64,AAAA';

    it('plays from its file, without asking for a link', () => {
      clips.set([{ videoId: 'v1', setId: 's1', file: 'a.mp4' }]);
      open(VIDEO, undefined, FILE);
      expect(videos.playback).not.toHaveBeenCalled();
      expect(video()!.getAttribute('src')).toBe(FILE);
      expect(el().querySelector('app-video-place')!.textContent).toContain('On this phone');
    });

    for (const [what, fileUrl] of [
      ["can't be read", null],
      ['is broken', FILE],
    ] as const) {
      it(`says so when its file ${what}, and can still be deleted`, () => {
        clips.set([{ videoId: 'v1', setId: 's1', file: 'a.mp4' }]);
        open(VIDEO, undefined, fileUrl);
        if (fileUrl) breakOff(false);
        expect(alert()).toBe("This video can't be played.");
        expect(button('Try again')).toBeUndefined();
        expect(deleteButton()).not.toBeNull();
        expect(videos.playback).not.toHaveBeenCalled();
      });
    }

    it('goes on from the API once its upload has ended and the file is gone', () => {
      clips.set([{ videoId: 'v1', setId: 's1', file: 'a.mp4' }]);
      open(VIDEO, undefined, FILE);
      clips.set([]);
      breakOff(true);
      answer('BBBB');
      expect(video()!.getAttribute('src')).toBe('data:video/mp4;base64,BBBB');
      expect(el().querySelector('app-video-place')!.textContent).toContain('Uploaded');
    });
  });

  describe('deleting', () => {
    it('closes the player and tells who opened it once the video is deleted', async () => {
      const onGone = jasmine.createSpy('onGone');
      open(VIDEO, onGone);
      answer('AAAA');
      deleteButton()!.click();
      await fixture.whenStable();
      expect(deletion.delete).toHaveBeenCalledOnceWith('v1');
      expect(onGone).toHaveBeenCalledTimes(1);
      expect(modals.dismiss).toHaveBeenCalledOnceWith(undefined, 'deleted');
    });

    it('stays open when the video was not deleted, and asks once for a double tap', async () => {
      deletion.delete.and.resolveTo(false);
      const onGone = jasmine.createSpy('onGone');
      open(VIDEO, onGone);
      deleteButton()!.click();
      deleteButton()!.click();
      await fixture.whenStable();
      expect(deletion.delete).toHaveBeenCalledTimes(1);
      expect(onGone).not.toHaveBeenCalled();
      expect(modals.dismiss).not.toHaveBeenCalled();
      deleteButton()!.click();
      expect(deletion.delete).toHaveBeenCalledTimes(2);
    });

    it('is not offered for an uploaded video without a connection, or for one that is gone', () => {
      open();
      refuse(0);
      expect(deleteButton()).toBeNull();
      button('Try again')!.click();
      answer('AAAA');
      expect(deleteButton()).not.toBeNull();
      TestBed.inject(OutboxService).online.set(false);
      fixture.detectChanges();
      expect(deleteButton()).toBeNull();
      TestBed.inject(OutboxService).online.set(true);
      breakOff(false);
      refuse(404, 'VIDEO_NOT_FOUND');
      expect(deleteButton()).toBeNull();
    });
  });

  it('keeps a still of an uploaded video from its link', async () => {
    open();
    expect(stills.make).not.toHaveBeenCalled();
    answer('AAAA');
    await new Promise((resolve) => setTimeout(resolve));
    expect(stills.make).toHaveBeenCalledOnceWith('v1', { url: 'data:video/mp4;base64,AAAA' });
  });

  it('shows the still from the start', async () => {
    stills.add('v1');
    open();
    await settle();
    expect(video()!.poster).toBe('http://localhost/stills/v1.jpg');
    expect(video()!.hasAttribute('src')).toBeFalse();
    expect(el().querySelectorAll('[role="progressbar"]').length).toBe(1);
    answer('AAAA');
    expect(video()!.poster).toBe('http://localhost/stills/v1.jpg');
  });

  describe('on a phone, which gets the whole video first', () => {
    const COPY = 'http://localhost/copies/v1.mp4';
    const src = () => video()?.getAttribute('src');
    const progress = () => el().querySelector('app-video-progress [role="progressbar"]');
    const status = () => el().querySelector('app-video-progress')?.textContent?.trim().replace(/\s+/g, ' ');
    const tell = (percent: number) => {
      copies.tell(percent);
      fixture.detectChanges();
    };
    const pictures = () => (player().componentInstance as VideoPlayerComponent).pictures();
    /** Opens it and lets the download begin */
    const begin = async () => {
      open();
      await settle();
      answer('AAAA');
    };
    /** Until the pictures were read, or could not be made */
    const played = async () => {
      for (let tries = 0; !video() && tries < 50; tries++) await settle();
    };

    beforeEach(() => (copies.available = true));

    it('shows the still and how far it is, and never plays the link', async () => {
      stills.add('v1');
      await begin();
      expect(copies.download.calls.mostRecent().args.slice(0, 2)).toEqual(['v1', 'data:video/mp4;base64,AAAA']);
      await settle();
      expect(video()).toBeNull();
      expect(el().querySelector('app-video-progress img')!.getAttribute('src')).toBe('http://localhost/stills/v1.jpg');
      tell(43);
      expect(status()).toBe('Downloading video 43%');
      expect(progress()!.getAttribute('aria-valuenow')).toBe('43');
      expect(progress()!.getAttribute('aria-label')).toBe('Downloading video');
      expect(el().querySelectorAll('[role="progressbar"]').length).toBe(1);
    });

    it('makes its pictures before the player opens', async () => {
      copies.pack = await pictureFile([0, 0.5]);
      let ready!: () => void;
      const made = new Promise<void>((resolve) => (ready = resolve));
      copies.pictures.and.callFake(async (_id, _file, onPercent) => {
        copies.tell = onPercent;
        await made;
        return copies.pack!;
      });
      await begin();
      copies.arrive(COPY);
      await settle();
      expect(copies.pictures.calls.mostRecent().args.slice(0, 2)).toEqual(['v1', undefined]);
      expect(video()).toBeNull();
      tell(60);
      expect(status()).toBe('Preparing video 60%');
      ready();
      await played();
      expect(src()).toBe(COPY);
      expect(pictures()).not.toBeNull();
      expect(progress()).toBeNull();
    });

    it('plays without pictures when they can not be made', async () => {
      await begin();
      copies.arrive(COPY);
      await played();
      expect(src()).toBe(COPY);
      expect(pictures()).toBeNull();
      expect(alert()).toBeNull();
    });

    it('needs no link once it is here, also offline', async () => {
      copies.kept.set('v1', COPY);
      copies.pack = await pictureFile([0]);
      open();
      await played();
      expect(src()).toBe(COPY);
      expect(pictures()).not.toBeNull();
      expect(videos.playback).not.toHaveBeenCalled();
    });

    it('goes on by itself with a new link after the old one ran out', async () => {
      await begin();
      tell(0);
      tell(30);
      copies.breakOff();
      await settle();
      expect(alert()).toBeNull();
      expect(links.length).toBe(2);
      expect(status()).toBe('Downloading video 30%');
      answer('BBBB');
      // Not back to 0 until the phone tells again
      expect(status()).toBe('Downloading video 30%');
      expect(copies.download.calls.mostRecent().args[1]).toBe('data:video/mp4;base64,BBBB');
      copies.arrive(COPY);
      await played();
      expect(src()).toBe(COPY);
    });

    it('says so when the download stops, and goes on when asked', async () => {
      await begin();
      tell(30);
      copies.breakOff();
      await settle();
      expect(links.length).toBe(1);
      expect(alert()).toBe('The download stopped. Try again to go on from where it was.');
      expect(video()).toBeNull();
      button('Try again')!.click();
      answer('BBBB');
      expect(alert()).toBeNull();
      expect(copies.download).toHaveBeenCalledTimes(2);
    });

    it('says that there is no connection when that is why it stopped', async () => {
      await begin();
      TestBed.inject(OutboxService).online.set(false);
      copies.breakOff();
      await settle();
      expect(alert()).toContain("You're offline");
    });

    it('says so when the phone is full, and plays no link instead', async () => {
      await begin();
      copies.breakOff('NO_ROOM');
      await settle();
      expect(alert()).toBe(
        "There isn't enough free space on this phone for this video. Free up some space, then try again.",
      );
      expect(video()).toBeNull();
      expect(button('Try again')).toBeDefined();
    });

    it('gets it again when it does not play, e.g. because Android cleared it, but only once', async () => {
      copies.kept.set('v1', COPY);
      open();
      await played();
      const element = video();
      breakOff(false);
      expect(alert()).toBeNull();
      // So nothing of the old one is used
      expect(copies.remove).toHaveBeenCalledOnceWith('v1');
      answer('AAAA');
      copies.arrive(`${COPY}?2`);
      await settle();
      await settle();
      expect(src()).toBe(`${COPY}?2`);
      // The same element, so it knows its place and its sound
      expect(video()).toBe(element);
      breakOff(false);
      expect(alert()).toContain("can't be played");
      expect(links.length).toBe(1);

      button('Try again')!.click();
      expect(copies.remove).toHaveBeenCalledTimes(2);
      expect(links.length).toBe(2);
    });

    it('tells the phone when the user leaves, from which its day is counted', async () => {
      copies.kept.set('v1', COPY);
      open();
      await played();
      expect(copies.stop).not.toHaveBeenCalled();
      fixture.destroy();
      expect(copies.stop).toHaveBeenCalledOnceWith('v1');
    });

    it('shows that something happens before the phone tells how far it is', () => {
      open();
      expect(el().querySelector('app-video-progress ion-spinner')!.getAttribute('aria-label')).toBe('Loading video');
      expect(el().querySelectorAll('[role="progressbar"]').length).toBe(1);
    });

    for (const deleted of [true, false]) {
      it(`${deleted ? 'opens no player for' : 'goes on with'} a video that ${deleted ? 'is' : 'was not'} deleted meanwhile`, async () => {
        let answered!: (deleted: boolean) => void;
        deletion.delete.and.returnValue(new Promise((resolve) => (answered = resolve)));
        copies.kept.set('v1', COPY);
        open();
        deleteButton()!.click();
        for (let i = 0; i < 5; i++) await settle();
        expect(video()).toBeNull();
        answered(deleted);
        for (let i = 0; i < 5; i++) await settle();
        expect(src()).toBe(deleted ? undefined : COPY);
      });
    }

    it('asks for no new link when the video is deleted during its download', async () => {
      let answered!: (deleted: boolean) => void;
      deletion.delete.and.returnValue(new Promise((resolve) => (answered = resolve)));
      await begin();
      tell(0);
      tell(30);
      deleteButton()!.click();
      copies.breakOff();
      await settle();
      answered(true);
      await settle();
      await settle();
      expect(links.length).toBe(1);
      expect(alert()).toBeNull();
    });

    it('stops the download when the player closes', async () => {
      await begin();
      fixture.destroy();
      expect(copies.stop).toHaveBeenCalledOnceWith('v1');
      copies.breakOff();
      await new Promise((resolve) => setTimeout(resolve));
      expect(links.length).toBe(1);
    });

    it('asks for nothing when the player closed before it knew', async () => {
      open();
      fixture.destroy();
      await new Promise((resolve) => setTimeout(resolve));
      expect(videos.playback).not.toHaveBeenCalled();
    });

    it('also makes pictures of a video that is only on this phone', async () => {
      clips.set([{ videoId: 'v1', setId: 's1', file: 'a.mp4' }]);
      copies.pack = await pictureFile([0]);
      open(VIDEO, undefined, 'data:video/mp4;base64,AAAA');
      await played();
      expect(copies.pictures.calls.mostRecent().args.slice(0, 2)).toEqual(['v1', 'a.mp4']);
      expect(src()).toBe('data:video/mp4;base64,AAAA');
      expect(pictures()).not.toBeNull();
      expect(videos.playback).not.toHaveBeenCalled();
    });
  });

  it('says nothing of an analysis', () => {
    open();
    answer('AAAA');
    expect(el().textContent).not.toMatch(/analys/i);
  });
});
