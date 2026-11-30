import { describe, expect, it } from 'vitest';
import { detectCardBounds } from './cardDetection';

function picture(card: boolean, busyArt = false) {
  const width = 240, height = 320;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const inside = card && x >= 34 && x <= 205 && y >= 40 && y <= 279;
    const art = busyArt && x > 48 && x < 191 && y > 85 && y < 200;
    const shade = art ? ((Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? 50 : 225) : inside ? 190 : 30;
    const index = (y * width + x) * 4;
    data[index] = data[index + 1] = data[index + 2] = shade;
    data[index + 3] = 255;
  }
  return { width, height, data } as ImageData;
}

describe('live card border detection', () => {
  it('finds an upright card and its approximate border', () => {
    const bounds = detectCardBounds(picture(true));
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeCloseTo(34 / 240, 1);
    expect(bounds!.y).toBeCloseTo(40 / 320, 1);
    expect(bounds!.width / bounds!.height * 240 / 320).toBeCloseTo(63 / 88, 1);
  });
  it('does not draw a box on a plain camera frame', () => {
    expect(detectCardBounds(picture(false))).toBeNull();
  });
  it('keeps the outer card border when the artwork has strong internal edges', () => {
    const bounds = detectCardBounds(picture(true, true));
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeCloseTo(34 / 240, 1);
    expect(bounds!.y).toBeCloseTo(40 / 320, 1);
  });
});
