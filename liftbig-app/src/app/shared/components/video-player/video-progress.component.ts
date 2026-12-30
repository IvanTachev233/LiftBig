import { Component, input } from '@angular/core';
import { IonicModule } from '@ionic/angular';
import { ProgressBarComponent } from '../../ui/progress-bar.component';

export interface VideoProgress {
  text: string;
  percent: number;
}

/** In place of the player until it can open: the video's still, and how far the phone is */
@Component({
  selector: 'app-video-progress',
  template: `
    @if (still()) {
      <img [src]="still()" alt="" />
    }
    @if (progress(); as now) {
      <div class="status">
        <p>
          {{ now.text }} <span class="num">{{ now.percent }}%</span>
        </p>
        <app-progress-bar [value]="now.percent" [max]="100" [label]="now.text" />
      </div>
    } @else {
      <ion-spinner role="progressbar" aria-label="Loading video"></ion-spinner>
    }
  `,
  styles: `
    // On black in both themes, as the player
    :host {
      position: relative;
      display: block;
      width: 100%;
      height: 100%;
      min-height: 0;
      background: #000;
    }

    img {
      position: absolute;
      width: 100%;
      height: 100%;
      object-fit: contain;
    }

    ion-spinner {
      position: absolute;
      inset: 0;
      margin: auto;
      color: #fff;
      // Opening it again is mostly over before it would show
      animation: appear 0s 0.4s both;
    }

    @keyframes appear {
      from {
        visibility: hidden;
      }
    }

    .status {
      position: absolute;
      inset: auto 0 0;
      padding: 48px var(--gutter) 24px;
      background: linear-gradient(transparent, rgb(0 0 0 / 85%) 48px);
    }

    p {
      margin: 0 0 10px;
      color: #fff;
      font-size: 15px;
      text-align: center;
    }

    // global.scss gives every span the plain text colour
    span {
      color: inherit;
    }
  `,
  standalone: true,
  imports: [IonicModule, ProgressBarComponent],
})
export class VideoProgressComponent {
  /** Address of a still image */
  readonly still = input<string>();
  /** Null until the phone tells */
  readonly progress = input.required<VideoProgress | null>();
}
