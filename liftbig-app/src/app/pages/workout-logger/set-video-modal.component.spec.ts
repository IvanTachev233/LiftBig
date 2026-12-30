import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ModalController } from '@ionic/angular';
import { SetVideoModalComponent } from './set-video-modal.component';

describe('SetVideoModalComponent', () => {
  let fixture: ComponentFixture<SetVideoModalComponent>;
  let modals: jasmine.SpyObj<ModalController>;
  const video = () => fixture.nativeElement.querySelector('video') as HTMLVideoElement | null;

  beforeEach(() => {
    modals = jasmine.createSpyObj<ModalController>('ModalController', ['dismiss']);
    modals.dismiss.and.resolveTo(true);
    TestBed.configureTestingModule({ imports: [SetVideoModalComponent] });
    TestBed.overrideComponent(SetVideoModalComponent, {
      add: { providers: [{ provide: ModalController, useValue: modals }] },
    });
    fixture = TestBed.createComponent(SetVideoModalComponent);
    // As Ionic hands over componentProps: assigned, which would overwrite a signal input
    Object.assign(fixture.componentInstance, { title: 'Video of set 1', url: 'data:video/mp4;base64,AAAA' });
    fixture.detectChanges();
  });

  it('plays the video in the page, with its own controls and a name', () => {
    expect(video()!.getAttribute('src')).toBe('data:video/mp4;base64,AAAA');
    expect(video()!.controls).toBeFalse();
    expect(fixture.nativeElement.querySelector('button[aria-label="Forward 1 frame"]')).not.toBeNull();
    expect(video()!.hasAttribute('playsinline')).toBeTrue();
    expect(video()!.getAttribute('aria-label')).toBe('Video of set 1');
    expect(fixture.nativeElement.querySelector('ion-title').textContent).toContain('Video of set 1');
  });

  it("shows the video's still until it has loaded", () => {
    fixture = TestBed.createComponent(SetVideoModalComponent);
    Object.assign(fixture.componentInstance, {
      title: 'Video of set 1',
      url: 'data:video/mp4;base64,AAAA',
      still: 'http://localhost/stills/v1.jpg',
    });
    fixture.detectChanges();
    expect(video()!.poster).toBe('http://localhost/stills/v1.jpg');
  });

  it("starts without sound, so it doesn't stop the lifter's music", () => {
    expect(video()!.muted).toBeTrue();
  });

  it('pauses when the app leaves the screen, and only then', () => {
    const pause = spyOn(video()!, 'pause');
    const hidden = spyOnProperty(document, 'hidden').and.returnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(pause).not.toHaveBeenCalled();
    hidden.and.returnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it('stops and lets go of the video when it closes', () => {
    const player = video()!;
    const pause = spyOn(player, 'pause');
    fixture.destroy();
    expect(pause).toHaveBeenCalled();
    expect(player.hasAttribute('src')).toBeFalse();
  });

  it("says so in place of a video that can't be played", () => {
    video()!.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(video()).toBeNull();
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain("can't be played");
  });

  it('closes with its button', () => {
    (fixture.nativeElement.querySelector('ion-button[aria-label="Close"]') as HTMLElement).click();
    expect(modals.dismiss).toHaveBeenCalled();
  });
});
