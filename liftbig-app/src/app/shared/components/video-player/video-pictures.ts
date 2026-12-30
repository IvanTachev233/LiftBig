/** Of the pictures' shorter side, in pixels: sharp enough to see the position while dragging */
const SHORTER_SIDE = 480;
const QUALITY = 0.7;
/** A picture stands for the moments after it, up to this many seconds; fewer frames a second look jerky */
const REACH_S = 0.1;
/** A busy phone leaves out frames, so a part that still has none is gone through this often */
const TRIES = 3;
/** Once every moment has a picture, it gets the frames in between too, for slow drags: 20 a second or more */
const FINE_S = 0.055;
const FINE_ROUNDS = 3;
/** Closer together than this, pictures cost memory and show nothing more: 40 a second */
const APART_S = 0.024;
/** Each picture takes a little of the time that the video needs to play smoothly: 15 a second */
const APART_PLAYING_S = 0.06;
/** The video is gone through at this speed, or slower on a phone that can't make the pictures as fast */
const RATE = 2;
const SLOWEST = 0.25;
/** Pictures that may be made at a time; frames that come meanwhile get none */
const AT_ONCE = 3;
/** A drag may send it elsewhere this often: getting there takes a moment too */
const TURN_MS = 500;
/** So far ahead of a drag it needn't be sent elsewhere */
const SOON_S = 1;

interface Picture {
  time: number;
  /** Missing while it's being made */
  blob?: Blob;
}

/**
 * Small pictures of a video's frames, in memory, to show while the user drags:
 * jumping in the video itself takes a phone a tenth of a second or more. They
 * are taken from the video while it plays; while it is paused, a second,
 * hidden player goes through the parts that are still missing.
 */
export class VideoPictures {
  /** In order */
  private pictures: Picture[] = [];
  private canvas?: OffscreenCanvas;
  private making = 0;

  private reader?: HTMLVideoElement;
  private rate = RATE;
  private callback = 0;
  private holding = false;
  private held?: ReturnType<typeof setTimeout>;
  /** The part under way */
  private from = 0;
  private until = Infinity;
  private since = 0;
  /** How often it went through a part, by where that begins */
  private tries = new Map<number, number>();
  /** It is after the frames in between, and how often it got to the end that way */
  private fine = false;
  private rounds = 0;
  private closed = false;
  /** Of the video, once known */
  private duration = 0;

  constructor(private url: string) {}

  /** The web gives no pictures of another site's video, so not of a playback link */
  static canTake(url: string): boolean {
    if (typeof OffscreenCanvas === 'undefined') return false;
    return url.startsWith('data:') || new URL(url, location.href).origin === location.origin;
  }

  /** Takes a picture of the frame that the video shows, which begins at this time */
  add(video: HTMLVideoElement, time: number) {
    const index = this.after(time);
    const apart = video === this.reader ? APART_S : APART_PLAYING_S;
    const near = (picture?: Picture) => !!picture && Math.abs(picture.time - time) < apart;
    if (this.closed || near(this.pictures[index - 1]) || near(this.pictures[index])) return;
    if (this.making >= AT_ONCE) {
      const alone = time - (this.pictures[index - 1]?.time ?? 0) > REACH_S / 2;
      if (this.fine || alone) this.pace(video, 0.8);
      return;
    }
    if (!this.making) this.pace(video, 1.05);
    if (!video.videoWidth || !video.videoHeight) return;
    const scale = Math.min(1, SHORTER_SIDE / Math.min(video.videoWidth, video.videoHeight));
    this.canvas ??= new OffscreenCanvas(
      Math.round(video.videoWidth * scale),
      Math.round(video.videoHeight * scale),
    );
    const picture: Picture = { time };
    this.pictures.splice(index, 0, picture);
    this.making++;
    this.draw(this.canvas, video)
      .then((blob) => (picture.blob = blob))
      .catch(() => (this.pictures = this.pictures.filter((other) => other !== picture)))
      .finally(() => this.making--);
  }

  /** The picture of this moment; null when there is none, or something may have happened since the last one */
  at(time: number): Blob | null {
    const picture = this.pictures[this.after(time) - 1] ?? this.pictures[0];
    return picture?.blob && Math.abs(time - picture.time) <= REACH_S ? picture.blob : null;
  }

