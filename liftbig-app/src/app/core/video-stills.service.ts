import { Injectable, inject, signal } from '@angular/core';
import { AuthService } from './auth.service';
import { OUTBOX_PLATFORM } from './outbox.service';
import { SetClipsService } from './set-clips.service';
import { StillSource, VIDEO_STILLS } from './video-stills';

const KEY_PREFIX = 'video-stills.';
/** An upload that has arrived waits this long for its still before the phone's copy goes */
const MAX_WAIT_MS = 10_000;

/**
 * A small picture of each video, made on the phone and only kept there: of a
 * clip while its file is here, of an uploaded video when it is played. Which
 * user has which is stored, so the pictures go with their account.
 */
@Injectable({ providedIn: 'root' })
export class VideoStillsService {
  private phone = inject(VIDEO_STILLS);
  private auth = inject(AuthService);
  private storage = inject(OUTBOX_PLATFORM).storage;

  private urls = signal<Record<string, string>>({});
  // Those looked for in this run, with or without a result
  private asked = new Set<string>();
  // Removed, perhaps while their picture was being made
  private gone = new Set<string>();
  private changes: Promise<unknown> = Promise.resolve();

  constructor() {
    if (!this.phone.available) return;
    inject(SetClipsService).dropped$.subscribe(({ userId, videoIds, account }) => {
      if (account) void this.forget(userId);
      else if (videoIds) void this.remove(videoIds, userId);
    });
  }

  /** Address of the video's picture; undefined while there is none */
  urlOf(id: string | undefined): string | undefined {
    return id === undefined ? undefined : this.urls()[id];
  }

  /** Shows the pictures the phone has, and makes those of clips that have none yet */
  async show(videos: readonly { id: string; file?: string }[]): Promise<void> {
    if (!this.phone.available) return;
    for (const { id, file } of videos) {
      if (this.asked.has(id)) continue;
      this.asked.add(id);
      const url = await this.phone.url(id).catch(() => null);
      if (url) this.set(id, url);
      else if (file) await this.keep(id, { file });
    }
  }

  /** Makes the video's picture unless it has one; without one the app shows an icon */
  async keep(id: string, from: StillSource): Promise<void> {
    const userId = this.auth.currentUser()?.id;
    if (!this.phone.available || !userId || this.urls()[id]) return;
    this.gone.delete(id);
    // Stored first: a picture nobody knows of would never be deleted
    if (!(await this.change(userId, (ids) => (ids.includes(id) ? ids : [...ids, id])))) return;
    try {
      const url = await this.phone.make(id, from);
      if (this.gone.has(id)) await this.phone.remove([id]);
      else this.set(id, url);
    } catch {
      // An icon then
    }
  }

  /** As `keep`, but no longer than an upload can wait */
  async keepBeforeDeletion(id: string, file: string): Promise<void> {
    if (!this.phone.available) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const enough = new Promise<void>((resolve) => (timer = setTimeout(resolve, MAX_WAIT_MS)));
    await Promise.race([this.keep(id, { file }), enough]);
    clearTimeout(timer);
  }

  async remove(ids: readonly string[], userId = this.auth.currentUser()?.id): Promise<void> {
    if (!this.phone.available || !userId || !ids.length) return;
    for (const id of ids) this.gone.add(id);
    this.urls.update((all) => {
      const rest = { ...all };
      for (const id of ids) delete rest[id];
      return rest;
    });
    try {
      await this.phone.remove([...ids]);
      await this.change(userId, (known) => known.filter((id) => !ids.includes(id)));
    } catch {
      // Still in the list, so the next `keepOnly` tries again
    }
  }

  /** Deletes the signed-in user's pictures of videos that are gone, e.g. deleted on another device */
  async keepOnly(ids: readonly string[]): Promise<void> {
    const userId = this.auth.currentUser()?.id;
    if (!this.phone.available || !userId) return;
    const known = await this.known(userId);
    if (known) await this.remove(known.filter((id) => !ids.includes(id)), userId);
  }

  private async forget(userId: string): Promise<void> {
    const known = await this.changes.then(() => this.known(userId));
    if (known) await this.remove(known, userId);
  }

  private set(id: string, url: string) {
    this.urls.update((all) => ({ ...all, [id]: url }));
  }

  /** Null when it couldn't be read */
  private async known(userId: string): Promise<string[] | null> {
    try {
      const { value } = await this.storage.get({ key: KEY_PREFIX + userId });
      const ids: unknown = JSON.parse(value ?? '[]');
      return Array.isArray(ids) ? (ids as string[]) : [];
    } catch {
      return null;
    }
  }

  /** Changes run one after another; false when it couldn't be stored */
  private change(userId: string, edit: (ids: string[]) => string[]): Promise<boolean> {
    const change = this.changes.then(async () => {
      const before = await this.known(userId);
      if (!before) return false;
      const after = edit(before);
      const key = KEY_PREFIX + userId;
      try {
        if (after.length) await this.storage.set({ key, value: JSON.stringify(after) });
        else await this.storage.remove({ key });
        return true;
      } catch {
        return false;
      }
    });
    this.changes = change;
    return change;
  }
}
