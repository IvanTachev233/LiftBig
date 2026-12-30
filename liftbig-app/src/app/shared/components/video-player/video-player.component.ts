import {
  AfterViewInit,
  Component,
  ElementRef,
  HostListener,
  NgZone,
  OnChanges,
  OnDestroy,
  SimpleChanges,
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
import { VideoPictures } from './video-pictures';
import { VideoTimelineComponent } from './video-timeline.component';

/** Playing this much further than where it started counts as progress */
const PROGRESS_S = 0.5;
/** While it plays, the clock and the screen reader's position are at most this far behind */
const CLOCK_S = 0.1;
/** Once the finger rests this long, the video itself goes there */
const REST_MS = 120;
/** From a step or a pause until the phone goes on with the small pictures, as more steps often follow */
const PAUSE_MS = 400;
/** From the end of a jump until its frame is on screen */
const SHOWN_MS = 50;
/** Nothing: without a picture of its own, Android shows a large play sign until the video has loaded */
const NO_STILL = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

export interface PlaybackFailure {
  /** Whether the video played on since it was last loaded, so a new link is worth getting */
  progressed: boolean;
}

/**
 * A video with the app's own controls: a timeline to drag, steps of 1 and 5
 * frames, and speeds down to a tenth. It starts without sound, so it doesn't
 * stop the lifter's music. With another `url` of the same video it goes on
 * where it was, also after a failure. While the user drags, small pictures
 * stand in for a video on this phone, which can't keep up with a finger.
 */
@Component({
  selector: 'app-video-player',
  templateUrl: './video-player.component.html',
  styleUrls: ['./video-player.component.scss'],
  standalone: true,
  imports: [IonicModule, VideoTimelineComponent],
})
export class VideoPlayerComponent implements OnChanges, AfterViewInit, OnDestroy {
  private zone = inject(NgZone);

  /** Null while there is none yet */
  readonly url = input.required<string | null>();
  /** Address of a still image, to show until the video has loaded */
  readonly still = input<string>();
  /** Accessible name */
  readonly label = input.required<string>();
  readonly failed = output<PlaybackFailure>();

  protected readonly ready = signal(false);
  /** In seconds; 0 until the video has loaded, or if it gives no length */
  protected readonly duration = signal(0);
  protected readonly time = signal(0);
  protected readonly playing = signal(false);
  protected readonly busy = signal(false);
  /** The canvas is shown in place of the video */
  protected readonly covered = signal(false);
  protected readonly noStill = NO_STILL;
  protected readonly muted = signal(true);
  protected readonly speed = signal(1);

  private player = viewChild.required<ElementRef<HTMLVideoElement>>('player');
  private cover = viewChild.required<ElementRef<HTMLCanvasElement>>('cover');
  private timeline = viewChild.required(VideoTimelineComponent);
  private frames?: VideoFrames;
  private pictures?: VideoPictures;
  /** The next picture to show, and whether one is being drawn */
  private next: Blob | null = null;
  private drawing = false;
  /** Runs while pictures stand in for the video, which is still where the drag began */
  private resting?: ReturnType<typeof setTimeout>;
  /** The cover goes with the next frame of the video */
  private uncovering = false;
  /** The timeline follows the video, except while the user drags it */
  private following = true;
  /** The user paused it, maybe before it had started */
  private stopped = false;
  // Of the current load
  private loaded = false;
  private broken = false;
  /** It is on its way to the same place at another address, which nothing was wrong with */
  private moving = false;
  private arriving?: ReturnType<typeof setTimeout>;
  /** Asked for on the way: the new file can't step yet */
  private missedSteps = 0;
  protected started = false;
  private progressed = false;
  /** The user moved to another place, which shows that the link still works */
  private moved = false;
  /** Where the last failure or the last address left the video */
  private resume = { at: 0, paused: false };

  constructor() {
    addIcons({ pause, play, volumeHighOutline, volumeMuteOutline });
  }

  ngOnChanges({ url }: SimpleChanges) {
    if (!url?.currentValue || !this.loaded || this.broken || this.moving) return;
    // Before the new address reaches the video, so the last frame can stay
    this.moving = true;
    this.resume = this.place();
    if (!this.covered()) this.coverWithFrame();
    this.uncovering = false;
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
    // On the way to a new address the video is paused, whatever the user wants
    if (this.moving ? !this.resume.paused : !player.paused) return this.stop();
    this.frames?.drop();
    this.missedSteps = 0;
    if (this.takeBack()) player.currentTime = this.time();
    this.pictures?.rest();
    this.stopped = this.resume.paused = false;
    // Rejected when it is paused again before it starts, or fails, which has its own event
    player.play().catch(() => undefined);
  }

  protected step(count: number) {
    this.stop();
    const behind = this.takeBack();
    this.moved = true;
    if (this.moving) return void (this.missedSteps += count);
    if (behind) void this.frames?.moveTo(this.time());
    // Both at once would be slow on some phones
    this.pictures?.hold();
    void this.frames?.step(count).then(() => {
      this.settle();
      if (this.player().nativeElement.paused) this.pictures?.hold(PAUSE_MS);
    });
  }

  /** From here on the timeline is the user's: no frame may move it, also not one still on its way */
  protected onGrabbed() {
    this.stop();
    this.frames?.drop();
    // It had already started to follow
    if (this.resting !== undefined || (this.covered() && this.uncovering)) this.rest();
    if (this.following && this.frames) this.time.set(this.frames.shown);
    this.following = false;
  }

  protected onDragged(time: number) {
    this.following = false;
    this.moved = true;
    this.time.set(time);
    const picture = this.pictures?.at(time);
    if (picture) {
      void this.show(picture);
      return this.rest();
    }
    this.pictures?.hurry(time);
    this.follow(time);
  }

  protected onKeyed(time: number) {
    this.stop();
    this.takeBack();
    this.moved = true;
    // At once, as the next key press counts from here
    this.time.set(time);
    if (this.moving) {
      this.missedSteps = 0;
      return this.resumeAt(time);
    }
    const frames = this.frames;
    void frames?.moveTo(time).then(() => {
      this.settle();
      // Without a move, e.g. at the end already, no frame sets the clock
      if (this.following) this.time.set(frames.shown);
    });
  }

  protected setSpeed(event: Event) {
    this.speed.set(Number((event.target as HTMLInputElement).value));
    const player = this.player().nativeElement;
    // A new link starts at the default speed
    player.playbackRate = player.defaultPlaybackRate = this.speed();
  }

  protected onPause() {
    this.playing.set(false);
    if (!document.hidden) this.pictures?.hold(PAUSE_MS);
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
    // Its event only comes if the video was playing
    if (this.moving) this.resume.paused = true;
    this.playing.set(false);
    this.player().nativeElement.pause();
  }

  /** The video itself goes where the user is; pictures no longer do */
  private follow(time: number) {
    this.catchUp();
    void this.frames?.moveTo(time).then(() => this.time() === time && this.settle());
  }

  /** The video is where it should be; without another frame it was there already */
  private settle() {
    if (this.uncovering) this.uncover();
  }

  private rest() {
    clearTimeout(this.resting);
    this.uncovering = false;
    this.resting = setTimeout(() => this.follow(this.time()), REST_MS);
  }

  /** The timeline follows the video again; true when the video is still where the last drag began */
  private takeBack(): boolean {
    // Stops a flick, and a movement that is only reported after this is no drag
    if (!this.following) this.timeline().show(this.time());
    if (this.moving && !this.following) this.resumeAt(this.time());
    this.following = true;
    return this.catchUp();
  }

  /** From here on the video is shown again; true when it is still where the last drag began */
  private catchUp(): boolean {
    const behind = this.resting !== undefined;
    clearTimeout(this.resting);
    this.resting = undefined;
    this.next = null;
    this.uncovering = this.covered() && !this.moving;
    return behind;
  }

  /** Puts a small picture over the video; while one is being drawn, only the latest counts */
  private async show(picture: Blob) {
    this.next = picture;
    if (this.drawing) return;
    this.drawing = true;
    while (this.next) {
      const blob: Blob = this.next;
      this.next = null;
      const bitmap = await createImageBitmap(blob).catch(() => null);
      // The video has taken over meanwhile
      if (bitmap && this.resting !== undefined) this.paint(bitmap, bitmap.width, bitmap.height);
      bitmap?.close();
    }
    this.drawing = false;
  }

  private paint(image: CanvasImageSource, width: number, height: number) {
    const cover = this.cover().nativeElement;
    if (cover.width !== width) cover.width = width;
    if (cover.height !== height) cover.height = height;
    cover.getContext('2d')!.drawImage(image, 0, 0, width, height);
    this.covered.set(true);
  }

  private coverWithFrame() {
    const player = this.player().nativeElement;
    if (player.readyState < 2 || !player.videoWidth) return;
    this.paint(player, player.videoWidth, player.videoHeight);
  }

  /** Another place to go on at, at the new address */
  private resumeAt(time: number) {
    this.resume.at = time;
    // Before that, `onLoaded` goes there
    if (this.loaded) this.player().nativeElement.currentTime = time;
  }

  private uncover() {
    this.uncovering = false;
    this.covered.set(false);
  }

  /** Where the user is, and whether they had paused there */
  private place() {
    const { currentTime, paused } = this.player().nativeElement;
    return {
      at: this.following ? currentTime : this.time(),
      // A video that hasn't started yet is paused too, but not by the user
      paused: paused && (this.started || this.stopped || this.resume.paused),
    };
  }

  private onFrame(time: number) {
    // The start of the video, before it is back in its place
    if (this.moving) return this.resume.at > 0 ? undefined : this.arrived();
    if (this.uncovering) this.uncover();
    const player = this.player().nativeElement;
    if (!player.paused) this.pictures?.add(player, time);
    if (this.moved) this.progressed = true;
    if (!this.following) return;
    this.timeline().show(time);
    if (this.frames?.goesOn) return;
    const behind = Math.abs(time - this.time());
    if (player.paused || behind >= CLOCK_S * this.speed()) this.time.set(time);
  }

  protected onLoadStart() {
    clearTimeout(this.arriving);
    this.loaded = this.broken = this.started = this.progressed = this.moved = false;
    this.busy.set(true);
    this.frames?.drop();
    this.pictures?.close();
    this.pictures = undefined;
  }

  protected onLoaded() {
    this.loaded = true;
    const player = this.player().nativeElement;
    this.ready.set(true);
    this.duration.set(Number.isFinite(player.duration) ? player.duration : 0);
    // The user may have gone on dragging since it got the new address
    if (this.moving && !this.following) this.resume.at = this.time();
    if (!this.moving) this.following = true;
    clearTimeout(this.resting);
    this.resting = undefined;
    // At the start its first frame tells
    if (this.resume.at > 0) player.currentTime = this.resume.at;
    const url = this.url();
    if (url && VideoPictures.canTake(url)) this.pictures = new VideoPictures(url);
    if (this.resume.paused || this.stopped) {
      player.pause();
      this.pictures?.collect(this.resume.at);
    } else if (!document.hidden) {
      // Autoplay alone waits until the video is in view. Rejected as in `toggle`
      player.play().catch(() => undefined);
    }
  }

  protected onSeeked() {
    this.busy.set(false);
    clearTimeout(this.arriving);
    if (this.moving) this.arriving = setTimeout(() => this.arrived(), SHOWN_MS);
  }

  /** The video is where it was at the address before */
  private arrived() {
    if (!this.moving) return;
    this.moving = false;
    clearTimeout(this.arriving);
    this.uncover();
    const steps = this.missedSteps;
    this.missedSteps = 0;
    if (steps) this.step(steps);
    // Dragged on while it loaded
    else if (!this.following && this.time() !== this.resume.at) this.onDragged(this.time());
  }

  protected onTime() {
    if (Math.abs(this.player().nativeElement.currentTime - this.resume.at) > PROGRESS_S) this.progressed = true;
  }

  protected onError() {
    if (this.loaded && !this.moving) this.resume = this.place();
    this.broken = true;
    this.moving = false;
    this.missedSteps = 0;
    clearTimeout(this.arriving);
    this.busy.set(false);
    if (this.covered()) this.uncover();
    this.failed.emit({ progressed: this.progressed });
  }

  // Android keeps playing a video's sound after the app leaves the screen
  @HostListener('document:visibilitychange')
  protected pauseWhenHidden() {
    const player = this.player().nativeElement;
    if (!document.hidden) {
      if (player.paused) this.pictures?.hold(PAUSE_MS);
      return;
    }
    player.pause();
    if (this.moving) {
      this.resume.paused = true;
      this.playing.set(false);
    }
    // No frames are shown now, so a step would look for the next one in vain
    this.frames?.drop();
    this.pictures?.rest();
  }

  ngOnDestroy() {
    clearTimeout(this.resting);
    clearTimeout(this.arriving);
    this.resting = undefined;
    this.pictures?.close();
    this.frames?.close();
    const player = this.player().nativeElement;
    player.pause();
    // Without a source the phone's decoder is free at once
    player.removeAttribute('src');
    player.load();
  }
}
