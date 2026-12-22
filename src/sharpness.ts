// Nitidezza al centro e ai bordi (varianza del Laplaciano) e miniatura dell'inquadratura.

export interface Sharpness {
  center: number;
  left: number;
  right: number;
  edgeRatio: number; // media dei bordi / centro (1 = bordi nitidi come il centro)
}

function lapVariance(img: ImageData): number {
  const { width: w, height: h, data } = img;
  const g = new Float32Array(w * h);
  for (let i = 0, p = 0; i < g.length; i++, p += 4) {
    g[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }
  let sum = 0;
  let sum2 = 0;
  let cnt = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const l = g[i - 1] + g[i + 1] + g[i - w] + g[i + w] - 4 * g[i];
      sum += l;
      sum2 += l * l;
      cnt++;
    }
  }
  const m = sum / cnt;
  return sum2 / cnt - m * m;
}

export function measureFrame(video: HTMLVideoElement): { sharp: Sharpness; thumb: string } {
  const w = video.videoWidth;
  const h = video.videoHeight;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(video, 0, 0, w, h);
  const y0 = Math.round(h * 0.25);
  const rh = Math.round(h * 0.5);
  const bw = Math.round(w * 0.1);
  const left = lapVariance(ctx.getImageData(0, y0, bw, rh));
  const center = lapVariance(ctx.getImageData(Math.round(w * 0.45), y0, bw, rh));
  const right = lapVariance(ctx.getImageData(w - bw, y0, bw, rh));

  const t = document.createElement('canvas');
  t.width = 320;
  t.height = Math.round((320 * h) / w);
  t.getContext('2d')!.drawImage(c, 0, 0, t.width, t.height);
  return {
    sharp: { center, left, right, edgeRatio: (left + right) / 2 / center },
    thumb: t.toDataURL('image/jpeg', 0.7),
  };
}
