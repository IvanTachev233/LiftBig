const PROBE_PX = 100;

/**
 * How much the phone's text size setting enlarges the app's text: 1 at 100%,
 * 2 at 200%. Android's WebView multiplies every font size by it, also those
 * in px, and shows it in the computed size.
 */
export function textScale(): number {
  const probe = document.createElement('span');
  probe.style.cssText = `position: absolute; font-size: ${PROBE_PX}px`;
  document.body.append(probe);
  const size = parseFloat(getComputedStyle(probe).fontSize);
  probe.remove();
  return size / PROBE_PX || 1;
}

/** The font size to set, in px, so that text grows with the phone's setting up to `limit` times `size` */
export function cappedFontSize(size: number, limit: number, scale = textScale()): number {
  return size * Math.min(1, limit / scale);
}
