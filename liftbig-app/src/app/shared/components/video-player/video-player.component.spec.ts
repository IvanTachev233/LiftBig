import { ComponentFixture, TestBed } from '@angular/core/testing';
import { VideoPlayerComponent } from './video-player.component';

describe('VideoPlayerComponent', () => {
  let fixture: ComponentFixture<VideoPlayerComponent>;
  let failures: { progressed: boolean }[];
  const video = () => fixture.nativeElement.querySelector('video') as HTMLVideoElement;
  const fire = (...types: string[]) => types.forEach((type) => video().dispatchEvent(new Event(type)));
  /** The element's place and whether it is paused, which only a real file would move */
  const at = (currentTime: number, paused: boolean) => {
    Object.defineProperty(video(), 'currentTime', { value: currentTime, writable: true, configurable: true });
    Object.defineProperty(video(), 'paused', { value: paused, configurable: true });
  };
  const show = (url: string) => {
    fixture.componentRef.setInput('url', url);
    fixture.detectChanges();
  };

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [VideoPlayerComponent] });
    fixture = TestBed.createComponent(VideoPlayerComponent);
    fixture.componentRef.setInput('label', 'Snatch, 75 kg × 2');
    failures = [];
    fixture.componentInstance.failed.subscribe((failure) => failures.push(failure));
    show('data:video/mp4;base64,AAAA');
  });

  it('plays in the page without sound, with controls and a name', () => {
    expect(video().getAttribute('src')).toBe('data:video/mp4;base64,AAAA');
    expect(video().controls).toBeTrue();
    expect(video().muted).toBeTrue();
    expect(video().hasAttribute('playsinline')).toBeTrue();
    expect(video().getAttribute('aria-label')).toBe('Snatch, 75 kg × 2');
  });

  it('tells a video that never played from one that broke off', () => {
    fire('error');
    fire('loadstart', 'loadedmetadata', 'playing');
    at(7, false);
    fire('timeupdate', 'error');
    expect(failures).toEqual([{ progressed: false }, { progressed: true }]);
  });

  it('goes on where it broke off once it gets a new link', () => {
    fire('loadstart', 'loadedmetadata', 'playing');
    at(7, false);
    fire('timeupdate', 'error');

    show('data:video/mp4;base64,BBBB');
    at(0, true);
    const pause = spyOn(video(), 'pause');
    fire('loadstart', 'loadedmetadata');
    expect(video().currentTime).toBe(7);
    expect(pause).not.toHaveBeenCalled();

    // The same place again is no progress, so a broken file can't go round for ever
    fire('timeupdate', 'error');
    expect(failures.pop()).toEqual({ progressed: false });
  });

  it('stays paused on a new link if it was paused', () => {
    fire('loadstart', 'loadedmetadata', 'playing');
    at(7, true);
    fire('error');

    show('data:video/mp4;base64,BBBB');
    at(0, true);
    const pause = spyOn(video(), 'pause');
    fire('loadstart', 'loadedmetadata');
    expect(video().currentTime).toBe(7);
    expect(pause).toHaveBeenCalled();
  });

  it('keeps the sound as the user left it on a new link', () => {
    video().muted = false;
    show('data:video/mp4;base64,BBBB');
    expect(video().muted).toBeFalse();
  });

  it('pauses when the app leaves the screen, and only then', () => {
    const pause = spyOn(video(), 'pause');
    const hidden = spyOnProperty(document, 'hidden').and.returnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(pause).not.toHaveBeenCalled();
    hidden.and.returnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it('stops and lets go of the video when it closes', () => {
    const player = video();
    const pause = spyOn(player, 'pause');
    fixture.destroy();
    expect(pause).toHaveBeenCalled();
    expect(player.hasAttribute('src')).toBeFalse();
  });
});
