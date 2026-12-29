import { Injectable, inject } from '@angular/core';
import { ModalController } from '@ionic/angular';
import { UploadedVideo } from '../../../core/videos.service';
import { UploadedVideoModalComponent } from './uploaded-video-modal.component';

/** Opens the player for an uploaded video, from the gallery or from its set */
@Injectable({ providedIn: 'root' })
export class UploadedVideoPlayerService {
  private modalController = inject(ModalController);
  private opened = false;

  /** Resolves when the player closes; `gone` if the API no longer has the video */
  async open(video: UploadedVideo): Promise<{ gone: boolean }> {
    const result = { gone: false };
    // A second tap while it opens does nothing
    if (this.opened) return result;
    this.opened = true;
    try {
      const modal = await this.modalController.create({
        component: UploadedVideoModalComponent,
        componentProps: { video, onGone: () => (result.gone = true) },
        // The dialog role sits in the modal's shadow DOM, which only inherits aria-label
        htmlAttributes: { 'aria-label': video.exerciseName ? `Video of ${video.exerciseName}` : 'Video' },
      });
      await modal.present();
      await modal.onDidDismiss();
    } finally {
      this.opened = false;
    }
    return result;
  }
}
