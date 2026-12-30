import { InjectionToken } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';

/** Where a still image is taken from: a clip in the recorder's folder, or a playback link, which is not kept */
export type StillSource = { file: string } | { url: string };

/** Small still images of videos (VideoStillsPlugin.java); Android only */
interface VideoStillsPlugin {
  make(options: { id: string; file?: string; url?: string }): Promise<{ path: string }>;
  path(options: { id: string }): Promise<{ path?: string }>;
  remove(options: { ids: string[] }): Promise<void>;
}

/** Still images by the video's id, in the app's private storage; specs replace it with a fake */
export interface VideoStills {
  available: boolean;
  /** Makes the video's still, or gives the one it has; rejects when no picture can be read */
  make(id: string, from: StillSource): Promise<string>;
  /** Address for an <img>; null without a still */
  url(id: string): Promise<string | null>;
  remove(ids: string[]): Promise<void>;
}

export const VIDEO_STILLS = new InjectionToken<VideoStills>('VIDEO_STILLS', {
  providedIn: 'root',
  factory: () => {
    const plugin = registerPlugin<VideoStillsPlugin>('VideoStills');
    return {
      available: Capacitor.getPlatform() === 'android',
      make: async (id, from) => Capacitor.convertFileSrc((await plugin.make({ id, ...from })).path),
      url: async (id) => {
        const { path } = await plugin.path({ id });
        return path ? Capacitor.convertFileSrc(path) : null;
      },
      remove: (ids) => plugin.remove({ ids }),
    };
  },
});
