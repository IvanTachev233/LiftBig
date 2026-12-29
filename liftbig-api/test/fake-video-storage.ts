import { randomUUID } from 'node:crypto';
import {
  UploadFile,
  VideoStorage,
  VideoStorageError,
} from '../src/videos/storage/video-storage';

type Operation =
  | 'startSession'
  | 'endSession'
  | 'sizeOf'
  | 'playbackUrl'
  | 'delete';

// The bucket for e2e tests. The phone's side is arrive(): the whole file comes
// in through one of the sessions, as Cloud Storage would take it.
export class FakeVideoStorage extends VideoStorage {
  configured = true;
  // Object key by session address, in the order they were started
  readonly sessions = new Map<string, string>();
  readonly started: UploadFile[] = [];
  // Size by object key
  readonly files = new Map<string, number>();
  private readonly failing = new Set<Operation>();
  private during: (() => Promise<void>) | null = null;

  reset(): void {
    this.configured = true;
    this.sessions.clear();
    this.started.length = 0;
    this.files.clear();
    this.failing.clear();
    this.during = null;
  }

  arrive(url: string, sizeBytes: number): void {
    const key = this.sessions.get(url);
    if (!key) throw new Error('No such session');
    // ifGenerationMatch 0: a session can't replace a file
    if (!this.files.has(key)) this.files.set(key, sizeBytes);
  }

  fail(...operations: Operation[]): void {
    for (const operation of operations) this.failing.add(operation);
  }

  work(): void {
    this.failing.clear();
  }

  // Runs while the next session is being started
  duringNextStart(action: () => Promise<void>): void {
    this.during = action;
  }

  async startSession(file: UploadFile): Promise<string> {
    this.check('startSession');
    this.started.push(file);
    const url = `https://storage.example/upload?upload_id=${randomUUID()}`;
    this.sessions.set(url, file.key);
    const action = this.during;
    this.during = null;
    await action?.();
    return url;
  }

  endSession(url: string): Promise<void> {
    return this.answer('endSession', () => void this.sessions.delete(url));
  }

  sizeOf(key: string): Promise<number | null> {
    return this.answer('sizeOf', () => this.files.get(key) ?? null);
  }

  playbackUrl(key: string, expiresAt: Date): Promise<string> {
    return this.answer(
      'playbackUrl',
      () =>
        `https://storage.example/${key}?signature=${randomUUID()}&until=${expiresAt.getTime()}`,
    );
  }

  delete(key: string): Promise<void> {
    return this.answer('delete', () => void this.files.delete(key));
  }

  private check(operation: Operation): void {
    if (this.failing.has(operation)) {
      throw new VideoStorageError(operation, 503);
    }
  }

  private answer<T>(operation: Operation, result: () => T): Promise<T> {
    return new Promise((resolve) => {
      this.check(operation);
      resolve(result());
    });
  }
}
