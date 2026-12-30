import { FAST, HELD, UNEVEN } from './video-frames.fixture';
import { VideoPictures } from './video-pictures';

describe('VideoPictures', () => {
  let pictures: VideoPictures;
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const until = async (true_: () => boolean, what: string) => {
    for (let tries = 0; !true_(); tries++) {
      if (tries > 300) throw new Error(`Never happened: ${what}`);
      await wait(20);
    }
  };
  /** How bright a picture is, from 0 to 255; every frame of the videos has its own shade of grey */
  const shade = async (source: Blob | HTMLVideoElement) => {
    const bitmap = await createImageBitmap(source);
    const context = new OffscreenCanvas(1, 1).getContext('2d')!;
    context.drawImage(bitmap, 0, 0, 1, 1);
    return context.getImageData(0, 0, 1, 1).data[0];
  };
  const all = (frames: number[]) => frames.every((time) => pictures.at(time + 0.001));

  afterEach(() => pictures.close());

  it('has a picture of every moment after going through the video once', async () => {
    pictures = new VideoPictures(UNEVEN.url);
    expect(pictures.at(0.5)).toBeNull();
    pictures.collect(0);
    await until(() => all(UNEVEN.frames), 'all pictures');

    const video = document.createElement('video');
    video.muted = true;
    video.src = UNEVEN.url;
    for (const time of [0.21, 1.01, 1.81]) {
      await new Promise((resolve) => {
        video.requestVideoFrameCallback(resolve);
        video.currentTime = time;
      });
      expect(Math.abs((await shade(pictures.at(time)!)) - (await shade(video))))
        .withContext(`at ${time}`)
        .toBeLessThan(6);
    }
  }, 20_000);

  it('starts where the user is, then gets what comes before', async () => {
    pictures = new VideoPictures(UNEVEN.url);
    pictures.collect(1.5);
    await until(() => !!pictures.at(1.6), 'a picture from there');
    expect(pictures.at(0.5)).toBeNull();
    await until(() => all(UNEVEN.frames), 'the rest');
  }, 20_000);

  /** Pictures take this phone an eighth of a second each: at full speed most frames would go by without one */
  const slowPhone = () => {
    let last: Promise<unknown> = Promise.resolve();
    const convert = OffscreenCanvas.prototype.convertToBlob;
    let made = 0;
    spyOn(OffscreenCanvas.prototype, 'convertToBlob').and.callFake(function (this: OffscreenCanvas, options) {
      made++;
      const picture = convert.call(this, options);
      last = last.then(() => wait(125));
      return last.then(() => picture);
    });
    return () => made;
  };

  it('has something for every moment soon on a slow phone', async () => {
    const made = slowPhone();
    pictures = new VideoPictures(FAST.url);
    pictures.collect(0);
    await until(() => all(FAST.frames), 'all pictures');
    // Not all 21 or so first: on a long video that takes too long
    expect(made()).toBeLessThan(17);
  }, 20_000);

  it('then gets the frames in between, and comes to an end', async () => {
    const made = slowPhone();
    pictures = new VideoPictures(FAST.url);
    pictures.collect(0);
    const different = () => new Set(FAST.frames.map((time) => pictures.at(time + 0.001))).size;
    // Every other one of the 30 frames
    await until(() => different() >= 10, 'most pictures');
    let before = -1;
    await until(() => {
      const still = made() === before;
      before = made();
      return still && !(pictures as unknown as { reader?: unknown }).reader;
    }, 'it stops');
  }, 20_000);

  it('gives nothing for a moment it has no picture of, also inside a gap', async () => {
    pictures = new VideoPictures(HELD.url);
    pictures.collect(0);
    await until(() => !!pictures.at(0.05) && !!pictures.at(1.4), 'both ends');
    await wait(300);
    // On screen since 0.07: only the video itself knows that nothing comes in between
    expect(pictures.at(0.8)).toBeNull();
  }, 20_000);

  it('rests while the video plays, and takes the pictures from that', async () => {
    pictures = new VideoPictures(UNEVEN.url);
    pictures.collect(0);
    pictures.rest();
    await wait(300);
    expect(pictures.at(0.5)).toBeNull();

    const video = document.createElement('video');
    video.muted = true;
    video.src = UNEVEN.url;
    const watch = () =>
      video.requestVideoFrameCallback((_now, { mediaTime }) => {
        pictures.add(video, mediaTime);
        watch();
      });
    watch();
    await video.play();
    await until(() => video.ended, 'it has played');
    await wait(100);
    expect(pictures.at(1)).not.toBeNull();
    expect(pictures.at(1.9)).not.toBeNull();
  }, 20_000);

  it("keeps no more pictures than a drag can show, and stops when it's closed", async () => {
    pictures = new VideoPictures(FAST.url);
    pictures.collect(0);
    await until(() => !!pictures.at(0.4), 'pictures');
    pictures.close();
    expect(pictures.at(0.4)).toBeNull();
    pictures.collect(0);
    await wait(200);
    expect(pictures.at(0.4)).toBeNull();
  }, 20_000);

  it('is back at full speed after a slow moment', async () => {
    const made = slowPhone();
    pictures = new VideoPictures(FAST.url);
    const rate = () => (pictures as unknown as { rate: number }).rate;
    pictures.collect(0);
    await until(() => rate() < 1.5, 'it slows down');
    expect(made()).toBeGreaterThan(0);
    (OffscreenCanvas.prototype.convertToBlob as jasmine.Spy).and.callThrough();
    pictures.close();
    pictures = Object.assign(new VideoPictures(UNEVEN.url), { rate: 0.5 });
    pictures.collect(0);
    await until(() => rate() > 1.5, 'it speeds up');
  }, 20_000);

  it('waits while it is held, and goes on by itself', async () => {
    pictures = new VideoPictures(UNEVEN.url);
    pictures.collect(0);
    pictures.hold();
    await wait(400);
    expect(pictures.at(0.5)).toBeNull();
    pictures.hold(50);
    await until(() => all(UNEVEN.frames), 'all pictures');
  }, 20_000);

  it('needs no second player once it has everything, nor while nobody looks', async () => {
    pictures = new VideoPictures(UNEVEN.url);
    pictures.collect(0);
    const reader = () => (pictures as unknown as { reader?: unknown }).reader;
    await until(() => all(UNEVEN.frames) && !reader(), 'it has everything');
    const create = spyOn(document, 'createElement').and.callThrough();
    pictures.collect(0.5);
    pictures.hurry(1);
    expect(create).not.toHaveBeenCalled();

    pictures.close();
    pictures = new VideoPictures(UNEVEN.url);
    spyOnProperty(document, 'hidden').and.returnValue(true);
    pictures.collect(0);
    expect(create).not.toHaveBeenCalled();
  }, 20_000);

  it('is quiet about a video that can not be read', async () => {
    pictures = new VideoPictures('data:video/mp4;base64,AAAA');
    pictures.collect(0);
    await wait(200);
    expect(pictures.at(0)).toBeNull();
  });

  it('only takes pictures of files on the phone, as the web allows none of a link', () => {
    pictures = new VideoPictures(UNEVEN.url);
    expect(VideoPictures.canTake(`${location.origin}/_capacitor_file_/data/v1.mp4`)).toBeTrue();
    expect(VideoPictures.canTake(UNEVEN.url)).toBeTrue();
    expect(VideoPictures.canTake('https://storage.example/v1.mp4?signature=x')).toBeFalse();
  });
});
