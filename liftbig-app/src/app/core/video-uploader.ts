import { InjectionToken } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';

export interface VideoUpload {
  /** The set's id, so a set has at most one upload */
  id: string;
  /** The resumable session. It works for anyone who has it: never log or store it on this side */
  url: string;
  /** File name in the recorder's folder */
  file: string;
  contentType: string;
  /** Shown in the phone's notification */
  title: string;
}

/**
 * Why the phone gave an upload up: storage no longer knows the session, the
 * clip isn't there, or the job ended without a result (e.g. Stop in Android's
 * list of active apps)
 */
export type UploadFailure = 'session_gone' | 'file_missing' | 'stopped';

/** An upload as the phone knows it, also after a restart of the app */
export interface PhoneUpload {
  id: string;
  /** Which clip of the set it sends: a leftover can be of an earlier one */
  file: string;
  /** `done`: storage has nothing left to take. Whether the file has arrived is for the API to say */
  state: 'running' | 'done' | 'failed';
  failure?: UploadFailure;
  /** Bytes */
  sent: number;
  total: number;
}

/** Android only starts an upload while the app is on screen */
export type StartError = 'NOT_ON_SCREEN' | 'FILE_MISSING' | 'FAILED';

/** Sends clips in the background, also with the app closed (VideoUploadPlugin.java); Android only */
interface VideoUploadPlugin {
  allowNotifications(): Promise<void>;
  start(upload: VideoUpload): Promise<void>;
  list(): Promise<{ uploads: PhoneUpload[] }>;
  cancel(options: { id: string }): Promise<void>;
  forget(options: { id: string }): Promise<void>;
  addListener(event: 'change', listener: (upload: PhoneUpload) => void): Promise<PluginListenerHandle>;
}

/** What uploading a clip needs from the phone; specs replace it with a fake */
export interface VideoUploader {
  available: boolean;
  /** Whether the app is on screen */
  onScreen(): boolean;
  /** Asks to show the progress notification, once; uploads work without it */
  allowNotifications(): Promise<void>;
  /** Does nothing when this upload is already running, and replaces another one of the set. Rejects with a StartError as `code` */
  start(upload: VideoUpload): Promise<void>;
  /** Every upload not yet forgotten, whoever started it */
  list(): Promise<PhoneUpload[]>;
  /** Stops the upload and forgets it */
  cancel(id: string): Promise<void>;
  /** Drops the result of a finished upload */
  forget(id: string): Promise<void>;
  onChange(listener: (upload: PhoneUpload) => void): Promise<PluginListenerHandle>;
}

export const VIDEO_UPLOADER = new InjectionToken<VideoUploader>('VIDEO_UPLOADER', {
  providedIn: 'root',
  factory: () => {
    const plugin = registerPlugin<VideoUploadPlugin>('VideoUpload');
    return {
      available: Capacitor.getPlatform() === 'android',
      onScreen: () => !document.hidden,
      allowNotifications: () => plugin.allowNotifications(),
      start: (upload) => plugin.start(upload),
      list: async () => (await plugin.list()).uploads,
      cancel: (id) => plugin.cancel({ id }),
      forget: (id) => plugin.forget({ id }),
      onChange: (listener) => plugin.addListener('change', listener),
    };
  },
});
