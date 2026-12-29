import type { components } from './vision-v1';

type Schemas = components['schemas'];

export type VisionJob = Schemas['Job'];
export type CreateJobRequest = Schemas['CreateJobRequest'];
export type ResumableUpload = Schemas['ResumableUpload'];

export interface CreatedJob {
  job: VisionJob;
  // Null when the job no longer waits for its video
  upload: ResumableUpload | null;
}

/** Vision refused a call, couldn't be reached or isn't configured. */
export class VisionError extends Error {
  constructor(
    message: string,
    // The HTTP status of the answer; null without one
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = 'VisionError';
  }
}

/**
 * LiftBig's calls to Vision's API (contracts/vision-v1.yaml); also the
 * injection token. A call that fails rejects with a VisionError.
 */
export abstract class VisionClient {
  /** Repeating a request with its key gives the same job for 24 hours */
  abstract createJob(
    request: CreateJobRequest,
    idempotencyKey: string,
  ): Promise<CreatedJob>;

  /** Null when Vision has no such job */
  abstract getJob(jobId: string): Promise<VisionJob | null>;
}
