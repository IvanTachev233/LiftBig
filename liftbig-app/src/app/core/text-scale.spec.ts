import { cappedFontSize, textScale } from './text-scale';

describe('Text scale', () => {
  it('is 1 where the page text is not enlarged, and leaves nothing behind', () => {
    const before = document.body.childElementCount;
    expect(textScale()).toBe(1);
    expect(document.body.childElementCount).toBe(before);
  });

  it('lets a label grow with the text up to its limit', () => {
    // The phone multiplies the size it is given by the scale
    const shown = (scale: number) => cappedFontSize(11, 1.3, scale) * scale;
    expect(shown(1)).toBeCloseTo(11);
    expect(shown(1.3)).toBeCloseTo(14.3);
    expect(shown(2)).toBeCloseTo(14.3);
    expect(shown(0.85)).toBeCloseTo(9.35);
  });
});
