import { Component, Input, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { IonicModule, ModalController } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { chevronBack } from 'ionicons/icons';
import { VIDEO_COPIES } from '../../core/video-copies';
import { VideoPictures, picturesOf } from '../../shared/components/video-player/video-pictures';
import { VideoPlayerComponent } from '../../shared/components/video-player/video-player.component';
import { VideoProgress, VideoProgressComponent } from '../../shared/components/video-player/video-progress.component';

export const CANNOT_PLAY = "This video can't be played. Film the set again, or delete the video.";

/** Plays a set's video from this phone, full screen inside the app, once its pictures for dragging are there */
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
      } @else if (preparing()) {
        <app-video-progress [still]="still" [progress]="progress()" />
      } @else {
        <app-video-player
          [url]="url"
          [still]="still"
          [pictures]="pictures()"
          [label]="title"
          (failed)="failed.set(true)"
        />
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
  imports: [IonicModule, VideoPlayerComponent, VideoProgressComponent],
})
export class SetVideoModalComponent implements OnInit, OnDestroy {
  private modalController = inject(ModalController);
  private copies = inject(VIDEO_COPIES);

  // Not signal inputs: Ionic assigns componentProps, which would overwrite them
  @Input({ required: true }) title!: string;
  @Input({ required: true }) url!: string;
  /** Address of a still image, to show until the video has loaded */
  @Input() still?: string;
  /** The video's id and the name of its file */
  @Input() videoId?: string;
  @Input() file?: string;
  protected readonly preparing = signal(false);
  /** Null until the phone tells */
  protected readonly progress = signal<VideoProgress | null>(null);
  protected readonly pictures = signal<VideoPictures | null>(null);
  protected readonly failed = signal(false);
  protected readonly cannotPlay = CANNOT_PLAY;

  constructor() {
    addIcons({ chevronBack });
  }

  async ngOnInit() {
    if (!this.copies.available || !this.videoId) return;
    this.preparing.set(true);
    const tell = (percent: number) => this.progress.set({ text: 'Preparing video', percent });
    this.pictures.set(await picturesOf(this.copies, this.videoId, this.file, tell));
    this.preparing.set(false);
  }

  ngOnDestroy() {
    if (this.copies.available && this.videoId) void this.copies.stop(this.videoId).catch(() => undefined);
  }

  protected close() {
    this.modalController.dismiss(undefined, 'cancel');
  }
}
