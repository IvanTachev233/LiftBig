import { Component, ElementRef, HostListener, Input, OnDestroy, inject, signal, viewChild } from '@angular/core';
import { IonicModule, ModalController } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { chevronBack } from 'ionicons/icons';

export const CANNOT_PLAY = "This video can't be played. Film the set again, or delete the video.";

/**
 * Plays a set's video from this phone, full screen inside the app. It starts
 * without sound, so it doesn't stop the lifter's music.
 */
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
        <!-- Capacitor's WebView has no full-screen or download for a video, so those buttons would do nothing -->
        <video
          #player
          class="set-video"
          controls
          autoplay
          [muted]="true"
          playsinline
          disablepictureinpicture
          controlslist="nofullscreen nodownload noremoteplayback"
          [src]="url"
          [attr.aria-label]="title"
          (error)="failed.set(true)"
        ></video>
      }
    </ion-content>
  `,
  styles: `
    .set-video {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: contain;
      // Black around the picture in both themes
      background: #000;
    }

    .set-video-failed {
      margin: 24px 20px;
      font-size: 15px;
      line-height: 1.45;
    }
  `,
  standalone: true,
  imports: [IonicModule],
})
export class SetVideoModalComponent implements OnDestroy {
  private modalController = inject(ModalController);

  // Not signal inputs: Ionic assigns componentProps, which would overwrite them
  @Input({ required: true }) title!: string;
  @Input({ required: true }) url!: string;
  protected readonly failed = signal(false);
  protected readonly cannotPlay = CANNOT_PLAY;
  private player = viewChild<ElementRef<HTMLVideoElement>>('player');

  constructor() {
    addIcons({ chevronBack });
  }

  // Android keeps playing a video's sound after the app leaves the screen
  @HostListener('document:visibilitychange')
  protected pauseWhenHidden() {
    if (document.hidden) this.player()?.nativeElement.pause();
  }

  ngOnDestroy() {
    const player = this.player()?.nativeElement;
    if (!player) return;
    player.pause();
    // Without a source the phone's decoder is free at once
    player.removeAttribute('src');
    player.load();
  }

  protected close() {
    this.modalController.dismiss(undefined, 'cancel');
  }
}
