import { Component, Input, inject, signal } from '@angular/core';
import { IonicModule, ModalController } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { chevronBack } from 'ionicons/icons';
import { VideoPlayerComponent } from '../../shared/components/video-player/video-player.component';

export const CANNOT_PLAY = "This video can't be played. Film the set again, or delete the video.";

/** Plays a set's video from this phone, full screen inside the app */
@Component({
  selector: 'app-set-video-modal',
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-buttons slot="start">
          <ion-button aria-label="Close" (click)="close()">
            <ion-icon slot="icon-only" name="chevron-back"></ion-icon>
          </ion-button>
        </ion-buttons>
        <ion-title>{{ title }}</ion-title>
      </ion-toolbar>
    </ion-header>

    <ion-content [scrollY]="false">
      @if (failed()) {
        <p class="set-video-failed" role="alert">{{ cannotPlay }}</p>
      } @else {
        <app-video-player [url]="url" [still]="still" [label]="title" (failed)="failed.set(true)" />
      }
    </ion-content>
  `,
  styles: `
    app-video-player {
      box-sizing: border-box;
      padding-bottom: var(--ion-safe-area-bottom, 0px);
    }

    .set-video-failed {
      margin: 24px 20px;
      font-size: 15px;
      line-height: 1.45;
    }
  `,
  standalone: true,
  imports: [IonicModule, VideoPlayerComponent],
})
export class SetVideoModalComponent {
  private modalController = inject(ModalController);

  // Not signal inputs: Ionic assigns componentProps, which would overwrite them
  @Input({ required: true }) title!: string;
  @Input({ required: true }) url!: string;
  /** Address of a still image, to show until the video has loaded */
  @Input() still?: string;
  protected readonly failed = signal(false);
  protected readonly cannotPlay = CANNOT_PLAY;

  constructor() {
    addIcons({ chevronBack });
  }

  protected close() {
    this.modalController.dismiss(undefined, 'cancel');
  }
}
