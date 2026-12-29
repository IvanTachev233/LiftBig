import { Injectable, computed, inject, signal } from '@angular/core';
import { AuthService } from './auth.service';
import { OUTBOX_PLATFORM } from './outbox.service';

/** `flags` of the user payload: every flag the API knows, as a boolean */
export interface FeatureFlags {
  /** Set videos analysed by Vision (pilot) */
  vision?: boolean;
}

const KEY_PREFIX = 'feature-flags.';

/**
 * The signed-in user's feature flags, from the profile payload
 * (ProfileService applies every answer). The last answer is kept per user on
 * the device, so a start without a connection still has it. A flag the API
 * doesn't send is off.
 */
@Injectable({ providedIn: 'root' })
export class FeatureFlagsService {
  private auth = inject(AuthService);
  private storage = inject(OUTBOX_PLATFORM).storage;

  private flags = signal<Record<string, FeatureFlags>>({});
  private ready: Promise<void> | null = null;
  private writes: Promise<unknown> = Promise.resolve();

  readonly vision = computed(() => {
    const userId = this.auth.currentUser()?.id;
    return !!userId && this.flags()[userId]?.vision === true;
  });

  /** Loads stored flags; safe to call more than once */
  start(): Promise<void> {
    this.ready ??= this.load();
    return this.ready;
  }

  /** Takes the flags of a payload; an older API sends none, which means all off */
  apply(userId: string, flags: FeatureFlags | undefined) {
    // Nothing to turn off, so nothing to store
    if (!flags && !this.flags()[userId]) return;
    this.flags.update((all) => ({ ...all, [userId]: flags ?? {} }));
    void this.write(() => this.storage.set({ key: KEY_PREFIX + userId, value: JSON.stringify(flags ?? {}) }));
  }

  /** Drops a user's flags for good, e.g. once their account is deleted */
  forget(userId: string): Promise<void> {
    this.flags.update((all) => ({ ...all, [userId]: {} }));
    return this.write(() => this.storage.remove({ key: KEY_PREFIX + userId }));
  }

  private async load() {
    try {
      const { keys } = await this.storage.keys();
      for (const key of keys.filter((k) => k.startsWith(KEY_PREFIX))) {
        const { value } = await this.storage.get({ key });
        const stored = JSON.parse(value ?? '{}') as FeatureFlags;
        // An answer that came meanwhile is newer than the stored one
        this.flags.update((all) => ({ [key.slice(KEY_PREFIX.length)]: stored, ...all }));
      }
    } catch {
      // Storage unavailable: off until the API answers
    }
  }

  /** Writes run one after another and never reject */
  private write(operation: () => Promise<unknown>): Promise<void> {
    const write = this.writes.then(operation).then(
      () => undefined,
      () => undefined,
    );
    this.writes = write;
    return write;
  }
}
