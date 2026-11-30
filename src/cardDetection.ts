export interface CardBounds { x: number; y: number; width: number; height: number; score: number; corners?: [number, number][] }

/** Locate a near-upright trading-card border in a camera frame. Coordinates are 0–1. */
export function detectCardBounds(image: ImageData): CardBounds | null {
  const { width, height, data } = image;
  if (width < 100 || height < 100) return null;
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) gray[i] = Math.round(data[i * 4] * .299 + data[i * 4 + 1] * .587 + data[i * 4 + 2] * .114);
  function contrast(x: number, y: number, vertical: boolean) {
    const px = Math.round(x), py = Math.round(y);
    if (px < 3 || py < 3 || px >= width - 3 || py >= height - 3) return 0;
    const p = py * width + px;
    const stride = vertical ? width : 1;
    return Math.abs(gray[p - stride * 2] - gray[p + stride * 2]);
  }
  function edgeScore(x: number, y: number, vertical: boolean) {
    let best = 0;
    for (let offset = -2; offset <= 2; offset++) best = Math.max(best, contrast(vertical ? x : x + offset, vertical ? y + offset : y, vertical));
    return best;
  }
  function score(x: number, y: number, w: number, h: number) {
    let total = 0;
    for (let i = 1; i <= 18; i++) {
      const t = i / 19;
      total += edgeScore(x + w * t, y, true) + edgeScore(x + w * t, y + h, true);
      total += edgeScore(x, y + h * t, false) + edgeScore(x + w, y + h * t, false);
    }
    return total / 72;
  }
  function peaks(vertical: boolean) {
    const limit = vertical ? width : height;
    const other = vertical ? height : width;
    const values: { position: number; value: number }[] = [];
    for (let position = Math.round(limit * .05); position < limit * .95; position++) {
      let value = 0;
      for (let along = Math.round(other * .15); along < other * .85; along += 3) {
        value += contrast(vertical ? position : along, vertical ? along : position, !vertical);
      }
      values.push({ position, value });
    }
    values.sort((a, b) => b.value - a.value);
    const result: number[] = [];
    for (const item of values) {
      if (result.every(position => Math.abs(position - item.position) > limit * .035)) result.push(item.position);
      if (result.length === 18) break;
    }
    return result.sort((a, b) => a - b);
  }
  const xs = peaks(true), ys = peaks(false);
  let best: CardBounds | null = null;
  for (let left = 0; left < xs.length; left++) for (let right = left + 1; right < xs.length; right++) {
    const w = xs[right] - xs[left];
    if (w < width * .28 || w > width * .95) continue;
    for (let top = 0; top < ys.length; top++) for (let bottom = top + 1; bottom < ys.length; bottom++) {
      const h = ys[bottom] - ys[top];
      if (h < height * .38 || h > height * .96 || Math.abs(w / h - 63 / 88) > .11) continue;
      const value = score(xs[left], ys[top], w, h);
      if (!best || value > best.score) best = { x: xs[left] / width, y: ys[top] / height, width: w / width, height: h / height, score: value };
    }
  }
  // A low-contrast border is not reliable enough to draw a detected-card outline.
  return best && best.score >= 34 ? best : null;
}

export function frameCard(source: CanvasImageSource, width: number, height: number) {
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 300 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return detectCardBounds(context.getImageData(0, 0, canvas.width, canvas.height));
}
