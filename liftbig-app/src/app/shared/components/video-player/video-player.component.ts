import {
  AfterViewInit,
  Component,
  ElementRef,
  HostListener,
  NgZone,
  OnDestroy,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { IonicModule } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { pause, play, volumeHighOutline, volumeMuteOutline } from 'ionicons/icons';
import { VideoFrames } from './video-frames';
import { VideoTimelineComponent } from './video-timeline.component';

/** Playing this much further than where it started counts as progress */
const PROGRESS_S = 0.5;
/** While it plays, the clock and the screen reader's position are at most this far behind */
const CLOCK_S = 0.1;

export interface PlaybackFailure {
  /** Whether the video played on since it was last loaded, so a new link is worth getting */
  progressed: boolean;
}

/**
 * A video with the app's own controls: a timeline to drag, steps of 1 and 5
 * frames, and speeds down to a tenth. It starts without sound, so it doesn't
 * stop the lifter's music. After a failure it goes on where it broke off once
 * it gets another `url`.
 */
@Component({
  selector: 'app-video-player',
  templateUrl: './video-player.component.html',
  styleUrls: ['./video-player.component.scss'],
  standalone: true,
  imports: [IonicModule, VideoTimelineComponent],
})
export class VideoPlayerComponent implements AfterViewInit, OnDestroy {
  private zone = inject(NgZone);

  readonly url = input.required<string>();
  /** Accessible name */
  readonly label = input.required<string>();
  readonly failed = output<PlaybackFailure>();

  protected readonly ready = signal(false);
  /** In seconds; 0 until the video has loaded, or if it gives no length */
  protected readonly duration = signal(0);
  protected readonly time = signal(0);
  protected readonly playing = signal(false);
  protected readonly busy = signal(false);
  protected readonly muted = signal(true);
  protected readonly speed = signal(1);

  private player = viewChild.required<ElementRef<HTMLVideoElement>>('player');
  private timeline = viewChild.required(VideoTimelineComponent);
  private frames?: VideoFrames;
  /** The timeline follows the video, except while the user drags it */
  private following = true;
  /** The user paused it, maybe before it had started */
  private stopped = false;
  // Of the current load
  private loaded = false;
  protected started = false;
  private progressed = false;
  /** The user moved to another place, which shows that the link still works */
  private moved = false;
  /** Where the last failure left the video */
  private resume = { at: 0, paused: false };

  constructor() {
    addIcons({ pause, play, volumeHighOutline, volumeMuteOutline });
  }

  ngAfterViewInit() {
    // Outside Angular's zone: this runs with every frame that plays
    this.zone.runOutsideAngular(() => {
      this.frames = new VideoFrames(this.player().nativeElement, (time) => this.onFrame(time));
    });
  }

  /** Loads the same url once more */
  reload() {
    this.player().nativeElement.load();
  }

  protected toggle() {
    const player = this.player().nativeElement;
    if (!this.ready()) return;
    if (!player.paused) return this.stop();
    this.frames?.drop();
    this.following = true;
    this.stopped = this.resume.paused = false;
    // Rejected when it is paused again before it starts, or fails, which has its own event
    player.play().catch(() => undefined);
  }

  protected step(count: number) {
    this.stop();
    this.following = this.moved = true;
    void this.frames?.step(count);
  }

  /** From here on the timeline is the user's: no frame may move it, also not one still on its way */
  protected onGrabbed() {
    this.stop();
    this.frames?.drop();
    if (this.following && this.frames) this.time.set(this.frames.shown);
    this.following = false;
  }

  protected onDragged(time: number) {
    this.following = false;
    this.moved = true;
    this.time.set(time);
    void this.frames?.moveTo(time);
  }

  protected onKeyed(time: number) {
    this.stop();
    this.following = this.moved = true;
    // At once, as the next key press counts from here
    this.time.set(time);
    const frames = this.frames;
    // Without a move, e.g. at the end already, no frame sets the clock
    void frames?.moveTo(time).then(() => this.following && this.time.set(frames.shown));
  }

  protected setSpeed(event: Event) {
    this.speed.set(Number((event.target as HTMLInputElement).value));
    const player = this.player().nativeElement;
    // A new link starts at the default speed
    player.playbackRate = player.defaultPlaybackRate = this.speed();
  }

  protected onPause() {
    this.playing.set(false);
    // The clock may be a few frames behind
    if (this.following && this.frames) this.time.set(this.frames.shown);
  }

  /** e.g. 0:03.47 */
  protected clock(seconds: number): string {
    const hundredths = Math.round(seconds * 100);
    const minutes = Math.floor(hundredths / 6000);
    return `${minutes}:${((hundredths % 6000) / 100).toFixed(2).padStart(5, '0')}`;
  }

  private stop() {
    this.stopped = true;
    this.player().nativeElement.pause();
  }

  private onFrame(time: number) {
    if (this.moved) this.progressed = true;
    if (!this.following) return;
    this.timeline().show(time);
    if (this.frames?.goesOn) return;
    const behind = Math.abs(time - this.time());
    if (this.player().nativeElement.paused || behind >= CLOCK_S * this.speed()) this.time.set(time);
  }

  protected onLoadStart() {
    this.loaded = this.started = this.progressed = this.moved = false;
    this.frames?.drop();
  }

  protected onLoaded() {
    this.loaded = true;
    const player = this.player().nativeElement;
    this.ready.set(true);
    this.duration.set(Number.isFinite(player.duration) ? player.duration : 0);
    this.following = true;
    if (this.resume.at > 0) player.currentTime = this.resume.at;
    // Otherwise it plays by itself
    if (this.resume.paused || this.stopped) player.pause();
  }

  protected onTime() {
    if (Math.abs(this.player().nativeElement.currentTime - this.resume.at) > PROGRESS_S) this.progressed = true;
  }

  protected onError() {
    const { currentTime, paused } = this.player().nativeElement;
    // A video that hasn't started yet is paused too, but not by the user
    if (this.loaded) this.resume = { at: currentTime, paused: paused && (this.started || this.stopped || this.resume.paused) };
    this.failed.emit({ progressed: this.progressed });
  }

  // Android keeps playing a video's sound after the app leaves the screen
  @HostListener('document:visibilitychange')
  protected pauseWhenHidden() {
    if (!document.hidden) return;
    this.player().nativeElement.pause();
    // No frames are shown now, so a step would look for the next one in vain
    this.frames?.drop();
  }

  ngOnDestroy() {
    this.frames?.close();
    const player = this.player().nativeElement;
    player.pause();
    // Without a source the phone's decoder is free at once
    player.removeAttribute('src');
    player.load();
  }
}
