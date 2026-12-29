import { Logger } from '@nestjs/common';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { HttpVisionClient } from './http-vision-client';
import { CreateJobRequest } from './vision-client';

const REQUEST: CreateJobRequest = {
  lift: 'squat',
  features: ['rep_count'],
  subjectId: 'subject',
  trainingAllowed: false,
  video: { contentType: 'video/mp4', sizeBytes: 1, uploadMode: 'resumable' },
};

const json = (status: number, body: object) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// The rest is covered over real HTTP in test/set-media-upload.e2e-spec.ts
describe('HttpVisionClient', () => {
  const realFetch = global.fetch;
  let logged: jest.SpyInstance;

  const answer = (response: () => Promise<Response>) => {
    global.fetch = jest.fn(response);
    return new HttpVisionClient('https://vision.example', 'secret-key');
  };

  beforeEach(() => {
    logged = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => {
    global.fetch = realFetch;
    jest.restoreAllMocks();
  });

  it('finds no job when Vision answers 404', async () => {
    const vision = answer(() =>
      Promise.resolve(json(404, { code: 'not_found' })),
    );
    await expect(vision.getJob('job_1')).resolves.toBeNull();
    expect(logged).not.toHaveBeenCalled();
  });

  it('rejects a waiting job without a resumable upload', async () => {
    const waiting = { id: 'job_1', status: 'awaiting_upload' };
    for (const upload of [undefined, { mode: 'single', url: 'https://x' }]) {
      const vision = answer(() =>
        Promise.resolve(json(201, { ...waiting, upload })),
      );
      await expect(vision.createJob(REQUEST, 'key-1234')).rejects.toMatchObject(
        { name: 'VisionError', status: 201 },
      );
    }
  });

  it('rejects when Vision answers something else than JSON', async () => {
    const vision = answer(() => Promise.resolve(new Response('<html>')));
    await expect(vision.getJob('job_1')).rejects.toMatchObject({
      name: 'VisionError',
    });
  });

  it('logs the kind of failure, never the text of the error', async () => {
    const cause = Object.assign(new Error(), { code: 'ECONNREFUSED' });
    const vision = answer(() =>
      Promise.reject(new TypeError('Bearer secret-key', { cause })),
    );
    await expect(vision.getJob('job_1')).rejects.toMatchObject({
      name: 'VisionError',
      status: null,
    });
    const text = JSON.stringify(logged.mock.calls);
    expect(text).toContain('TypeError ECONNREFUSED');
    expect(text).not.toContain('secret-key');
  });

  it('quotes nothing of an answer it cannot read', async () => {
    const vision = answer(() =>
      Promise.resolve(new Response('https://storage.example/upload_id=1')),
    );
    await expect(vision.getJob('job_1')).rejects.toMatchObject({
      name: 'VisionError',
    });
    expect(JSON.stringify(logged.mock.calls)).not.toContain('https:');
  });

  it('takes an error body of another shape', async () => {
    const vision = answer(() => Promise.resolve(json(502, { code: 502 })));
    await expect(vision.getJob('job_1')).rejects.toMatchObject({
      name: 'VisionError',
      status: 502,
    });
  });
});

it('vision-v1.d.ts is what contracts/vision-v1.yaml generates', () => {
  const root = join(__dirname, '../..');
  expect(() =>
    execFileSync('npm', ['run', 'vision:generate', '--', '--check'], {
      cwd: root,
      stdio: 'pipe',
    }),
  ).not.toThrow();
});
