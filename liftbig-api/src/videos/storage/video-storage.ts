export interface UploadFile {
  key: string;
  contentType: string;
  sizeBytes: number;
}

/**
 * A failed call to the bucket. Holds the operation and Google's status only:
 * the library's own errors can hold an address that works as a key.
 */
export class VideoStorageError extends Error {
  constructor(
    readonly operation: string,
    readonly code: number | string | null,
  ) {
    super(`Video storage: ${operation} failed (${code ?? 'no answer'})`);
  }
}

/**
 * The private bucket with users' set videos (ADR 0040); also the injection
 * token for the one in use. `configured` is false in an environment without a
 * bucket. Every method rejects with a VideoStorageError.
 */
export abstract class VideoStorage {
  abstract readonly configured: boolean;

  /**
   * The address of a new resumable session for exactly this file. It can't
   * replace a file that is already there.
   */
  abstract startSession(file: UploadFile): Promise<string>;

  /**
   * Ends a session, so nothing more can be sent to it; one that has already
   * ended is fine.
   */
  abstract endSession(url: string): Promise<void>;

  /** Size of the whole file in bytes; null while it isn't there */
  abstract sizeOf(key: string): Promise<number | null>;

  /** A link that plays the file until expiresAt */
  abstract playbackUrl(key: string, expiresAt: Date): Promise<string>;

  /** Deletes the file; one that isn't there is fine */
  abstract delete(key: string): Promise<void>;
}
