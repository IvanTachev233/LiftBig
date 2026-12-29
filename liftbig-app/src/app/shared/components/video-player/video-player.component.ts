import { Component, ElementRef, HostListener, OnDestroy, input, output, viewChild } from '@angular/core';

/** Playing this much further than where it started counts as progress */
const PROGRESS_S = 0.5;

export interface PlaybackFailure {
  /** Whether the video played on since it was last loaded, so a new link is worth getting */
  progressed: boolean;
}

/**
 * A video with the phone's own controls. It starts without sound, so it
 * doesn't stop the lifter's music. After a failure it goes on where it broke
 * off once it gets another `url`.
 */
@Component({
  selector: 'app-video-player',
  // Capacitor's WebView has no full-screen or download for a video, so those buttons would do nothing
  template: `
    <video
      #player
      controls
      autoplay
      [muted]="true"
      playsinline
      disablepictureinpicture
      controlslist="nofullscreen nodownload noremoteplayback"
      [src]="url()"
      [attr.aria-label]="label()"
      (loadstart)="onLoadStart()"
      (loadedmetadata)="onLoaded()"
      (playing)="started = true"
      (timeupdate)="onTime()"
      (error)="onError()"
    ></video>
  `,
  styles: `
    :host {
      display: block;
      height: 100%;
    }

    video {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: contain;
      // Black around the picture in both themes
      background: #000;
    }
  `,
  standalone: true,
})
export class VideoPlayerComponent implements OnDestroy {
  readonly url = input.required<string>();
  /** Accessible name */
  readonly label = input.required<string>();
  readonly failed = output<PlaybackFailure>();

  private player = viewChild.required<ElementRef<HTMLVideoElement>>('player');
  // Of the current load
  private loaded = false;
  protected started = false;
  private progressed = false;
  /** Where the last failure left the video */
  private resume = { at: 0, paused: false };

  /** Loads the same url once more */
  reload() {
    this.player().nativeElement.load();
  }

  protected onLoadStart() {
    this.loaded = this.started = this.progressed = false;
  }

  protected onLoaded() {
    this.loaded = true;
    const player = this.player().nativeElement;
    if (this.resume.at > 0) player.currentTime = this.resume.at;
    // Otherwise it plays by itself
    if (this.resume.paused) player.pause();
  }

  protected onTime() {
    if (Math.abs(this.player().nativeElement.currentTime - this.resume.at) > PROGRESS_S) this.progressed = true;
  }

  protected onError() {
    const { currentTime, paused } = this.player().nativeElement;
    // A video that hasn't started yet is paused too, but not by the user
    if (this.loaded) this.resume = { at: currentTime, paused: paused && (this.started || this.resume.paused) };
    this.failed.emit({ progressed: this.progressed });
  }

  // Android keeps playing a video's sound after the app leaves the screen
  @HostListener('document:visibilitychange')
  protected pauseWhenHidden() {
    if (document.hidden) this.player().nativeElement.pause();
  }

  ngOnDestroy() {
    const player = this.player().nativeElement;
    player.pause();
    // Without a source the phone's decoder is free at once
    player.removeAttribute('src');
    player.load();
  }
}
