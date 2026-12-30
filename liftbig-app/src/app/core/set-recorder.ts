import { InjectionToken } from '@angular/core';
import { Capacitor, PermissionState, registerPlugin } from '@capacitor/core';

export interface RecorderLimits {
  maxDurationMs: number;
  maxSizeBytes: number;
}

/** A finished recording in the app's private storage */
export interface Recording {
  /** File name inside the recorder's own folder, never a path */
  file: string;
  durationMs: number;
  sizeBytes: number;
  /** Of the frames as stored, in pixels; how the phone was held is saved apart from them. Missing when unreadable */
  width?: number;
  height?: number;
  /** When recording started, ISO 8601 in UTC */
  recordedAt: string;
  /** Why it ended: the Stop button, a limit, or the app left the screen */
  stoppedBy: 'user' | 'duration' | 'size' | 'interrupted';
}

/** A video chosen from the phone, copied into the same folder without its location */
export type PickedVideo = Omit<Recording, 'stoppedBy'>;

export type RecorderError = 'NO_CAMERA' | 'NO_SPACE' | 'FAILED';

/** `UNREADABLE`: not a video this phone can read, or one that can't be stored as MP4 */
export type PickError = 'TOO_LONG' | 'TOO_LARGE' | 'UNREADABLE' | 'NO_SPACE' | 'FAILED';

/** The native camera screen and video picker (SetRecorderPlugin.java); Android only */
interface SetRecorderPlugin {
  requestPermissions(options: {
    permissions: ('camera' | 'microphone')[];
  }): Promise<{ camera: PermissionState; microphone: PermissionState }>;
  record(limits: RecorderLimits): Promise<{ recording?: Recording }>;
  pick(limits: RecorderLimits): Promise<{ video?: PickedVideo }>;
  clipPath(options: { file: string }): Promise<{ path: string }>;
  removeClip(options: { file: string }): Promise<void>;
  keepOnly(options: { files: string[] }): Promise<void>;
}

/** What filming a set needs from the phone; specs replace it with a fake */
export interface SetRecorder {
  available: boolean;
  /** Asks for the camera, then the microphone; true when the camera is allowed */
  allowCamera(): Promise<boolean>;
  /**
   * Films at 1080p, or at the best below it on a phone without it. Null when
   * closed without filming. Rejects with a RecorderError as `code`
   */
  record(limits: RecorderLimits): Promise<Recording | null>;
  /**
   * Opens the system's video picker, which needs no permission, and copies the
   * chosen video; the original stays as it is. Null when closed without a
   * choice. Rejects with a PickError as `code`
   */
  pick(limits: RecorderLimits): Promise<PickedVideo | null>;
  /** Address the app's own <video> can play the clip from; rejects when the file is gone */
  url(file: string): Promise<string>;
  remove(file: string): Promise<void>;
  /** Deletes every clip file not listed, e.g. one left by a killed app */
  keepOnly(files: string[]): Promise<void>;
}

export const SET_RECORDER = new InjectionToken<SetRecorder>('SET_RECORDER', {
  providedIn: 'root',
  factory: () => {
    const plugin = registerPlugin<SetRecorderPlugin>('SetRecorder');
    return {
      available: Capacitor.getPlatform() === 'android',
      allowCamera: async () => {
        const { camera } = await plugin.requestPermissions({ permissions: ['camera'] });
        if (camera !== 'granted') return false;
        // Without the microphone the clip just has no sound
        await plugin.requestPermissions({ permissions: ['microphone'] });
        return true;
      },
      record: async (limits) => (await plugin.record(limits)).recording ?? null,
      pick: async (limits) => (await plugin.pick(limits)).video ?? null,
      url: async (file) => Capacitor.convertFileSrc((await plugin.clipPath({ file })).path),
      remove: (file) => plugin.removeClip({ file }),
      keepOnly: (files) => plugin.keepOnly({ files }),
    };
  },
});
