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

  it('asks for a link when it opens and plays it, with the details under the picture', () => {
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

  describe('a copy on the phone', () => {
    const src = () => video()?.getAttribute('src');

    beforeEach(() => (copies.available = true));

    it('is played without asking for a link, also offline', async () => {
      copies.kept.set('v1', 'http://localhost/copies/v1.mp4');
      open();
      await settle();
      expect(src()).toBe('http://localhost/copies/v1.mp4');
      expect(videos.playback).not.toHaveBeenCalled();
    });

    it('is made while the link plays, and takes over from it', async () => {
      open();
      await settle();
      answer('AAAA');
      expect(copies.download).toHaveBeenCalledOnceWith('v1', 'data:video/mp4;base64,AAAA');
      const element = video();
      copies.arrive('http://localhost/copies/v1.mp4');
      await settle();
      expect(src()).toBe('http://localhost/copies/v1.mp4');
      expect(video()).toBe(element);
    });

    it('leaves the link playing when it breaks off, and goes on with the next link', async () => {
      open();
      await settle();
      answer('AAAA');
      copies.breakOff();
      await settle();
      expect(src()).toBe('data:video/mp4;base64,AAAA');
      expect(alert()).toBeNull();
      breakOff(true);
      answer('BBBB');
      expect(copies.download).toHaveBeenCalledTimes(2);
    });

    it('is only asked for once while it is on its way', async () => {
      open();
      await settle();
      answer('AAAA');
      breakOff(true);
      answer('BBBB');
      expect(copies.download).toHaveBeenCalledTimes(1);
    });

    it('is given up for a link when it does not play, e.g. because Android cleared it', async () => {
      copies.kept.set('v1', 'http://localhost/copies/v1.mp4');
      open();
      await settle();
      breakOff(false);
      expect(alert()).toBeNull();
      answer('AAAA');
      expect(src()).toBe('data:video/mp4;base64,AAAA');
      expect(copies.download).not.toHaveBeenCalled();
      // So the next time gets a new one
      expect(copies.remove).toHaveBeenCalledOnceWith('v1');
      breakOff(false);
      answer('BBBB');
      breakOff(false);
      expect(alert()).toContain("can't be played");
    });

    it('is no longer waited for when the player closes', async () => {
      open();
      await settle();
      answer('AAAA');
      fixture.destroy();
      expect(copies.stop).toHaveBeenCalledOnceWith('v1');
      copies.breakOff();
      await settle();
    });

    it('asks for nothing when the player closed before it knew', async () => {
      open();
      fixture.destroy();
      await new Promise((resolve) => setTimeout(resolve));
      expect(videos.playback).not.toHaveBeenCalled();
    });
  });

  it('says nothing of an analysis', () => {
    open();
    answer('AAAA');
    expect(el().textContent).not.toMatch(/analys/i);
  });
});
