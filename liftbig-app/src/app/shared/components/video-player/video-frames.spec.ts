import { FAST, HELD, UNEVEN } from './video-frames.fixture';
import { VideoFrames } from './video-frames';

/** With real files: which frame a browser shows after a jump is what this is about */
describe('VideoFrames', () => {
  let video: HTMLVideoElement;
  let frames: VideoFrames;
  let shown: number[];
  let times: number[];

  const open = async (file: { url: string; frames: number[] }, listed: number[] = []) => {
    times = file.frames;
    shown = [];
    video = document.createElement('video');
    video.muted = true;
    document.body.append(video);
    frames = new VideoFrames(
      video,
      (time) => shown.push(time),
      () => listed,
    );
    video.src = file.url;
    await new Promise((resolve) => video.addEventListener('loadeddata', resolve, { once: true }));
  };
  /** Which frame is on screen, by its number in the file */
  const current = () => times.findIndex((time) => Math.abs(time - shown[shown.length - 1]) < 0.002);
  const steps = async (...counts: number[]) => {
    const at: number[] = [];
    for (const count of counts) {
      await frames.step(count);
      at.push(current());
    }
    return at;
  };
  const upTo = (last: number) => Array.from({ length: last }, (_, n) => n + 1);

  afterEach(() => {
    frames.close();
    video.remove();
  });

  it('goes forward one frame at a time through an uneven video, and stays at its end', async () => {
    await open(UNEVEN);
    const last = times.length - 1;
    expect(await steps(...Array(last + 2).fill(1))).toEqual([...upTo(last), last, last]);
  }, 20_000);

  it('goes back one frame at a time, and stays at the start', async () => {
    await open(UNEVEN);
    await frames.moveTo(video.duration);
    const last = times.length - 1;
    expect(current()).toBe(last);
    expect(await steps(...Array(last + 2).fill(-1))).toEqual([...upTo(last).reverse().slice(1), 0, 0, 0]);
  }, 20_000);

  it('counts frames, not time, over 5 of them', async () => {
    await open(UNEVEN);
    await frames.moveTo(times[17] + 0.01);
    // Over the two missing ones, and back
    expect(await steps(5, 5, -5, -5, -5)).toEqual([22, 27, 22, 17, 12]);
  });

  it('goes over 5 frames it never showed in one jump when it knows when they begin', async () => {
    for (const file of [UNEVEN, FAST]) {
      await open(file, file.frames);
      const from = times.length - 9;
      await frames.moveTo(times[from] + 0.01);
      for (const [count, to] of [
        [5, from + 5],
        [-5, from],
        [-5, from - 5],
        [1, from - 4],
      ]) {
        shown.length = 0;
        await frames.step(count);
        expect(shown.length).withContext(`frames shown from a step of ${count}`).toBe(1);
        expect(current()).toBe(to);
      }
      frames.close();
      video.remove();
    }
  }, 20_000);

  it('stays at either end when it knows when the frames begin', async () => {
    await open(UNEVEN, UNEVEN.frames);
    const last = times.length - 1;
    await frames.moveTo(times[last - 2] + 0.01);
    expect(await steps(5, 5, 1, -1)).toEqual([last, last, last, last - 1]);
    await frames.moveTo(times[2] + 0.01);
    expect(await steps(-5, -1, 1)).toEqual([0, 0, 1]);
  });

  it("looks for the frames itself when the list isn't of this video", async () => {
    await open(
      UNEVEN,
      UNEVEN.frames.map((time) => time + 0.01),
    );
    await frames.moveTo(times[17] + 0.01);
    expect(await steps(5, -5)).toEqual([22, 17]);
  });

  it('goes as far as it can when fewer than 5 are left', async () => {
    await open(UNEVEN);
    await frames.moveTo(times[2] + 0.01);
    expect(await steps(-5)).toEqual([0]);
    await frames.moveTo(times[times.length - 3] + 0.01);
    expect(await steps(5)).toEqual([times.length - 1]);
  });

  it('skips nothing in a faster video that was never played', async () => {
    await open(FAST);
    expect(await steps(1, 1, 1, 5, 5, -1, -5)).toEqual([1, 2, 3, 8, 13, 12, 7]);
  });

  it('finds the next frame after one that stays for long', async () => {
    await open(HELD);
    expect(await steps(1, 1, 1, 1, -1, -1, 5)).toEqual([1, 2, 3, 4, 3, 2, 7]);
  });

  it('still counts right once it has played', async () => {
    await open(UNEVEN);
    await video.play();
    await new Promise((resolve) => video.addEventListener('ended', resolve, { once: true }));
    const last = times.length - 1;
    expect(await steps(-1, -5, -5, 1, 5)).toEqual([last - 1, last - 6, last - 11, last - 10, last - 5]);
  }, 20_000);

  it('takes every press while it is still on its way', async () => {
    await open(UNEVEN);
    await Promise.all([frames.step(1), frames.step(1), frames.step(5), frames.step(-1)]);
    expect(current()).toBe(6);
  });

  it('ends a drag where the finger ended, and forgets presses from before it', async () => {
    await open(UNEVEN);
    await Promise.all([frames.step(5), ...[0.3, 0.6, 0.9, 1.21].map((to) => frames.moveTo(to))]);
    expect(video.currentTime).toBeCloseTo(1.21, 3);
    expect(times[current()]).toBeCloseTo(1.2, 3);
  });

  it("doesn't wait at the ends, where there is nowhere to go", async () => {
    await open(UNEVEN);
    await frames.moveTo(video.duration);
    const from = performance.now();
    await steps(1, 1, 1);
    await frames.moveTo(video.duration);
    expect(performance.now() - from).toBeLessThan(400);
  });

  it('ignores a press while nothing is loaded, and works again after', async () => {
    await open(UNEVEN);
    const going = frames.step(5);
    video.load();
    frames.drop();
    await going;
    expect(video.readyState).toBe(0);
    await Promise.all([frames.step(1), frames.step(-1), frames.moveTo(1)]);
    await new Promise((resolve) => video.addEventListener('loadeddata', resolve, { once: true }));
    await frames.moveTo(0.01);
    expect(await steps(1, 1)).toEqual([1, 2]);
  });

  it('takes a step pressed before a drag has landed', async () => {
    await open(UNEVEN);
    await Promise.all([frames.moveTo(0.3), frames.moveTo(1.21), frames.step(1)]);
    expect(times[current()]).toBeCloseTo(1.2333, 3);
  });

  it('stops on the way when told to', async () => {
    await open(UNEVEN);
    const going = frames.step(5);
    frames.drop();
    await going;
    const at = video.currentTime;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(video.currentTime).toBe(at);
  });
});
