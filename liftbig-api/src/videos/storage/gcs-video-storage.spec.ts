const file = {
  createResumableUpload: jest.fn(),
  getMetadata: jest.fn(),
  getSignedUrl: jest.fn(),
  delete: jest.fn(),
};
const fileOf = jest.fn(() => file);
const bucket = jest.fn(() => ({ file: fileOf }));

jest.mock('@google-cloud/storage', () => ({
  Storage: jest.fn().mockImplementation(() => ({ bucket })),
}));

const requestTo = jest.fn();
jest.mock('node:https', () => ({
  request: (...args: unknown[]): unknown => requestTo(...args),
}));

import { EventEmitter } from 'node:events';
import { GcsVideoStorage } from './gcs-video-storage';
import { VideoStorageError } from './video-storage';

describe('GcsVideoStorage', () => {
  const storage = new GcsVideoStorage('my-videos');

  beforeEach(() => jest.clearAllMocks());

  it("starts a session for one type and size that can't replace a file", async () => {
    file.createResumableUpload.mockResolvedValue(['https://session']);
    const url = await storage.startSession({
      key: 'videos/a',
      contentType: 'video/mp4',
      sizeBytes: 42,
    });
    expect(url).toBe('https://session');
    expect(bucket).toHaveBeenCalledWith('my-videos');
    expect(fileOf).toHaveBeenCalledWith('videos/a');
    expect(file.createResumableUpload).toHaveBeenCalledWith({
      metadata: { contentType: 'video/mp4', contentLength: 42 },
      preconditionOpts: { ifGenerationMatch: 0 },
    });
  });

  it('gives the size of a file, also when Google sends it as text', async () => {
    file.getMetadata.mockResolvedValue([{ size: '42' }]);
    expect(await storage.sizeOf('videos/a')).toBe(42);
  });

  it("gives no size for a file that isn't there", async () => {
    file.getMetadata.mockRejectedValue(
      Object.assign(new Error('No such object'), { code: 404 }),
    );
    expect(await storage.sizeOf('videos/a')).toBeNull();
  });

  it('signs a read link with an end', async () => {
    file.getSignedUrl.mockResolvedValue(['https://link']);
    const expires = new Date('2026-12-29T12:00:00Z');
    expect(await storage.playbackUrl('videos/a', expires)).toBe('https://link');
    expect(file.getSignedUrl).toHaveBeenCalledWith({
      version: 'v4',
      action: 'read',
      expires,
    });
  });

  it("deletes a file, also one that isn't there", async () => {
    file.delete.mockResolvedValue([]);
    await storage.delete('videos/a');
    expect(file.delete).toHaveBeenCalledWith({ ignoreNotFound: true });
  });

  describe('ending a session', () => {
    const SESSION = 'https://storage.example/?upload_id=secret';

    // Google's answer to the request: a status, or an error on the way
    const answer = (result: number | Error) =>
      requestTo.mockImplementation(
        (_url: string, _options: object, done: (res: object) => void) => {
          const sent = Object.assign(new EventEmitter(), {
            end: () =>
              setImmediate(() => {
                if (typeof result === 'number') {
                  done({ statusCode: result, resume: jest.fn() });
                } else {
                  sent.emit('error', result);
                }
              }),
          });
          return sent;
        },
      );

    it("sends an empty DELETE to the session's address", async () => {
      answer(499);
      await storage.endSession(SESSION);
      expect(requestTo).toHaveBeenCalledTimes(1);
      const [url, options] = requestTo.mock.calls[0] as [string, object];
      expect(url).toBe(SESSION);
      expect(options).toMatchObject({
        method: 'DELETE',
        headers: { 'Content-Length': 0 },
      });
    });

    it.each([404, 410])(
      'is fine with one that has ended (%i)',
      async (code) => {
        answer(code);
        await expect(storage.endSession(SESSION)).resolves.toBeUndefined();
      },
    );

    it.each([
      [503, 503],
      [
        Object.assign(new Error(`failed: ${SESSION}`), { code: 'ECONNRESET' }),
        'ECONNRESET',
      ],
    ])('fails without the address in its error', async (result, code) => {
      answer(result);
      const error = await storage.endSession(SESSION).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(VideoStorageError);
      expect(error).toMatchObject({ operation: 'endSession', code });
      expect(
        JSON.stringify(error) + String((error as Error).stack),
      ).not.toMatch(/secret/);
    });
  });

  it('keeps links in an error of the library out of its own', async () => {
    const link = 'https://storage.example/?upload_id=secret';
    for (const mock of Object.values(file)) {
      mock.mockRejectedValue(
        Object.assign(new Error(`failed: ${link}`), {
          code: 503,
          config: { url: link },
        }),
      );
    }
    for (const call of [
      () => storage.startSession({ key: 'a', contentType: 'b', sizeBytes: 1 }),
      () => storage.sizeOf('a'),
      () => storage.playbackUrl('a', new Date()),
      () => storage.delete('a'),
    ]) {
      const error = await call().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(VideoStorageError);
      expect(error).toMatchObject({ code: 503 });
      expect((error as Error).cause).toBeUndefined();
      expect(
        JSON.stringify(error) + String((error as Error).stack),
      ).not.toMatch(/secret/);
    }
  });
});
