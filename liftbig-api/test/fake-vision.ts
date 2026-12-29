import { createHash, randomBytes } from 'node:crypto';
import {
  createServer,
  IncomingMessage,
  Server,
  ServerResponse,
} from 'node:http';
import { AddressInfo } from 'node:net';
import type { components } from '../src/vision/vision-v1';

type Schemas = components['schemas'];

interface StoredJob {
  job: Schemas['Job'];
  key: string | null;
  bodyHash: string;
  upload: Schemas['ResumableUpload'];
}

const REQUEST_FIELDS = [
  'lift',
  'features',
  'subjectId',
  'trainingAllowed',
  'equipment',
  'video',
  'clientReference',
];

const BASE32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const jobId = () =>
  'job_' + [...randomBytes(26)].map((byte) => BASE32[byte % 32]).join('');

// A Vision API over real HTTP for e2e tests: createJob and getJob as
// contracts/vision-v1.yaml describes them, with one tenant key. A repeated
// Idempotency-Key gives the first job back, another body under it a 409.
export class FakeVision {
  readonly apiKey = `vis_test_${randomBytes(12).toString('hex')}`;
  // Every request as it arrived, answered or not
  readonly requests: {
    method: string;
    path: string;
    authorization?: string;
    key?: string;
    body: string;
  }[] = [];
  private readonly jobs = new Map<string, StoredJob>();
  private readonly nextAnswers: (
    | { status: number; code: string }
    | 'lost'
    | (() => Promise<void>)
  )[] = [];
  private server: Server;

  async listen(): Promise<string> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((done) => this.server.listen(0, '127.0.0.1', done));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async close(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((done) => this.server.close(done));
  }

  reset(): void {
    this.requests.length = 0;
    this.jobs.clear();
    this.nextAnswers.length = 0;
  }

  // The next request gets this error and changes nothing
  refuseNext(status: number, code: string): void {
    this.nextAnswers.push({ status, code });
  }

  // The next request is carried out, but its answer never arrives
  loseNextAnswer(): void {
    this.nextAnswers.push('lost');
  }

  // Runs while the next request waits for its answer
  duringNext(action: () => Promise<void>): void {
    this.nextAnswers.push(action);
  }

  get created(): Schemas['CreateJobRequest'][] {
    return this.requests
      .filter((r) => r.method === 'POST')
      .map((r) => JSON.parse(r.body) as Schemas['CreateJobRequest']);
  }

  allJobs(): Schemas['Job'][] {
    return [...this.jobs.values()].map((stored) => stored.job);
  }

  // The video arrived, or the job ended
  setStatus(
    id: string,
    status: Schemas['JobStatus'],
    failure?: Schemas['Failure'],
  ): void {
    Object.assign(this.jobs.get(id)!.job, { status, failure });
  }

  // What 24 hours do to an Idempotency-Key
  forgetKeys(): void {
    for (const stored of this.jobs.values()) stored.key = null;
  }

  private async handle(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString();
    const path = req.url ?? '';
    const method = req.method ?? '';
    const key = req.headers['idempotency-key'] as string | undefined;
    const { authorization } = req.headers;
    this.requests.push({ method, path, authorization, key, body });

    const next = this.nextAnswers.shift();
    if (typeof next === 'function') await next();
    if (typeof next === 'object') {
      return this.problem(res, next.status, next.code);
    }
    if (authorization !== `Bearer ${this.apiKey}`) {
      return this.problem(res, 401, 'unauthorized');
    }

    let answer: { status: number; body: object };
    const found = this.jobs.get(path.replace('/v1/jobs/', ''));
    if (method === 'POST' && path === '/v1/jobs') {
      answer = this.createJob(body, key ?? null);
    } else if (method === 'GET' && found) {
      answer = { status: 200, body: found.job };
    } else {
      return this.problem(res, 404, 'not_found');
    }
    if (next === 'lost') {
      req.socket.destroy();
      return;
    }
    this.send(res, answer.status, 'application/json', answer.body);
  }

  private createJob(
    body: string,
    key: string | null,
  ): { status: number; body: object } {
    const request = JSON.parse(body) as Schemas['CreateJobRequest'];
    const known = (value: object, names: string[]) =>
      Object.keys(value).every((name) => names.includes(name));
    if (
      (key !== null && !/^[A-Za-z0-9._:-]{8,128}$/.test(key)) ||
      !/^[A-Za-z0-9._:-]{1,128}$/.test(request.subjectId) ||
      typeof request.trainingAllowed !== 'boolean' ||
      !known(request, REQUEST_FIELDS) ||
      !known(request.video, ['contentType', 'sizeBytes', 'uploadMode'])
    ) {
      return { status: 400, body: this.problemBody(400, 'invalid_request') };
    }
    const bodyHash = createHash('sha256').update(body).digest('hex');
    let stored = [...this.jobs.values()].find((j) => key && j.key === key);
    if (stored && stored.bodyHash !== bodyHash) {
      return {
        status: 409,
        body: this.problemBody(409, 'idempotency_conflict'),
      };
    }
    if (!stored) {
      const { lift, features, subjectId, trainingAllowed } = request;
      const id = jobId();
      const now = new Date().toISOString();
      stored = {
        key,
        bodyHash,
        job: {
          id,
          status: 'awaiting_upload',
          schemaVersion: '1.0',
          lift,
          features,
          subjectId,
          trainingAllowed,
          createdAt: now,
          updatedAt: now,
        },
        upload: {
          mode: 'resumable',
          method: 'PUT',
          url: `https://storage.example/upload?upload_id=${id}`,
          chunkMultipleBytes: 262144,
          expiresAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
        },
      };
      this.jobs.set(id, stored);
    }
    return stored.job.status === 'awaiting_upload'
      ? { status: 201, body: { ...stored.job, upload: stored.upload } }
      : { status: 200, body: stored.job };
  }

  private problemBody(status: number, code: string): Schemas['Problem'] {
    return {
      type: `https://vision-api.invalid/problems/${code}`,
      title: code,
      status,
      code,
      requestId: 'req_test',
    };
  }

  private problem(res: ServerResponse, status: number, code: string): void {
    const body = this.problemBody(status, code);
    this.send(res, status, 'application/problem+json', body);
  }

  private send(
    res: ServerResponse,
    status: number,
    type: string,
    body: object,
  ): void {
    res.writeHead(status, { 'Content-Type': type }).end(JSON.stringify(body));
  }
}
