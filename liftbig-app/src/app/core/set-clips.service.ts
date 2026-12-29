import { Injectable, computed, inject, signal } from '@angular/core';
import { AuthService } from './auth.service';
import { FeatureFlagsService } from './feature-flags.service';
import { OUTBOX_PLATFORM } from './outbox.service';
import { RecorderError, RecorderLimits, Recording, SET_RECORDER } from './set-recorder';

/** Longest and largest clip Vision takes (spec § Recording and upload) */
export const CLIP_LIMITS = { durationMs: 60_000, sizeBytes: 200 * 1024 * 1024 };

// The recorder stops itself a little before the limits, since the finished
// file is slightly longer and larger than what it measures while recording
const RECORDER_LIMITS: RecorderLimits = {
  maxDurationMs: CLIP_LIMITS.durationMs - 500,
  maxSizeBytes: CLIP_LIMITS.sizeBytes - 2 * 1024 * 1024,
};

/** The shorter side of a clip Vision can analyse */
const ANALYSED_MIN_SIDE = 1080;

/** Raise when the filming rules change, so they are shown again */
const RULES_VERSION = '2026-12-29.2';
// For a user with the analysis the sheet says more, so it's shown again once they get it
const RULES_WITH_ANALYSIS = `${RULES_VERSION}+analysis`;

/** A set's video, waiting on this phone; at most one per set */
export interface SetClip {
  setId: string;
  workoutId: string;
  /** File name in the recorder's folder */
  file: string;
  durationMs: number;
  sizeBytes: number;
  /** Of the frames, in pixels; below 1080p the clip can't be analysed. Missing when unknown */
  width?: number;
  height?: number;
  /** ISO 8601 in UTC */
  recordedAt: string;
}

export type FilmOutcome =
  /** `note` says why the recorder stopped by itself, or that the clip can't be analysed */
  | { status: 'linked'; note?: string }
  | { status: 'cancelled' }
  | { status: 'refused'; reason: string };

const KEY_PREFIX = 'set-clips.';
const RULES_PREFIX = 'filming-rules.';

const CAMERA_DENIED =
  "LiftBig needs the camera to film a set. Allow it for LiftBig in your phone's settings, then try again.";
const NOT_SAVED = "Couldn't save the video on this phone. Try again.";
const TOO_LONG = 'The video is longer than 60 seconds, so it was not kept.';
const TOO_LARGE = 'The video is larger than 200 MB, so it was not kept.';

const TOO_SMALL = "This phone's camera films below 1080p, so this video can't be analysed.";

const STOP_NOTES: Partial<Record<Recording['stoppedBy'], string>> = {
  duration: 'Recording stopped at 60 seconds, the longest a video can be.',
  size: 'Recording stopped at 200 MB, the largest a video can be.',
  interrupted: 'Recording stopped when LiftBig left the screen.',
};

const FAILURES: Record<RecorderError, string> = {
  NO_CAMERA: "Couldn't open the camera. Close other apps that use it and try again.",
  NO_SPACE: 'Not enough space on this phone for a video.',
  FAILED: "Couldn't film the set. Try again.",
};

/**
 * Films sets and keeps which clip belongs to which set, per user, on the
 * device. The files are in the app's private storage; nothing is uploaded
 * from here.
 */
@Injectable({ providedIn: 'root' })
export class SetClipsService {
  private auth = inject(AuthService);
  private storage = inject(OUTBOX_PLATFORM).storage;
  private recorder = inject(SET_RECORDER);
  private flags = inject(FeatureFlagsService);

  private clips = signal<Record<string, SetClip[]>>({});
  private ready: Promise<boolean> | null = null;
  private changes: Promise<unknown> = Promise.resolve();

  private readonly mine = computed(() => {
    const userId = this.auth.currentUser()?.id;
    return (userId && this.clips()[userId]) || [];
  });

  /** Whether this device can film sets at all */
  readonly available = this.recorder.available;

  /** Loads the stored links and deletes files without one; safe to call more than once */
  async start(): Promise<void> {
    await this.load();
  }

  forSet(setId: string): SetClip | undefined {
    return this.mine().find((clip) => clip.setId === setId);
  }

  /** How many videos of the workout's sets are on this phone; 0 until `start` has loaded them */
  countForWorkout(workoutId: string): number {
    return this.mine().filter((clip) => clip.workoutId === workoutId).length;
  }

