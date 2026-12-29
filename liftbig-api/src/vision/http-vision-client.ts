import { Logger } from '@nestjs/common';
// The package's `require` entry; its default one is ESM, which Jest can't load
import createClient from 'openapi-fetch/dist/index.cjs';
import type { paths } from './vision-v1';
import {
  CreatedJob,
  CreateJobRequest,
  VisionClient,
  VisionError,
  VisionJob,
} from './vision-client';

const TIMEOUT_MS = 10_000;

// Calls Vision with the types generated from its contract. The log gets the
// status and Vision's error code, never the key, a subject id or an upload URL.
export class HttpVisionClient extends VisionClient {
  private readonly logger = new Logger('Vision');
  private readonly api: ReturnType<typeof createClient<paths>>;

  constructor(baseUrl: string, apiKey: string) {
    super();
    this.api = createClient<paths>({
      baseUrl,
      headers: { Authorization: `Bearer ${apiKey}` },
    });
  }

  async createJob(
    body: CreateJobRequest,
    idempotencyKey: string,
  ): Promise<CreatedJob> {
    const { data, error, response } = await this.api
      .POST('/v1/jobs', {
        params: { header: { 'Idempotency-Key': idempotencyKey } },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      .catch((reason: unknown) => this.noAnswer('createJob', reason));
    if (!data) throw this.refused('createJob', response.status, error);
    if (data.status !== 'awaiting_upload') return { job: data, upload: null };
    if (!('upload' in data) || data.upload?.mode !== 'resumable') {
      throw this.refused('createJob', response.status, {
        code: 'no resumable upload',
      });
    }
    return { job: data, upload: data.upload };
  }

  async getJob(jobId: string): Promise<VisionJob | null> {
    const { data, error, response } = await this.api
      .GET('/v1/jobs/{jobId}', {
        params: { path: { jobId } },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      .catch((reason: unknown) => this.noAnswer('getJob', reason));
    if (response.status === 404) return null;
    if (!data) throw this.refused('getJob', response.status, error);
    return data;
  }

  // A network error, a timeout or a body that isn't JSON. The error's text can
  // quote the Authorization header or the body, so only its kind is logged.
  private noAnswer(call: string, reason: unknown): never {
    const { name, cause } = reason as Error & { cause?: { code?: string } };
    const kind = [name, cause?.code].filter(Boolean).join(' ');
    this.logger.error(`${call} got no usable answer: ${kind}`);
    throw new VisionError(`${call} got no usable answer`);
  }

  private refused(call: string, status: number, error: unknown): VisionError {
    const { code, requestId } = (error ?? {}) as Record<string, unknown>;
    const detail = JSON.stringify({ code, requestId }).slice(0, 200);
    this.logger.error(`${call} answered ${status}: ${detail}`);
    return new VisionError(`${call} answered ${status}`, status);
  }
}
