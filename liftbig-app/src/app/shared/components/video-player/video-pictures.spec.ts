import { UNEVEN } from './video-frames.fixture';
import { VideoPictures, picturesOf } from './video-pictures';
import { greyOf, pictureFile } from './video-pictures.testing';
import { FakeVideoCopies } from '../../../core/video-copies.testing';

describe('VideoPictures', () => {
  const { frames } = UNEVEN;
  /** Which of the frames it shows at this moment */
  const frameAt = async (pictures: VideoPictures, time: number) => {
    const bitmap = await createImageBitmap(pictures.at(time));
    const context = new OffscreenCanvas(1, 1).getContext('2d')!;
    context.drawImage(bitmap, 0, 0, 1, 1);
    const grey = context.getImageData(0, 0, 1, 1).data[0];
    const near = frames.map((_, index) => Math.abs(greyOf(index, frames.length) - grey));
    return frames[near.indexOf(Math.min(...near))];
  };

  it('has the picture that is on screen at any moment', async () => {
    const pictures = await VideoPictures.open(await pictureFile(frames));
    for (const time of frames) {
      expect(await frameAt(pictures, time)).withContext(`at ${time}`).toBe(time);
      expect(await frameAt(pictures, time + 0.03)).withContext(`after ${time}`).toBe(time);
    }
    // Frames 20 and 21 are missing, so 19 stays
    expect(await frameAt(pictures, 0.72)).toBeCloseTo(19 / 30, 5);
  });

  it('has the first and the last one for what lies outside', async () => {
    const pictures = await VideoPictures.open(await pictureFile(frames.map((time) => time + 0.1)));
    expect(await frameAt(pictures, 0)).toBe(frames[0]);
    expect(await frameAt(pictures, 99)).toBe(frames[frames.length - 1]);
  });

  it('knows when every frame begins, also of those without a picture', async () => {
    const even = frames.filter((_, index) => index % 2 === 0);
    const odd = frames.filter((_, index) => index % 2 === 1);
    const pictures = await VideoPictures.open(await pictureFile(even, 0, odd));
    expect(pictures.frames.length).toBe(frames.length);
    pictures.frames.forEach((time, index) => expect(time).toBeCloseTo(frames[index], 5));
  });

  it('leaves out frames from before the video starts', async () => {
    const pictures = await VideoPictures.open(await pictureFile([0, 0.1], 0, [-0.05, 0.05]));
    expect(pictures.frames).toEqual([0, 0.05, 0.1]);
  });

  it('refuses a file that is not whole or has no pictures', async () => {
    for (const url of [
      await pictureFile(frames, 10),
      await pictureFile([]),
      URL.createObjectURL(new Blob(['<html>'])),
      URL.createObjectURL(new Blob([])),
      'blob:nothing',
    ]) {
      await expectAsync(VideoPictures.open(url)).toBeRejected();
    }
  });

  describe('of a video', () => {
    it('come from the phone, which tells how far it is', async () => {
      const copies = new FakeVideoCopies();
      copies.pack = await pictureFile(frames);
      const percents: number[] = [];
      expect(await picturesOf(copies, 'v1', 'a.mp4', (percent) => percents.push(percent))).not.toBeNull();
      expect(copies.pictures.calls.mostRecent().args.slice(0, 2)).toEqual(['v1', 'a.mp4']);
      copies.tell(40);
      expect(percents).toEqual([40]);
    });

    it('are none when the phone can not make or read them', async () => {
      const copies = new FakeVideoCopies();
      expect(await picturesOf(copies, 'v1', undefined, () => undefined)).toBeNull();
      copies.pack = 'blob:nothing';
      expect(await picturesOf(copies, 'v1', undefined, () => undefined)).toBeNull();
    });
  });
});
