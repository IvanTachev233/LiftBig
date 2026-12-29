import { HttpVisionClient } from './http-vision-client';
import { VisionClient, VisionError } from './vision-client';

const LOCAL_HOSTS = ['localhost', '127.0.0.1'];

// Without VISION_API_URL and VISION_API_KEY (local runs, most tests, and any
// environment Vision isn't set up for) every call is refused and none is sent.
class DisabledVisionClient extends VisionClient {
  createJob(): Promise<never> {
    return this.refuse();
  }

  getJob(): Promise<never> {
    return this.refuse();
  }

  private refuse(): Promise<never> {
    return Promise.reject(new VisionError('Vision is not configured'));
  }
}

export function createVisionClient(
  env: (name: string) => string | undefined,
): VisionClient {
  const url = env('VISION_API_URL');
  const key = env('VISION_API_KEY')?.trim();
  if (!url || !key) return new DisabledVisionClient();
  const { protocol, hostname } = URL.parse(url) ?? {};
  if (protocol !== 'https:' && !LOCAL_HOSTS.includes(hostname ?? '')) {
    throw new Error('VISION_API_URL must be an https address');
  }
  // Checked here because fetch would quote the value in its error
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new Error(
      'VISION_API_KEY holds a space, line break or other character no key has',
    );
  }
  return new HttpVisionClient(url, key);
}
