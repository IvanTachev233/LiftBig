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

export type RecorderError = 'NO_CAMERA' | 'NO_SPACE' | 'FAILED';

/** The native camera screen (SetRecorderPlugin.java); Android only */
interface SetRecorderPlugin {
  requestPermissions(options: {
    permissions: ('camera' | 'microphone')[];
  }): Promise<{ camera: PermissionState; microphone: PermissionState }>;
  record(limits: RecorderLimits): Promise<{ recording?: Recording }>;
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
      url: async (file) => Capacitor.convertFileSrc((await plugin.clipPath({ file })).path),
      remove: (file) => plugin.removeClip({ file }),
      keepOnly: (files) => plugin.keepOnly({ files }),
    };
  },
});