  /**
   * Asks for the camera, films, and links the clip to the set in place of an
   * earlier one. `analysed`: the user could have this clip analysed, so say so
   * when it's too small for that; it's kept either way.
   */
  async film(target: Pick<SetClip, 'setId' | 'workoutId'> & { analysed?: boolean }): Promise<FilmOutcome> {
    const userId = this.auth.currentUser()?.id;
    if (!userId) return { status: 'cancelled' };
    if (!(await this.load())) return { status: 'refused', reason: NOT_SAVED };

    let recorded: Recording | null;
    try {
      if (!(await this.recorder.allowCamera())) return { status: 'refused', reason: CAMERA_DENIED };
      recorded = await this.recorder.record(RECORDER_LIMITS);
    } catch (error) {
      const code = (error as { code?: RecorderError } | null)?.code;
      return { status: 'refused', reason: (code && FAILURES[code]) || FAILURES.FAILED };
    }
    if (!recorded) return { status: 'cancelled' };

    const { file, durationMs, sizeBytes, width, height, recordedAt, stoppedBy } = recorded;
    const over =
      durationMs > CLIP_LIMITS.durationMs ? TOO_LONG : sizeBytes > CLIP_LIMITS.sizeBytes ? TOO_LARGE : undefined;
    if (over) {
      await this.deleteFiles([file]);
      return { status: 'refused', reason: over };
    }

    const { setId, workoutId } = target;
    const clip: SetClip = { setId, workoutId, file, durationMs, sizeBytes, width, height, recordedAt };
    if (!(await this.change(userId, (clips) => [...clips.filter((c) => c.setId !== setId), clip]))) {
      await this.deleteFiles([file]);
      return { status: 'refused', reason: NOT_SAVED };
    }
    const tooSmall = target.analysed && width && height && Math.min(width, height) < ANALYSED_MIN_SIDE;
    const note = [STOP_NOTES[stoppedBy], tooSmall && TOO_SMALL].filter(Boolean).join(' ');
    return note ? { status: 'linked', note } : { status: 'linked' };
  }

  /** Where the app can play the set's video from; null when there is none or its file is gone */
  async url(setId: string): Promise<string | null> {
    const clip = this.forSet(setId);
    return clip ? this.recorder.url(clip.file).catch(() => null) : null;
  }

  /** Deletes the set's video from the phone */
  remove(setId: string): Promise<void> {
    return this.drop((clip) => clip.setId === setId);
  }

  /** Deletes the workout's videos of sets it no longer has */
  keepSets(workoutId: string, setIds: string[]): Promise<void> {
    return this.drop((clip) => clip.workoutId === workoutId && !setIds.includes(clip.setId));
  }

  /** Whether the signed-in user has accepted the current filming rules */
  async rulesAccepted(): Promise<boolean> {
    try {
      const { value } = await this.storage.get({ key: this.rulesKey() });
      return value === RULES_WITH_ANALYSIS || (value === RULES_VERSION && !this.flags.vision());
    } catch {
      return false;
    }
  }

  async acceptRules(): Promise<void> {
    try {
      const value = this.flags.vision() ? RULES_WITH_ANALYSIS : RULES_VERSION;
      await this.storage.set({ key: this.rulesKey(), value });
    } catch {
      // Shown again next time
    }
  }

  /** Deletes a user's videos and rules for good, e.g. once their account is deleted */
  async forget(userId: string): Promise<void> {
    if (await this.load()) await this.change(userId, () => []);
    await this.storage.remove({ key: RULES_PREFIX + userId }).catch(() => undefined);
  }

  private rulesKey(): string {
    return RULES_PREFIX + this.auth.currentUser()?.id;
  }

  private async drop(gone: (clip: SetClip) => boolean) {
    const userId = this.auth.currentUser()?.id;
    if (!userId || !(await this.load()) || !this.clips()[userId]?.some(gone)) return;
    await this.change(userId, (clips) => clips.filter((clip) => !gone(clip)));
  }

  /** True once the stored links are known; a failed read is tried again on the next call */
  private load(): Promise<boolean> {
    this.ready ??= this.read().then((loaded) => {
      if (!loaded) this.ready = null;
      return loaded;
    });
    return this.ready;
  }

  private async read(): Promise<boolean> {
    const stored: Record<string, SetClip[]> = {};
    try {
      const { keys } = await this.storage.keys();
      for (const key of keys.filter((k) => k.startsWith(KEY_PREFIX))) {
        const { value } = await this.storage.get({ key });
        stored[key.slice(KEY_PREFIX.length)] = parse(value);
      }
    } catch {
      return false;
    }
    this.clips.set(stored);
    if (this.available) {
      const files = Object.values(stored).reduce<string[]>((all, clips) => [...all, ...clips.map((c) => c.file)], []);
      await this.recorder.keepOnly(files).catch(() => undefined);
    }
    return true;
  }

  /**
   * Stores the user's changed list, then shows it and deletes the files that
   * are no longer in it; false, with nothing changed, when it couldn't be
   * stored. Changes run one after another.
   */
  private change(userId: string, edit: (clips: SetClip[]) => SetClip[]): Promise<boolean> {
    const change = this.changes.then(async () => {
      const before = this.clips()[userId] ?? [];
      const after = edit(before);
      const key = KEY_PREFIX + userId;
      try {
        if (after.length) {
          await this.storage.set({ key, value: JSON.stringify(after) });
        } else {
          await this.storage.remove({ key });
        }
      } catch {
        return false;
      }
      this.clips.update((all) => ({ ...all, [userId]: after }));
      await this.deleteFiles(before.filter((clip) => !after.includes(clip)).map((clip) => clip.file));
      return true;
    });
    this.changes = change;
    return change;
  }

  // A file that can't be deleted now has no link, so the next start deletes it
  private async deleteFiles(files: string[]) {
    for (const file of files) await this.recorder.remove(file).catch(() => undefined);
  }
}

/** "their video" or "their 2 videos", for a question about deleting sets that have them */
export const theirVideos = (count: number) => (count === 1 ? 'their video' : `their ${count} videos`);

function parse(value: string | null): SetClip[] {
  try {
    const list: unknown = JSON.parse(value ?? '[]');
    return Array.isArray(list) ? (list as SetClip[]) : [];
  } catch {
    return [];
  }
}
