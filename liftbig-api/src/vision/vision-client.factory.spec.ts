import { VisionError } from './vision-client';
import { createVisionClient } from './vision-client.factory';

const client = (values: Record<string, string>) =>
  createVisionClient((name) => values[name]);

describe('createVisionClient', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it.each([
    ['nothing', {}],
    ['no key', { VISION_API_URL: 'https://vision.example' }],
    ['no address', { VISION_API_KEY: 'k' }],
  ])('refuses every call and sends none with %s set', async (_, values) => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock;
    await expect(client(values).getJob('job_1')).rejects.toBeInstanceOf(
      VisionError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('calls the configured address with the key', async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 'job_1', status: 'queued' }), {
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    global.fetch = fetchMock;
    const job = await client({
      VISION_API_URL: 'https://vision.example/',
      VISION_API_KEY: 'k',
    }).getJob('job_1');

    expect(job).toEqual({ id: 'job_1', status: 'queued' });
    const [sent] = fetchMock.mock.calls[0] as [Request];
    expect(sent.url).toBe('https://vision.example/v1/jobs/job_1');
    expect(sent.headers.get('Authorization')).toBe('Bearer k');
  });

  it('refuses a key no header can hold, without quoting it', () => {
    const values = { VISION_API_URL: 'https://vision.example' };
    let message = '';
    try {
      client({ ...values, VISION_API_KEY: 'first\nsecond' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('VISION_API_KEY');
    expect(message).not.toContain('first');
    // A line break after the value is easily stored with a secret
    expect(() => client({ ...values, VISION_API_KEY: 'k\n' })).not.toThrow();
  });

  it('refuses an address that would send the key unencrypted', () => {
    const values = { VISION_API_KEY: 'k' };
    expect(() =>
      client({ ...values, VISION_API_URL: 'http://vision.example' }),
    ).toThrow(/https/);
    expect(() => client({ ...values, VISION_API_URL: 'vision' })).toThrow(
      /VISION_API_URL/,
    );
    expect(() =>
      client({ ...values, VISION_API_URL: 'http://127.0.0.1:8080' }),
    ).not.toThrow();
  });
});
