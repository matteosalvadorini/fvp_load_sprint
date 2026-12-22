// Misura degli fps reali con requestVideoFrameCallback.

export interface VFCMetadata {
  presentationTime: number;
  expectedDisplayTime: number;
  width: number;
  height: number;
  mediaTime: number;
  presentedFrames: number;
  processingDuration?: number;
  captureTime?: number;
  receiveTime?: number;
}

type FrameCb = (now: number, meta: VFCMetadata) => void;

export function hasRVFC(video: HTMLVideoElement): boolean {
  return typeof (video as unknown as { requestVideoFrameCallback?: unknown }).requestVideoFrameCallback === 'function';
}

export function rvfc(video: HTMLVideoElement, cb: FrameCb): number {
  return (video as unknown as { requestVideoFrameCallback(cb: FrameCb): number }).requestVideoFrameCallback(cb);
}

export function cancelRvfc(video: HTMLVideoElement, handle: number): void {
  (video as unknown as { cancelVideoFrameCallback(h: number): void }).cancelVideoFrameCallback(handle);
}

export interface FrameSample {
  now: number; // orologio della pagina (ms) quando arriva il callback
  mediaTime: number; // s
  captureTime?: number; // ms, se Safari lo fornisce
  presentedFrames: number;
  width: number;
  height: number;
}

/** Raccoglie i metadati di ogni frame per durationMs, dopo warmupMs di riscaldamento. */
export function collectFrames(
  video: HTMLVideoElement,
  durationMs: number,
  warmupMs: number,
  onTick?: (elapsedMs: number) => void,
  onFrame?: (now: number, meta: VFCMetadata) => void,
): Promise<FrameSample[]> {
  return new Promise((resolve, reject) => {
    if (!hasRVFC(video)) {
      reject(new Error('requestVideoFrameCallback non è supportato da questo browser.'));
      return;
    }
    const samples: FrameSample[] = [];
    const t0 = performance.now();
    const step: FrameCb = (now, m) => {
      const elapsed = now - t0;
      if (elapsed >= warmupMs) {
        samples.push({
          now,
          mediaTime: m.mediaTime,
          captureTime: m.captureTime,
          presentedFrames: m.presentedFrames,
          width: m.width,
          height: m.height,
        });
      }
      onFrame?.(now, m);
      onTick?.(elapsed);
      if (elapsed >= warmupMs + durationMs) resolve(samples);
      else rvfc(video, step);
    };
    rvfc(video, step);
  });
}

export interface FrameStats {
  clock: 'captureTime' | 'mediaTime' | 'now';
  clockNote: string;
  frames: number;
  durationS: number;
  meanFps: number;
  wallFps: number; // stessi frame, ma misurati con l'orologio della pagina
  meanIntervalMs: number;
  medianIntervalMs: number;
  maxIntervalMs: number;
  stdIntervalMs: number;
  lostFrames: number; // buchi nei timestamp (intervallo > 1,5 volte quello tipico)
  callbackSkipped: number; // frame mostrati ma senza callback (pagina troppo lenta)
  nonIncreasing: number;
  width: number;
  height: number;
}

function median(a: number[]): number {
  if (a.length === 0) return NaN;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function analyzeFrames(samples: FrameSample[]): FrameStats {
  const n = samples.length;
  if (n < 3) throw new Error('Troppo pochi frame ricevuti (' + n + ').');

  // Scelta dell'orologio: captureTime se c'è su tutti i frame, altrimenti mediaTime.
  let clock: FrameStats['clock'];
  let ts: number[];
  let clockNote = '';
  if (samples.every((s) => typeof s.captureTime === 'number' && s.captureTime > 0)) {
    clock = 'captureTime';
    ts = samples.map((s) => s.captureTime as number);
  } else {
    const mt = samples.map((s) => s.mediaTime * 1000);
    const increasing = mt.filter((v, i) => i > 0 && v > mt[i - 1]).length;
    if (increasing >= (n - 1) * 0.9) {
      clock = 'mediaTime';
      ts = mt;
      clockNote = 'captureTime assente';
    } else {
      clock = 'now';
      ts = samples.map((s) => s.now);
      clockNote = 'captureTime assente e mediaTime non affidabile: uso l\'ora del callback (meno precisa)';
    }
  }

  const dts: number[] = [];
  let nonIncreasing = 0;
  for (let i = 1; i < n; i++) {
    const d = ts[i] - ts[i - 1];
    if (d <= 0) nonIncreasing++;
    else dts.push(d);
  }
  const span = ts[n - 1] - ts[0];
  const mean = dts.reduce((a, b) => a + b, 0) / dts.length;
  const med = median(dts);
  const std = Math.sqrt(dts.reduce((a, b) => a + (b - mean) ** 2, 0) / dts.length);
  let lost = 0;
  for (const d of dts) if (d > 1.5 * med) lost += Math.round(d / med) - 1;

  const pf = samples[n - 1].presentedFrames - samples[0].presentedFrames;
  const last = samples[n - 1];
  return {
    clock,
    clockNote,
    frames: n,
    durationS: span / 1000,
    meanFps: ((n - 1) * 1000) / span,
    wallFps: ((n - 1) * 1000) / (samples[n - 1].now - samples[0].now),
    meanIntervalMs: mean,
    medianIntervalMs: med,
    maxIntervalMs: Math.max(...dts),
    stdIntervalMs: std,
    lostFrames: lost,
    callbackSkipped: Math.max(0, pf - (n - 1)),
    nonIncreasing,
    width: last.width,
    height: last.height,
  };
}
