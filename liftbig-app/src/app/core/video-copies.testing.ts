import { VideoCopies } from './video-copies';

/** A phone with room for copies; `arrive` and `breakOff` end the download under way */
export class FakeVideoCopies implements VideoCopies {
  available = true;
  readonly kept = new Map<string, string>();
  /** Address of the file with a video's pictures; without one the phone can't make them */
  pack: string | null = null;
  private end?: { arrive: (url: string) => void; breakOff: (code?: string) => void };

  arrive = (url: string) => this.end!.arrive(url);
  breakOff = (code?: string) => this.end!.breakOff(code);
  /** How far the last thing asked for is */
  tell: (percent: number) => void = () => undefined;
  url = jasmine.createSpy<VideoCopies['url']>('url').and.callFake(async (id) => this.kept.get(id) ?? null);
  download = jasmine.createSpy<VideoCopies['download']>('download').and.callFake(
    (_id, _url, onPercent) =>
      new Promise((resolve, reject) => {
        this.tell = onPercent;
        this.end = {
          arrive: resolve,
          breakOff: (code) => reject(Object.assign(new Error('Cut off'), { code })),
        };
      }),
  );
  pictures = jasmine.createSpy<VideoCopies['pictures']>('pictures').and.callFake(async (_id, _file, onPercent) => {
    this.tell = onPercent;
    if (!this.pack) throw new Error('No pictures');
    return this.pack;
  });
  stop = jasmine.createSpy<VideoCopies['stop']>('stop').and.resolveTo();
  keep = jasmine.createSpy<VideoCopies['keep']>('keep').and.callFake(async (id, file) => {
    this.kept.set(id, `http://localhost/copies/${file}`);
  });
  remove = jasmine.createSpy<VideoCopies['remove']>('remove').and.callFake(async (id) => {
    this.kept.delete(id);
  });
}
