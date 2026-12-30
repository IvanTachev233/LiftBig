import { Component, Input, OnDestroy, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { IonicModule, ModalController } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { chevronBack, trashOutline } from 'ionicons/icons';
import { Subscription } from 'rxjs';
import { SetClipsService, videoIdOf } from '../../../core/set-clips.service';
import { OutboxService } from '../../../core/outbox.service';
import { NO_ROOM, VIDEO_COPIES } from '../../../core/video-copies';
import { VideoStillsService } from '../../../core/video-stills.service';
import { UploadedVideo, VideosService } from '../../../core/videos.service';
import { WeightUnitService } from '../../../core/weight-unit.service';
import { uploadedVideoText } from '../../uploaded-video-text';
import { VideoDeletionService } from '../../video-deletion.service';
import { VideoPlaceComponent } from '../video-place/video-place.component';
import { VideoPictures, picturesOf } from '../video-player/video-pictures';
import { PlaybackFailure, VideoPlayerComponent } from '../video-player/video-player.component';
import { VideoProgress, VideoProgressComponent } from '../video-player/video-progress.component';

/** Why there is no picture */
type Problem = 'offline' | 'not-ready' | 'gone' | 'failed' | 'stopped' | 'no-room' | 'unplayable';

const MESSAGES: Record<Problem, string> = {
  offline: "You're offline. This video is not on this phone, so it plays once you're back online.",
  'not-ready': "This video isn't ready to play yet. Try again in a moment.",
  gone: 'This video was deleted.',
  failed: "Couldn't open this video.",
  stopped: 'The download stopped. Try again to go on from where it was.',
  'no-room': "There isn't enough free space on this phone for this video. Free up some space, then try again.",
  unplayable: "This video can't be played.",
};

const problemOf = (error: unknown): Problem => {
  if (!(error instanceof HttpErrorResponse)) return 'failed';
  // Only the API's own word counts, not a gateway's 404
  if (error.error?.code === 'VIDEO_NOT_FOUND') return 'gone';
  return error.status === 0 ? 'offline' : error.status === 409 ? 'not-ready' : 'failed';
};

/** A name longer than this may be cut off in the header, so it also shows in full under the picture */
const LONG_TITLE = 24;

/**
 * Plays a set's video, full screen inside the app. On a phone the player only
 * opens once the whole video and its pictures for dragging are there: over a
 * link it can't follow a finger. The phone gets the video with a link from the
 * API, which works for 15 minutes; after that a new one goes on with the rest.
 * A browser, which can't keep the video, plays the link itself, and when that
 * fails goes on from the same place with a new one. The link stays in this
 * component: it is never stored or logged.
 */
@Component({
  selector: 'app-uploaded-video-modal',
  templateUrl: './uploaded-video-modal.component.html',
  styleUrls: ['./uploaded-video-modal.component.scss'],
  standalone: true,
  imports: [IonicModule, VideoPlayerComponent, VideoPlaceComponent, VideoProgressComponent],
})
export class UploadedVideoModalComponent implements OnInit, OnDestroy {
  private modalController = inject(ModalController);
  private videos = inject(VideosService);
  private units = inject(WeightUnitService);
  private stills = inject(VideoStillsService);
  private copies = inject(VIDEO_COPIES);
  private deletion = inject(VideoDeletionService);
  private clips = inject(SetClipsService);
  private online = inject(OutboxService).online;

  // Not signal inputs: Ionic assigns componentProps, which would overwrite them
  @Input({ required: true }) video!: UploadedVideo;
  /** Address of the video's file, for a video on this phone; null when it can't be read */
  @Input() fileUrl?: string | null;
  /** Called when the video is deleted, here or at the API */
  @Input() onGone?: () => void;

  protected readonly state = signal<'loading' | 'playing' | Problem>('loading');
  protected readonly link = signal<string | null>(null);
  protected readonly pictures = signal<VideoPictures | null>(null);
  /** What the phone does before the player opens; null until it tells */
  protected readonly progress = signal<VideoProgress | null>(null);
  protected readonly keepsCopies = this.copies.available;
  protected readonly message = computed(() => {
    const state = this.state();
    return state === 'loading' || state === 'playing' ? null : MESSAGES[state];
  });
  /** An uploaded video can only be deleted with a connection */
  protected readonly canDelete = computed(
    () => this.state() !== 'gone' && (this.onPhone() || (this.online() && this.state() !== 'offline')),
  );
  protected readonly onPhone = signal(false);
  protected readonly still = computed(() => this.stills.urlOf(this.videoId()));
  private videoId = signal<string | undefined>(undefined);
  /** The user is asked, or the video is being deleted; whether it was */
  private deleting?: Promise<boolean>;
  protected text!: ReturnType<typeof uploadedVideoText>;

  private player = viewChild(VideoPlayerComponent);
  private request?: Subscription;
  /** A new link was already tried since the video last played */
  private retried = false;
  private closed = false;

  constructor() {
    addIcons({ chevronBack, trashOutline });
  }

  ngOnInit() {
    this.text = uploadedVideoText(this.video, this.units, new Date());
    this.videoId.set(this.video.id);
    void this.stills.show([{ id: this.video.id }]);
    if (this.fileUrl === undefined) return this.openUploaded();
    this.onPhone.set(true);
    if (!this.fileUrl) return this.state.set('unplayable');
    const file = this.clips.mine().find((clip) => videoIdOf(clip) === this.video.id)?.file;
    void this.play(this.fileUrl, file);
  }

  ngOnDestroy() {
    this.closed = true;
    this.request?.unsubscribe();
    if (this.keepsCopies) void this.copies.stop(this.video.id).catch(() => undefined);
  }

  protected get longTitle(): boolean {
    return this.text.title.length > LONG_TITLE;
  }

  protected tryAgain() {
    this.retried = false;
    if (this.keepsCopies && this.state() === 'unplayable') this.removeCopy();
    this.getLink();
  }

  /**
   * An expired link, a lost connection and a broken file all look the same
   * here, so the first two get a new link; only a video that then doesn't
   * play on at all can't be played.
   */
  protected onFailed({ progressed }: PlaybackFailure) {
    if (this.onPhone()) {
      // Once its upload has ended, the file is gone from the phone and the API has the video
      const uploaded = !this.clips.mine().some((clip) => videoIdOf(clip) === this.video.id);
      if (uploaded) {
        this.onPhone.set(false);
        // The upload left a copy
        this.openUploaded();
      } else {
        this.link.set(null);
        this.state.set('unplayable');
      }
      return;
    }
    if (this.retried && !progressed) {
      this.link.set(null);
      this.state.set('unplayable');
      return;
    }
    this.retried = true;
    // Android may have cleared it
    if (this.keepsCopies) this.removeCopy();
    this.getLink();
  }

  protected async delete() {
    if (this.deleting) return;
    this.deleting = this.deletion.delete(this.video.id).finally(() => (this.deleting = undefined));
    const deleted = await this.deleting;
    if (!deleted) return;
    this.onGone?.();
    await this.modalController.dismiss(undefined, 'deleted');
  }

  protected close() {
    void this.modalController.dismiss(undefined, 'cancel');
  }

  private openUploaded() {
    if (this.keepsCopies) void this.openCopy();
    else this.getLink();
  }

  private async openCopy() {
    this.state.set('loading');
    const url = await this.copies.url(this.video.id).catch(() => null);
    if (this.closed) return;
    if (url) await this.play(url);
    else this.getLink();
  }

  /** Closed, or about to be: deleting the video also ends what the phone is doing with it */
  private async isLeft(): Promise<boolean> {
    const deleted = await this.deleting?.catch(() => false);
    return this.closed || !!deleted;
  }

  private removeCopy() {
    void this.copies.remove(this.video.id).catch(() => undefined);
  }

  /** On a phone once the video's pictures are there; `clip` is its name while it is only on this phone */
  private async play(url: string, clip?: string) {
    if (this.keepsCopies) {
      const pictures = await picturesOf(this.copies, this.video.id, clip, (percent) =>
        this.progress.set({ text: 'Preparing video', percent }),
      );
      if (await this.isLeft()) return;
      this.pictures.set(pictures);
      this.progress.set(null);
    }
    // The address can be the one from before: a copy made again, or a link signed within the same second
    if (url === this.link()) this.player()?.reload();
    this.link.set(url);
    this.state.set('playing');
  }

  private async download(link: string) {
    let first: number | undefined;
    let percent = 0;
    // Going on with the rest, it stays where it was
    this.progress.update((before) => before ?? { text: 'Downloading video', percent });
    try {
      const url = await this.copies.download(this.video.id, link, (now) => {
        first ??= now;
        percent = now;
        this.progress.set({ text: 'Downloading video', percent });
      });
      if (!this.closed) await this.play(url);
    } catch (error) {
      if (await this.isLeft()) return;
      if ((error as { code?: string } | null)?.code === NO_ROOM) return this.state.set('no-room');
      // The link ran out, or the connection was gone for a moment
      if (percent > (first ?? 0)) return this.getLink();
      this.state.set(this.online() ? 'stopped' : 'offline');
    }
  }

  // The player stays while a new link is on its way: it knows its place and its sound
  private getLink() {
    this.state.set('loading');
    this.request?.unsubscribe();
    this.request = this.videos.playback(this.video.id).subscribe({
      next: ({ url }) => {
        void this.stills.keep(this.video.id, { url });
        if (this.keepsCopies) return void this.download(url);
        void this.play(url);
      },
      error: (error: unknown) => {
        const problem = problemOf(error);
        this.state.set(problem);
        if (problem === 'gone') this.onGone?.();
      },
    });
  }
}
