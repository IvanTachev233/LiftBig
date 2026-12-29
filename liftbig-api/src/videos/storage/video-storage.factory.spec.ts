import { GcsVideoStorage } from './gcs-video-storage';
import { NoVideoStorage } from './no-video-storage';
import { createVideoStorage } from './video-storage.factory';

describe('createVideoStorage', () => {
  const env = (values: Record<string, string | undefined>) => (name: string) =>
    values[name];

  it('uses the bucket in SET_VIDEO_BUCKET', () => {
    const storage = createVideoStorage(env({ SET_VIDEO_BUCKET: 'my-videos' }));
    expect(storage).toBeInstanceOf(GcsVideoStorage);
    expect(storage.configured).toBe(true);
  });

  it.each([{}, { SET_VIDEO_BUCKET: '' }])('is off without it', (values) => {
    const storage = createVideoStorage(env(values));
    expect(storage).toBeInstanceOf(NoVideoStorage);
    expect(storage.configured).toBe(false);
  });
});
