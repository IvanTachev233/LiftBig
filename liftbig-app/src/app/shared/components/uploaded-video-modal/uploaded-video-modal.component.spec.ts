import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { HttpErrorResponse } from '@angular/common/http';
import { ModalController } from '@ionic/angular';
import { Subject } from 'rxjs';
import { PlaybackLink, UploadedVideo, VideosService } from '../../../core/videos.service';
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

  const el = () => fixture.nativeElement as HTMLElement;
  const video = () => el().querySelector('video');
  const alert = () => el().querySelector('[role="alert"]')?.textContent?.trim() ?? null;
  const spinner = () => el().querySelector('[role="progressbar"]');
  const player = () => fixture.debugElement.query(By.directive(VideoPlayerComponent));
  const button = (text: string) =>
    Array.from(el().querySelectorAll<HTMLElement>('ion-button')).find((b) => b.textContent?.trim() === text);

  const answer = (letter: string) => {
    links[links.length - 1].next({ url: `data:video/mp4;base64,${letter}`, expiresAt: '2026-12-29T18:15:00.000Z' });
    fixture.detectChanges();
  };
  const refuse = (status: number) => {
    links[links.length - 1].error(new HttpErrorResponse({ status }));
    fixture.detectChanges();
  };
  const breakOff = (progressed: boolean) => {
    (player().componentInstance as VideoPlayerComponent).failed.emit({ progressed });
    fixture.detectChanges();
  };

  const open = (video: UploadedVideo = VIDEO, onGone?: () => void) => {
    fixture = TestBed.createComponent(UploadedVideoModalComponent);
    // As Ionic hands over componentProps
    Object.assign(fixture.componentInstance, { video, onGone });
    fixture.detectChanges();
  };

  beforeEach(() => {
    links = [];
    modals = jasmine.createSpyObj<ModalController>('ModalController', ['dismiss']);
    modals.dismiss.and.resolveTo(true);
    videos = jasmine.createSpyObj<VideosService>('VideosService', ['playback']);
    videos.playback.and.callFake(() => {
      links.push(new Subject());
      return links[links.length - 1];
    });
    TestBed.configureTestingModule({
      imports: [UploadedVideoModalComponent],
      providers: [{ provide: VideosService, useValue: videos }],
    });
    TestBed.overrideComponent(UploadedVideoModalComponent, {
      add: { providers: [{ provide: ModalController, useValue: modals }] },
    });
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
    [0, "You're offline. This video plays once you're back online."],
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
    refuse(404);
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

  it('offers nothing that this version does not have', () => {
    open();
    answer('AAAA');
    expect(el().textContent).not.toMatch(/delete|analys/i);
  });
});
