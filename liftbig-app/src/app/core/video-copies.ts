import { InjectionToken } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';

/** Whole files of uploaded videos (VideoCopiesPlugin.java); Android only */
interface VideoCopiesPlugin {
  path(options: { id: string }): Promise<{ path?: string }>;
  download(options: { id: string; url: string }): Promise<{ path: string }>;
  stop(options: { id: string }): Promise<void>;
  keep(options: { id: string; file: string }): Promise<void>;
  remove(options: { id: string }): Promise<void>;
}

/**
 * The uploaded videos watched or uploaded last, by the video's id, in a part
 * of the phone's storage that Android may clear. They go with the video's
 * still: `VideoStills.remove` deletes both. Specs replace it with a fake.
 */
export interface VideoCopies {
  available: boolean;
  /** Address for a player; null without a copy */
  url(id: string): Promise<string | null>;
  /** Gets the whole video from a playback link, which is not kept; rejects when stopped or cut off, and goes on from there the next time */
  download(id: string, url: string): Promise<string>;
  stop(id: string): Promise<void>;
  /** Takes over a clip from the recorder's folder */
  keep(id: string, file: string): Promise<void>;
  /** For a copy that is no good; one of a deleted video goes with its still */
  remove(id: string): Promise<void>;
}

export const VIDEO_COPIES = new InjectionToken<VideoCopies>('VIDEO_COPIES', {
  providedIn: 'root',
  factory: () => {
    const plugin = registerPlugin<VideoCopiesPlugin>('VideoCopies');
    return {
      available: Capacitor.getPlatform() === 'android',
      url: async (id) => {
        const { path } = await plugin.path({ id });
        return path ? Capacitor.convertFileSrc(path) : null;
      },
      download: async (id, url) => Capacitor.convertFileSrc((await plugin.download({ id, url })).path),
      stop: (id) => plugin.stop({ id }),
      keep: (id, file) => plugin.keep({ id, file }),
      remove: (id) => plugin.remove({ id }),
    };
  },
});
