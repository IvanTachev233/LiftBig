import { Component, computed, inject, input } from '@angular/core';
import { IonicModule } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { cloudDoneOutline, cloudOfflineOutline, cloudUploadOutline, phonePortraitOutline } from 'ionicons/icons';
import { VideoPlaceService } from './video-place.service';

/** The line that says where a video is */
@Component({
  selector: 'app-video-place',
  template: `
    <ion-icon [name]="place().icon" aria-hidden="true"></ion-icon>
    <span>{{ place().text }}</span>
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: 5px;
      font-size: 12px;
      line-height: 1.4;
      color: var(--text-2);
    }

    :host(.busy) {
      color: var(--accent-text);
    }

    // global.scss gives every span the plain text colour
    span {
      color: inherit;
    }

    ion-icon {
      flex: none;
      font-size: 14px;
    }
  `,
  host: { '[class.busy]': 'place().busy' },
  standalone: true,
  imports: [IonicModule],
})
export class VideoPlaceComponent {
  private places = inject(VideoPlaceService);

  readonly videoId = input.required<string>();
  protected readonly place = computed(() => this.places.of(this.videoId()));

  constructor() {
    addIcons({ cloudDoneOutline, cloudOfflineOutline, cloudUploadOutline, phonePortraitOutline });
  }
}