  /**
   * Gets the missing pictures, from this time on and then the ones before it:
   * first some for every moment, then the frames in between
   */
  collect(from: number) {
    clearTimeout(this.held);
    this.holding = false;
    // Nobody looks while the app isn't on screen
    if (this.closed || document.hidden) return this.rest();
    if (!this.duration) {
      // It goes on once it has loaded
      this.from = from;
      this.reader ??= this.open();
      return;
    }
    let start = this.missing(from, REACH_S) ?? this.missing(0, REACH_S);
    this.fine = start === null;
    if (this.fine && this.rounds < FINE_ROUNDS) start = this.missing(from, FINE_S) ?? this.missing(0, FINE_S);
    if (start === null) return this.rest();
    this.from = start;
    this.reader ??= this.open();
    if (!this.reader.duration) return;
    this.since = performance.now();
    // The gaps between frames are too short to jump from one to the next
    this.until = (!this.fine && this.pictures[this.after(start)]?.time) || Infinity;
    this.reader.currentTime = start;
    // Rejected when it is paused before it starts
    this.reader.play().catch(() => undefined);
  }

  /** As `collect`, for every movement of a drag that finds no picture */
  hurry(time: number) {
    const at = this.reader?.currentTime ?? -Infinity;
    const comes = time >= this.from && time - at < SOON_S && at < this.until;
    if (this.reader && (comes || performance.now() - this.since < TURN_MS)) return;
    // From a little before, as the drag may go either way
    this.collect(Math.max(0, time - SOON_S / 2));
  }

  /** Leaves the phone to the video itself for a while: until `collect`, or for this long */
  hold(ms?: number) {
    clearTimeout(this.held);
    this.holding = true;
    this.reader?.pause();
    if (ms === undefined || this.closed) return;
    this.held = setTimeout(() => this.collect(this.reader?.duration ? this.reader.currentTime : this.from), ms);
  }

  /** Leaves the phone's decoder to the video itself */
  rest() {
    clearTimeout(this.held);
    if (!this.reader) return;
    this.reader.cancelVideoFrameCallback(this.callback);
    this.reader.onloadedmetadata = this.reader.onended = null;
    this.reader.pause();
    this.reader.removeAttribute('src');
    this.reader.load();
    this.reader = undefined;
  }

  close() {
    this.closed = true;
    this.rest();
    this.pictures = [];
  }

  private open(): HTMLVideoElement {
    const reader = document.createElement('video');
    reader.muted = true;
    reader.playsInline = true;
    reader.preload = 'auto';
    reader.defaultPlaybackRate = reader.playbackRate = this.rate;
    reader.onloadedmetadata = () => {
      this.duration = reader.duration;
      if (!this.holding) this.collect(this.from);
    };
    reader.onended = () => this.finish(0);
    const watch = () => {
      this.callback = reader.requestVideoFrameCallback((_now, { mediaTime }) => {
        watch();
        // Still one from before the jump
        if (reader.seeking) return;
        this.add(reader, mediaTime);
        if (mediaTime >= this.until && !this.holding) this.finish(mediaTime);
      });
    };
    watch();
    reader.src = this.url;
    return reader;
  }

  private triesOf(part: number): number {
    return this.tries.get(part) ?? 0;
  }

  /** Step by step, as the frames under way come at the old speed */
  private pace(video: HTMLVideoElement, factor: number) {
    if (video !== this.reader) return;
    this.rate = Math.max(SLOWEST, Math.min(this.rate * factor, RATE));
    video.playbackRate = this.rate;
  }

  private finish(at: number) {
    const part = key(this.from);
    if (this.fine) this.rounds++;
    else this.tries.set(part, this.triesOf(part) + 1);
    this.collect(at);
  }

  private draw(canvas: OffscreenCanvas, video: HTMLVideoElement): Promise<Blob> {
    try {
      canvas.getContext('2d', { willReadFrequently: true })!.drawImage(video, 0, 0, canvas.width, canvas.height);
      return canvas.convertToBlob({ type: 'image/jpeg', quality: QUALITY });
    } catch (error) {
      return Promise.reject(error);
    }
  }

  /** Where the first part without pictures begins, from this time on; null when there is none */
  private missing(from: number, reach: number): number | null {
    const end = this.duration;
    let at = from;
    for (let index = Math.max(0, this.after(from) - 1); ; index++) {
      const next = this.pictures[index]?.time ?? end;
      // Before the first picture, or after one that doesn't reach the next
      if (next - at > reach && (reach === FINE_S || this.triesOf(key(at)) < TRIES)) return at;
      if (index >= this.pictures.length) return null;
      at = Math.max(at, next);
    }
  }

  /** Index of the first picture after this time */
  private after(time: number): number {
    let low = 0;
    let high = this.pictures.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.pictures[middle].time > time) high = middle;
      else low = middle + 1;
    }
    return low;
  }
}

const key = (time: number) => Math.round(time * 20);
