/** Every picture has its own shade of grey, from dark to light */
export const greyOf = (index: number, count: number) => Math.round(20 + (200 * index) / count);

/**
 * Address of a file as VideoPictures.java writes it, with a small picture for
 * each of these times in seconds, and the times of frames without one
 */
export async function pictureFile(times: readonly number[], cut = 0, without: readonly number[] = []): Promise<string> {
  const canvas = new OffscreenCanvas(36, 64);
  const context = canvas.getContext('2d')!;
  const jpegs: Blob[] = [];
  for (const index of times.keys()) {
    const grey = greyOf(index, times.length);
    context.fillStyle = `rgb(${grey}, ${grey}, ${grey})`;
    context.fillRect(0, 0, 36, 64);
    jpegs.push(await canvas.convertToBlob({ type: 'image/jpeg' }));
  }
  const index = new DataView(new ArrayBuffer(8 * times.length + 4));
  times.forEach((time, i) => {
    index.setUint32(8 * i, Math.round(time * 1e6));
    index.setUint32(8 * i + 4, jpegs[i].size);
  });
  index.setUint32(8 * times.length, times.length);
  const others = new DataView(new ArrayBuffer(4 * without.length));
  without.forEach((time, i) => others.setInt32(4 * i, Math.round(time * 1e6)));
  const file = new Blob([...jpegs, others, index]);
  return URL.createObjectURL(file.slice(cut));
}
