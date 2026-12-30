import { PickedVideo, Recording, SetRecorder } from './set-recorder';

/** A 20 s, 40 MiB, 1080p clip stopped by the lifter */
export const recording = (changes: Partial<Recording> = {}): Recording => ({
  file: 'clip-1.mp4',
  durationMs: 20_000,
  sizeBytes: 40 * 1024 * 1024,
  width: 1920,
  height: 1080,
  recordedAt: '2026-12-28T10:00:00.000Z',
  stoppedBy: 'user',
  ...changes,
});

/** A 20 s, 40 MiB, 1080p video chosen from the phone */
export const picked = (changes: Partial<PickedVideo> = {}): PickedVideo => {
  const { stoppedBy: _none, ...video } = recording({ file: 'picked-1.mp4', recordedAt: '2026-12-20T09:00:00.000Z' });
  return { ...video, ...changes };
};

/** A phone with a camera, permission given, and `files` as its clip folder */
export class FakeSetRecorder implements SetRecorder {
  available = true;
  cameraAllowed = true;
  /** What the next recording gives: a clip, null when closed, or an error code */
  next: Recording | null | { code: string } = recording();
  /** What the picker gives: a video, null when closed, or an error code */
  nextPicked: PickedVideo | null | { code: string } = picked();
  files = new Set<string>();

  allowCamera = jasmine.createSpy('allowCamera').and.callFake(async () => this.cameraAllowed);
  record = jasmine.createSpy('record').and.callFake(async () => {
    const next = this.next;
    if (next && 'code' in next) throw next;
    if (next) this.files.add(next.file);
    return next;
  });
  pick = jasmine.createSpy('pick').and.callFake(async () => {
    const next = this.nextPicked;
    if (next && 'code' in next) throw next;
    if (next) this.files.add(next.file);
    return next;
  });
  url = jasmine.createSpy('url').and.callFake(async (file: string) => {
    if (!this.files.has(file)) throw new Error('no such clip');
    return `http://localhost/clips/${file}`;
  });
  remove = jasmine.createSpy('remove').and.callFake(async (file: string) => {
    this.files.delete(file);
  });
  keepOnly = jasmine.createSpy('keepOnly').and.callFake(async (files: string[]) => {
    this.files = new Set([...this.files].filter((f) => files.includes(f)));
  });
}
