import { VideoCopies } from '../../../core/video-copies';

/** Of a number in the file */
const BYTES = 4;

/**
 * Small pictures of all frames of a video, to show while the user drags:
 * jumping in the video itself takes a phone almost half a second. The phone
 * makes them in one file (VideoPictures.java): the JPEGs one after another,
 * then for each its time in microseconds and its length, then how many.
 */
export class VideoPictures {
  private constructor(
    /** The browser keeps it on disk when it is large */
    private file: Blob,
    /** When each comes on screen, in seconds and in order */
    private times: number[],
    /** Where each begins in the file, and where the last ends */
    private starts: number[],
  ) {}

  /** Rejects when the file is not whole */
  static async open(url: string): Promise<VideoPictures> {
    const file = await (await fetch(url)).blob();
    const end = file.size - BYTES;
    const count = new DataView(await file.slice(Math.max(0, end)).arrayBuffer()).getUint32(0);
    const indexAt = end - 2 * BYTES * count;
    if (!count || indexAt < 0) throw new Error('No pictures');
    const index = new DataView(await file.slice(indexAt, end).arrayBuffer());
    const times: number[] = [];
    const starts = [0];
    for (let i = 0; i < count; i++) {
      times.push(index.getUint32(2 * BYTES * i) / 1e6);
      starts.push(starts[i] + index.getUint32(2 * BYTES * i + BYTES));
    }
    if (starts[count] !== indexAt) throw new Error('Not all pictures');
    return new VideoPictures(file, times, starts);
  }

  /** The picture on screen at this moment */
  at(time: number): Blob {
    let low = 0;
    let high = this.times.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      // The file's times are rounded
      if (this.times[middle] > time + 1e-6) high = middle;
      else low = middle + 1;
    }
    const index = Math.max(0, low - 1);
    return this.file.slice(this.starts[index], this.starts[index + 1], 'image/jpeg');
  }
}

/** The video's pictures, made first if the phone has none; null when that fails, as it also plays without them */
export async function picturesOf(
  copies: VideoCopies,
  id: string,
  file: string | undefined,
  onPercent: (percent: number) => void,
): Promise<VideoPictures | null> {
  try {
    return await VideoPictures.open(await copies.pictures(id, file, onPercent));
  } catch {
    return null;
  }
}
