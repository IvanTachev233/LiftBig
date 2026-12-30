import { TestBed } from '@angular/core/testing';
import { ModalController } from '@ionic/angular';
import { UploadedVideo } from '../../../core/videos.service';
import { UploadedVideoModalComponent } from './uploaded-video-modal.component';
import { UploadedVideoPlayerService } from './uploaded-video-player.service';

const VIDEO: UploadedVideo = {
  id: 'v1',
  exerciseName: 'Snatch',
  weight: 75,
  reps: 2,
  recordedAt: new Date(2026, 11, 27, 18, 42).toISOString(),
};

describe('UploadedVideoPlayerService', () => {
  let modals: jasmine.SpyObj<ModalController>;
  let close: () => void;
  let service: UploadedVideoPlayerService;

  beforeEach(() => {
    const modal = jasmine.createSpyObj<HTMLIonModalElement>('HTMLIonModalElement', ['present', 'onDidDismiss']);
    modal.present.and.resolveTo();
    modal.onDidDismiss.and.callFake(() => new Promise((resolve) => (close = () => resolve({}))));
    modals = jasmine.createSpyObj<ModalController>('ModalController', ['create']);
    modals.create.and.resolveTo(modal);
    TestBed.configureTestingModule({ providers: [{ provide: ModalController, useValue: modals }] });
    service = TestBed.inject(UploadedVideoPlayerService);
  });

  const settle = () => new Promise((resolve) => setTimeout(resolve));

  it('opens the player as a dialog named after the video, and says whether the video is gone', async () => {
    const closed = service.open(VIDEO);
    await settle();
    expect(modals.create).toHaveBeenCalledOnceWith({
      component: UploadedVideoModalComponent,
      componentProps: { video: VIDEO, fileUrl: undefined, onGone: jasmine.any(Function) },
      htmlAttributes: { 'aria-label': 'Video of Snatch' },
    });
    close();
    expect(await closed).toEqual({ gone: false });

    const again = service.open(VIDEO);
    await settle();
    (modals.create.calls.mostRecent().args[0].componentProps as { onGone: () => void }).onGone();
    close();
    expect(await again).toEqual({ gone: true });
  });

  it('opens one player for a double tap, and another one after it closed', async () => {
    const first = service.open(VIDEO);
    void service.open(VIDEO);
    await settle();
    expect(modals.create).toHaveBeenCalledTimes(1);
    close();
    await first;
    void service.open(VIDEO);
    await settle();
    expect(modals.create).toHaveBeenCalledTimes(2);
  });
});
