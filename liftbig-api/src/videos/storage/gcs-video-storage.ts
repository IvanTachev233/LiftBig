import { File, Storage } from '@google-cloud/storage';
import { request } from 'node:https';
import { UploadFile, VideoStorage, VideoStorageError } from './video-storage';

// A phone waits for these answers, so one that hangs is given up
const REQUEST_TIMEOUT_MS = 10_000;
const TOTAL_TIMEOUT_S = 15;

// Google's answer to ending a session, and its answers for one that no longer
// works (its page "Resumable uploads")
const SESSION_ENDED = [499, 404, 410];

// The bucket from infra/modules/video-bucket. No key file: on Cloud Run the
// library calls Google as the service's identity, and has the IAM API sign
// links as that same identity.
export class GcsVideoStorage extends VideoStorage {
  readonly configured = true;
  private readonly storage = new Storage({
    timeout: REQUEST_TIMEOUT_MS,
    retryOptions: { totalTimeout: TOTAL_TIMEOUT_S },
  });

  constructor(private readonly bucketName: string) {
    super();
  }

  startSession({ key, contentType, sizeBytes }: UploadFile): Promise<string> {
    return this.call('startSession', async () => {
      const [url] = await this.file(key).createResumableUpload({
        metadata: { contentType, contentLength: sizeBytes },
        // 0: only while there is no such object
        preconditionOpts: { ifGenerationMatch: 0 },
      });
      return url;
    });
  }

  endSession(url: string): Promise<void> {
    return this.call('endSession', async () => {
      const code = await sendEmptyDelete(url);
      if (!SESSION_ENDED.includes(code)) {
        throw Object.assign(new Error('Session not ended'), { code });
      }
    });
  }

  sizeOf(key: string): Promise<number | null> {
    return this.call('sizeOf', async () => {
      try {
        const [{ size }] = await this.file(key).getMetadata();
        return Number(size);
      } catch (error) {
        if (codeOf(error) === 404) return null;
        throw error;
      }
    });
  }

  playbackUrl(key: string, expiresAt: Date): Promise<string> {
    return this.call('playbackUrl', async () => {
      const [url] = await this.file(key).getSignedUrl({
        version: 'v4',
        action: 'read',
        expires: expiresAt,
      });
      return url;
    });
  }

  delete(key: string): Promise<void> {
    return this.call('delete', async () => {
      await this.file(key).delete({ ignoreNotFound: true });
    });
  }

  private file(key: string): File {
    return this.storage.bucket(this.bucketName).file(key);
  }

  private async call<T>(operation: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      // Not passed on as the cause: see VideoStorageError
      throw new VideoStorageError(operation, codeOf(error));
    }
  }
}

// The library can't end a session. Not fetch, which leaves out the
// Content-Length that Google asks for. The address itself is the permission.
function sendEmptyDelete(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    request(
      url,
      {
        method: 'DELETE',
        headers: { 'Content-Length': 0 },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
      (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      },
    )
      .on('error', reject)
      .end();
  });
}

function codeOf(error: unknown): number | string | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'number' || typeof code === 'string' ? code : null;
}
