import { VideoStorage, VideoStorageError } from './video-storage';

// No bucket configured (local runs, CI, an environment not set up yet): the
// API starts, and callers check `configured` before they ask for anything.
export class NoVideoStorage extends VideoStorage {
  readonly configured = false;

  startSession = () => this.refuse('startSession');
  endSession = () => this.refuse('endSession');
  sizeOf = () => this.refuse('sizeOf');
  playbackUrl = () => this.refuse('playbackUrl');
  delete = () => this.refuse('delete');

  private refuse(operation: string): Promise<never> {
    return Promise.reject(new VideoStorageError(operation, 'no bucket'));
  }
}
