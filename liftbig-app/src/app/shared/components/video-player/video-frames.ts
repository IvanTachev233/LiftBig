/** Times this close belong to the same frame; at 240 frames a second they are 4 ms apart */
const SAME_S = 0.0005;
/** Just before a frame, the one before it is on screen */
const JUST_BEFORE_S = 0.001;
/** A first guess, until the video shows how far its frames are apart */
const USUAL_GAP_S = 1 / 30;
/** The browser tells which frame it shows right after a jump; without word by then, it is still the same one */
const FRAME_WAIT_MS = 500;
/** Enough after a drag when a frame was already shown on the way: its exact time only matters to a step */
const SHORT_WAIT_MS = 50;

/**
 * Moves a video frame by frame. The web has no command for that, so it jumps
 * to a time and asks which frame is on screen. Frames can be unevenly far
 * apart, so it only counts two as neighbours once it knows that nothing is
 * between them. Frames seen while playing or on the way are remembered: over
 * those, five frames take one jump.
 */
export class VideoFrames {
  /** When the frame on screen begins */
  shown = 0;
  /** When the frames seen so far begin, in order */
  private seen: number[] = [];
  /** The smallest distance seen between two frames */
  private gap = Infinity;
  /** Whether `gap` was checked: played fast, a video doesn't show all its frames */
  private sure = false;

  // What is still to do; a drag replaces everything before it
  private steps = 0;
  private target: number | null = null;
  private work = Promise.resolve();
  private working = false;
  /** Goes up when the work under way no longer counts */
  private round = 0;
  private landing: { time: number; exact: boolean; framed: boolean; seeked: boolean; timer?: ReturnType<typeof setTimeout>; land: () => void } | null = null;
  private callback = 0;

  /** `onFrame` gets when the frame on screen begins, each time another one shows */
  constructor(
    private video: HTMLVideoElement,
    private onFrame: (time: number) => void,
  ) {
    this.listen();
    video.addEventListener('seeked', this.onSeeked);
  }

  /** Moves by this many frames, back if negative; done once everything asked for is */
  step(count: number): Promise<void> {
    this.steps += count;
    return this.start();
  }

  /** Moves to a time; while one jump is under way, only the latest time counts */
  moveTo(time: number): Promise<void> {
    this.steps = 0;
    this.target = time;
    return this.start();
  }

  /** Whether it goes to another time after this one */
  get goesOn(): boolean {
    return this.target !== null;
  }

  /** Forgets what is still to do */
  drop() {
    this.round++;
    this.steps = 0;
    this.target = null;
    this.landing?.land();
  }

  close() {
    this.drop();
    this.video.cancelVideoFrameCallback(this.callback);
    this.video.removeEventListener('seeked', this.onSeeked);
  }

  private start(): Promise<void> {
    if (!this.working) {
      this.working = true;
      this.work = this.run();
    }
    return this.work;
  }

  private async run() {
    try {
      while (this.target !== null || this.steps) {
        // Nothing to move in
        if (this.video.readyState < 1 || !Number.isFinite(this.video.duration)) return this.drop();
        const { target, steps } = this;
        if (target !== null) {
          // Steps asked for since then come after it
          this.target = null;
          await this.jump(target, false);
        } else {
          this.steps = 0;
          await this.walk(steps);
        }
      }
    } finally {
      // At once, so that nothing asked for right after is missed
      this.working = false;
    }
  }

  private async walk(count: number) {
    const round = this.round;
    const direction = Math.sign(count);
    for (let left = Math.abs(count); left > 0; ) {
      const known = this.known(direction, left);
      if (known.count) {
        // Into the frame, as its own beginning may be rounded into the one before
        await this.jump(known.time + this.gap / 2);
        left -= known.count;
      } else {
        if (!(await (direction > 0 ? this.next(round) : this.previous()))) return;
        left--;
      }
      if (round !== this.round || this.target !== null) return;
    }
  }

  /** How far the frames next to this one are known, up to `most`, and the last of them */
  private known(direction: number, most: number): { count: number; time: number } {
    let index = this.indexOf(this.shown);
    let count = 0;
    while (this.sure && count < most) {
      const distance = Math.abs(this.seen[index + direction] - this.seen[index]);
      // Also false past either end
      if (!this.adjacent(distance)) break;
      index += direction;
      count++;
    }
    return { count, time: this.seen[index] };
  }

