import { Component, Input, OnDestroy, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { IonicModule, ModalController } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { chevronBack } from 'ionicons/icons';
import { Subscription } from 'rxjs';
import { UploadedVideo, VideosService } from '../../../core/videos.service';
import { WeightUnitService } from '../../../core/weight-unit.service';
import { uploadedVideoText } from '../../uploaded-video-text';
import { PlaybackFailure, VideoPlayerComponent } from '../video-player/video-player.component';

/** Why there is no picture */
type Problem = 'offline' | 'not-ready' | 'gone' | 'failed' | 'unplayable';

const MESSAGES: Record<Problem, string> = {
  offline: "You're offline. This video plays once you're back online.",
  'not-ready': "This video isn't ready to play yet. Try again in a moment.",
  gone: 'This video was deleted.',
  failed: "Couldn't open this video.",
  unplayable: "This video can't be played.",
};

const problemOf = (status: number): Problem =>
  status === 0 ? 'offline' : status === 404 ? 'gone' : status === 409 ? 'not-ready' : 'failed';

/** A name longer than this may be cut off in the header, so it also shows in full under the picture */
const LONG_TITLE = 24;

/**
 * Plays an uploaded video, full screen inside the app, with a link from the
 * API. A link works for 15 minutes; when playing fails, e.g. because it ran
 * out, the player gets a new one and goes on from the same place. The link
 * stays in this component: it is never stored or logged.
 */
@Component({
  selector: 'app-uploaded-video-modal',
  templateUrl: './uploaded-video-modal.component.html',
  styleUrls: ['./uploaded-video-modal.component.scss'],
  standalone: true,
  imports: [IonicModule, VideoPlayerComponent],
})
export class UploadedVideoModalComponent implements OnInit, OnDestroy {
  private modalController = inject(ModalController);
  private videos = inject(VideosService);
  private units = inject(WeightUnitService);

  // Not signal inputs: Ionic assigns componentProps, which would overwrite them
  @Input({ required: true }) video!: UploadedVideo;
  /** Called when the API no longer has the video */
  @Input() onGone?: () => void;

  protected readonly state = signal<'loading' | 'playing' | Problem>('loading');
  protected readonly link = signal<string | null>(null);
  protected readonly message = computed(() => {
    const state = this.state();
    return state === 'loading' || state === 'playing' ? null : MESSAGES[state];
  });
  protected text!: ReturnType<typeof uploadedVideoText>;

  private player = viewChild(VideoPlayerComponent);
  private request?: Subscription;
  /** A new link was already tried since the video last played */
  private retried = false;

  constructor() {
    addIcons({ chevronBack });
  }

  ngOnInit() {
    this.text = uploadedVideoText(this.video, this.units, new Date());
    this.getLink();
  }

  ngOnDestroy() {
    this.request?.unsubscribe();
  }

  protected get longTitle(): boolean {
    return this.text.title.length > LONG_TITLE;
  }

  protected tryAgain() {
    this.retried = false;
    this.getLink();
  }

  /**
   * An expired link, a lost connection and a broken file all look the same
   * here, so the first two get a new link; only a video that then doesn't
   * play on at all can't be played.
   */
  protected onFailed({ progressed }: PlaybackFailure) {
    if (this.retried && !progressed) {
      this.link.set(null);
      this.state.set('unplayable');
      return;
    }
    this.retried = true;
    this.getLink();
  }

  protected close() {
    void this.modalController.dismiss(undefined, 'cancel');
  }

  // The player stays while a new link is on its way: it knows its place and its sound
  private getLink() {
    this.state.set('loading');
    this.request?.unsubscribe();
    this.request = this.videos.playback(this.video.id).subscribe({
      next: ({ url }) => {
        // Signed within the same second, the link can be the same as before
        if (url === this.link()) this.player()?.reload();
        this.link.set(url);
        this.state.set('playing');
      },
      error: (error: unknown) => {
        const problem = problemOf(error instanceof HttpErrorResponse ? error.status : -1);
        this.state.set(problem);
        if (problem === 'gone') this.onGone?.();
      },
    });
  }
}
