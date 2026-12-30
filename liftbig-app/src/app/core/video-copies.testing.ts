import { VideoCopies } from './video-copies';

/** A phone with room for copies; `arrive` and `breakOff` end the download under way */
export class FakeVideoCopies implements VideoCopies {
  available = true;
  readonly kept = new Map<string, string>();
  private end?: { arrive: (url: string) => void; breakOff: () => void };

  arrive = (url: string) => this.end!.arrive(url);
  breakOff = () => this.end!.breakOff();
  url = jasmine.createSpy<VideoCopies['url']>('url').and.callFake(async (id) => this.kept.get(id) ?? null);
  download = jasmine.createSpy<VideoCopies['download']>('download').and.callFake(
    () =>
      new Promise((resolve, reject) => {
        this.end = { arrive: resolve, breakOff: () => reject(new Error('Cut off')) };
      }),
  );
  stop = jasmine.createSpy<VideoCopies['stop']>('stop').and.resolveTo();
  keep = jasmine.createSpy<VideoCopies['keep']>('keep').and.callFake(async (id, file) => {
    this.kept.set(id, `http://localhost/copies/${file}`);
  });
  remove = jasmine.createSpy<VideoCopies['remove']>('remove').and.callFake(async (id) => {
    this.kept.delete(id);
  });
}
