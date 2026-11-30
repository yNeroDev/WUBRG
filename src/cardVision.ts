import { frameCard, type CardBounds } from './cardDetection';

export interface RectifiedCard { bounds: CardBounds; image: HTMLCanvasElement }
type CV = typeof import('@techstark/opencv-js');
let cvPromise: Promise<CV> | null = null;

async function openCv(): Promise<CV> {
  if (!cvPromise) cvPromise = import('@techstark/opencv-js').then(async module => {
    const candidate = module.default as CV | Promise<CV>;
    const cv = await Promise.resolve(candidate);
    if (!cv.Mat) await new Promise<void>(resolve => { cv.onRuntimeInitialized = () => resolve(); });
    return cv;
  });
  return cvPromise;
}

function distance(a: [number, number], b: [number, number]) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function order(points: [number, number][]): [number, number][] {
  const byY = [...points].sort((a, b) => a[1] - b[1]);
  const top = byY.slice(0, 2).sort((a, b) => a[0] - b[0]);
  const bottom = byY.slice(2).sort((a, b) => a[0] - b[0]);
  return [top[0], top[1], bottom[1], bottom[0]];
}

/** Find the full card quadrilateral and straighten it before artwork hashing. */
export async function rectifyCard(source: CanvasImageSource, width: number, height: number): Promise<RectifiedCard | null> {
  const cv = await openCv();
  const sample = document.createElement('canvas');
  const scale = Math.min(1, 560 / Math.max(width, height));
  sample.width = Math.round(width * scale);
  sample.height = Math.round(height * scale);
  const context = sample.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(source, 0, 0, sample.width, sample.height);
  const src = cv.matFromImageData(context.getImageData(0, 0, sample.width, sample.height));
  const gray = new cv.Mat(), blurred = new cv.Mat(), edges = new cv.Mat();
  const contours = new cv.MatVector(), hierarchy = new cv.Mat(), approx = new cv.Mat();
  let corners: [number, number][] | null = null;
  try {
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);
    const methods = [0, 1];
    let best = 0;
    for (const method of methods) {
      if (method === 0) cv.Canny(blurred, edges, 45, 125);
      else cv.adaptiveThreshold(blurred, edges, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY, 21, 7);
      cv.findContours(edges, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
      for (let i = 0; i < contours.size(); i++) {
        const contour = contours.get(i);
        try {
          const perimeter = cv.arcLength(contour, true);
          cv.approxPolyDP(contour, approx, perimeter * .035, true);
          if (approx.rows !== 4 || !cv.isContourConvex(approx)) continue;
          const points = order(Array.from({ length: 4 }, (_, n) =>
            [approx.data32S[n * 2], approx.data32S[n * 2 + 1]] as [number, number]));
          const w = (distance(points[0], points[1]) + distance(points[3], points[2])) / 2;
          const h = (distance(points[0], points[3]) + distance(points[1], points[2])) / 2;
          const ratio = w / h;
          const area = cv.contourArea(approx);
          if (ratio < .53 || ratio > .92 || area < sample.width * sample.height * .12 ||
              area > sample.width * sample.height * .92) continue;
          const score = area * (1 - Math.min(1, Math.abs(ratio - 63 / 88)));
          if (score > best) { best = score; corners = points; }
        } finally { contour.delete(); }
      }
      if (corners) break;
    }
    if (!corners) {
      const fallback = frameCard(sample, sample.width, sample.height);
      if (!fallback) return null;
      const image = document.createElement('canvas');
      image.width = 440; image.height = 616;
      image.getContext('2d')?.drawImage(sample,
        fallback.x * sample.width, fallback.y * sample.height,
        fallback.width * sample.width, fallback.height * sample.height,
        0, 0, image.width, image.height);
      return { bounds: fallback, image };
    }
    const xs = corners.map(point => point[0]), ys = corners.map(point => point[1]);
    const bounds: CardBounds = { x: Math.min(...xs) / sample.width, y: Math.min(...ys) / sample.height,
      width: (Math.max(...xs) - Math.min(...xs)) / sample.width,
      height: (Math.max(...ys) - Math.min(...ys)) / sample.height, score: best,
      corners: corners.map(([x, y]) => [x / sample.width, y / sample.height] as [number, number]) };
    const from = cv.matFromArray(4, 1, cv.CV_32FC2, corners.flat());
    const to = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, 440, 0, 440, 616, 0, 616]);
    const transform = cv.getPerspectiveTransform(from, to);
    const flat = new cv.Mat();
    try {
      cv.warpPerspective(src, flat, transform, new cv.Size(440, 616));
      const image = document.createElement('canvas');
      cv.imshow(image, flat);
      return { bounds, image };
    } finally { from.delete(); to.delete(); transform.delete(); flat.delete(); }
  } finally {
    src.delete(); gray.delete(); blurred.delete(); edges.delete();
    contours.delete(); hierarchy.delete(); approx.delete();
  }
}
