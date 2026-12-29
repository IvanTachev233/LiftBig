import { GcsVideoStorage } from './gcs-video-storage';
import { NoVideoStorage } from './no-video-storage';
import { VideoStorage } from './video-storage';

// The private bucket when SET_VIDEO_BUCKET is set, else none (local runs, CI,
// an environment not set up yet). E2e tests override the provider.
export function createVideoStorage(
  env: (name: string) => string | undefined,
): VideoStorage {
  const bucket = env('SET_VIDEO_BUCKET');
  return bucket ? new GcsVideoStorage(bucket) : new NoVideoStorage();
}