  /** Whether frames this far apart have none between them */
  private adjacent(distance: number): boolean {
    return distance < this.gap * 1.25;
  }

  private async previous(): Promise<boolean> {
    const from = this.shown;
    if (from < JUST_BEFORE_S) return false;
    const distance = from - (await this.jump(from - JUST_BEFORE_S));
    if (distance < SAME_S) return false;
    this.gap = Math.min(this.gap, distance);
    this.sure = true;
    return true;
  }

  private async next(round: number): Promise<boolean> {
    const from = this.shown;
    const end = this.video.duration;
    const over = () => round !== this.round || this.target !== null;
    /** The latest time known to show this same frame, and the earliest later frame */
    let same = from;
    let later = 0;
    // Past the next frame's beginning, but not at the one after it
    let ahead = Math.max(JUST_BEFORE_S, 1.6 * Math.min(this.gap, 2 * USUAL_GAP_S));
    for (; !later; ahead *= 2) {
      const to = Math.min(from + ahead, end);
      const frame = await this.jump(to);
      if (over()) return false;
      if (frame > from + SAME_S) later = frame;
      else if (to >= end) return false;
      else same = to;
    }
    // It may have gone too far: look at what comes before
    while (!(this.sure && this.adjacent(later - from))) {
      const before = await this.jump(later - JUST_BEFORE_S);
      if (over()) return false;
      // The same frame again, without word from the browser, is no distance
      if (later - before < SAME_S) return true;
      this.gap = Math.min(this.gap, later - before);
      this.sure = true;
      if (before <= from + SAME_S) break;
      later = before;
      if (later - same < 4 * this.gap) continue;
      const middle = (same + later) / 2;
      const frame = await this.jump(middle);
      if (over()) return false;
      if (frame > from + SAME_S) later = frame;
      else same = middle;
    }
    if (Math.abs(this.shown - later) > SAME_S) await this.jump(later + this.gap / 2);
    return true;
  }

  /** Jumps to a time and gives when the frame it shows begins */
  private jump(time: number, exact = true): Promise<number> {
    const to = Math.max(0, Math.min(time, this.video.duration));
    // The browser has nothing to say about a jump to where it already is
    if (Math.abs(this.video.currentTime - to) < SAME_S) return Promise.resolve(this.shown);
    return new Promise((resolve) => {
      this.landing = {
        time: to,
        exact,
        framed: false,
        seeked: false,
        land: () => {
          clearTimeout(this.landing?.timer);
          this.landing = null;
          resolve(this.shown);
        },
      };
      this.video.currentTime = to;
    });
  }

  private onSeeked = () => {
    const landing = this.landing;
    if (!landing) return;
    landing.seeked = true;
    // The frame may have been shown before this event
    const into = landing.time - this.shown;
    if (this.sure && into > -SAME_S && into < this.gap) return landing.land();
    clearTimeout(landing.timer);
    landing.timer = setTimeout(landing.land, landing.framed && !landing.exact ? SHORT_WAIT_MS : FRAME_WAIT_MS);
  };

  private listen() {
    this.callback = this.video.requestVideoFrameCallback((_now, { mediaTime }) => {
      this.listen();
      this.remember(mediaTime);
      this.shown = mediaTime;
      this.onFrame(mediaTime);
      if (!this.landing) return;
      this.landing.framed = true;
      if (this.landing.seeked) this.landing.land();
    });
  }

  private remember(time: number) {
    const index = this.indexOf(time);
    if (Math.abs(this.seen[index] - time) < SAME_S) return;
    const at = this.seen[index] < time ? index + 1 : index;
    this.seen.splice(at, 0, time);
    for (const other of [this.seen[at - 1], this.seen[at + 1]]) {
      if (other !== undefined) this.gap = Math.min(this.gap, Math.abs(other - time));
    }
  }

  /** The seen frame nearest to this time */
  private indexOf(time: number): number {
    let low = 0;
    let high = this.seen.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.seen[middle] < time - SAME_S) low = middle + 1;
      else high = middle;
    }
    return Math.max(low, 0);
  }
}
