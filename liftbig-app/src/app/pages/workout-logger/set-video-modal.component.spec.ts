import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ModalController } from '@ionic/angular';
import { VIDEO_COPIES } from '../../core/video-copies';
import { FakeVideoCopies } from '../../core/video-copies.testing';
import { pictureFile } from '../../shared/components/video-player/video-pictures.testing';
import { SetVideoModalComponent } from './set-video-modal.component';

describe('SetVideoModalComponent', () => {
  let fixture: ComponentFixture<SetVideoModalComponent>;
  let phone: FakeVideoCopies;
  let modals: jasmine.SpyObj<ModalController>;
  const video = () => fixture.nativeElement.querySelector('video') as HTMLVideoElement | null;

  beforeEach(() => {
    modals = jasmine.createSpyObj<ModalController>('ModalController', ['dismiss']);
    modals.dismiss.and.resolveTo(true);
    phone = new FakeVideoCopies();
    phone.available = false;
    TestBed.configureTestingModule({
      imports: [SetVideoModalComponent],
      providers: [{ provide: VIDEO_COPIES, useValue: phone }],
    });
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

  describe('on a phone', () => {
    const progress = () => fixture.nativeElement.querySelector('app-video-progress') as HTMLElement | null;
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    };
    const played = async () => {
      for (let tries = 0; !video() && tries < 50; tries++) await settle();
    };

    beforeEach(() => {
      phone.available = true;
      fixture = TestBed.createComponent(SetVideoModalComponent);
      Object.assign(fixture.componentInstance, {
        title: 'Video of set 1',
        url: 'data:video/mp4;base64,AAAA',
        still: 'http://localhost/stills/v1.jpg',
        videoId: 'v1',
        file: 'a.mp4',
      });
    });

    it('makes the pictures for dragging before the player opens', async () => {
      phone.pack = await pictureFile([0]);
      let ready!: () => void;
      const made = new Promise<void>((resolve) => (ready = resolve));
      phone.pictures.and.callFake(async (_id, _file, onPercent) => {
        phone.tell = onPercent;
        await made;
        return phone.pack!;
      });
      fixture.detectChanges();
      expect(video()).toBeNull();
      expect(progress()!.querySelector('img')!.getAttribute('src')).toBe('http://localhost/stills/v1.jpg');
      phone.tell(70);
      fixture.detectChanges();
      expect(progress()!.textContent).toMatch(/Preparing video\s+70%/);
      ready();
      await played();
      expect(video()!.getAttribute('src')).toBe('data:video/mp4;base64,AAAA');
      expect(progress()).toBeNull();
      expect(phone.pictures.calls.mostRecent().args.slice(0, 2)).toEqual(['v1', 'a.mp4']);
    });

    it('plays without them when they can not be made', async () => {
      fixture.detectChanges();
      await played();
      expect(video()).not.toBeNull();
    });

    it('tells the phone when the user leaves', () => {
      fixture.detectChanges();
      fixture.destroy();
      expect(phone.stop).toHaveBeenCalledOnceWith('v1');
    });
  });
});
