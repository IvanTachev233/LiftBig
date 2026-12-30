import { InjectionToken } from '@angular/core';
import { Capacitor, PluginListenerHandle, registerPlugin } from '@capacitor/core';

/** Whole files of uploaded videos, and pictures of every video (VideoCopiesPlugin.java); Android only */
interface VideoCopiesPlugin {
  path(options: { id: string }): Promise<{ path?: string }>;
  download(options: { id: string; url: string }): Promise<{ path: string }>;
  pictures(options: { id: string; file?: string }): Promise<{ path: string }>;
  addListener(
    event: 'progress',
    listener: (progress: { id: string; percent: number }) => void,
  ): Promise<PluginListenerHandle>;
  stop(options: { id: string }): Promise<void>;
  keep(options: { id: string; file: string }): Promise<void>;
  remove(options: { id: string }): Promise<void>;
}

/** The code of a rejected `download` when the phone has too little free space */
export const NO_ROOM = 'NO_ROOM';

/**
 * The uploaded videos watched or uploaded last, and the small pictures that
 * any video shows while the user drags, by the video's id. The phone deletes
 * them a day after `stop`; they are in a part of its storage that Android may
 * clear sooner. They go with the video's still: `VideoStills.remove` deletes
 * both. Specs replace it with a fake.
 */
export interface VideoCopies {
  available: boolean;
  /** Address for a player; null without a copy */
  url(id: string): Promise<string | null>;
  /** Gets the whole video from a playback link, which is not kept; rejects when stopped or cut off, and goes on from there the next time */
  download(id: string, url: string, onPercent: (percent: number) => void): Promise<string>;
  /**
   * Address of the file with its pictures, for `VideoPictures`; makes them unless they are there.
   * `file` is the clip in the recorder's folder, for a video that is only on this phone
   */
  pictures(id: string, file: string | undefined, onPercent: (percent: number) => void): Promise<string>;
  /** The user leaves the video: ends what is under way */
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
    const watched = async (id: string, onPercent: (percent: number) => void, work: () => Promise<{ path: string }>) => {
      // Not waited for: a `stop` that comes meanwhile must find the work begun
      const listener = plugin.addListener('progress', (progress) => {
        if (progress.id === id) onPercent(progress.percent);
      });
      try {
        return Capacitor.convertFileSrc((await work()).path);
      } finally {
        void listener.then((handle) => handle.remove()).catch(() => undefined);
      }
    };
    return {
      available: Capacitor.getPlatform() === 'android',
      url: async (id) => {
        const { path } = await plugin.path({ id });
        return path ? Capacitor.convertFileSrc(path) : null;
      },
      download: (id, url, onPercent) => watched(id, onPercent, () => plugin.download({ id, url })),
      pictures: (id, file, onPercent) => watched(id, onPercent, () => plugin.pictures({ id, file })),
      stop: (id) => plugin.stop({ id }),
      keep: (id, file) => plugin.keep({ id, file }),
      remove: (id) => plugin.remove({ id }),
    };
  },
});
