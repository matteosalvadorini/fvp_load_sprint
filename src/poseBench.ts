// Quanti frame al secondo riesce ad analizzare il Pose Landmarker (modello lite), GPU e CPU.
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { hasRVFC, rvfc, type VFCMetadata } from './frames';

export type Delegate = 'GPU' | 'CPU';
export type BenchInput = 'full' | 'crop';

export interface PoseBenchResult {
  delegate: Delegate;
  input: BenchInput;
  inputSize: string;
  loadMs: number;
  firstCallMs: number;
  analyzed: number;
  analyzedFps: number;
  meanMs: number;
  p95Ms: number;
  foundPct: number;
  cameraFramesMissed: number; // frame della fotocamera arrivati mentre si analizzava
  error?: string;
}

const BASE = import.meta.env.BASE_URL;
let filesetPromise: ReturnType<typeof FilesetResolver.forVisionTasks> | null = null;

function fileset() {
  filesetPromise ??= FilesetResolver.forVisionTasks(BASE + 'mediapipe/wasm');
  return filesetPromise;
}

const CROP = 256;

export async function runPoseBench(
  video: HTMLVideoElement,
  delegate: Delegate,
  input: BenchInput,
  durationMs: number,
  onTick?: (elapsedMs: number) => void,
): Promise<PoseBenchResult> {
  const res: PoseBenchResult = {
    delegate,
    input,
    inputSize: input === 'full' ? `${video.videoWidth}x${video.videoHeight}` : `${CROP}x${CROP} (ritaglio centrale)`,
    loadMs: 0,
    firstCallMs: 0,
    analyzed: 0,
    analyzedFps: 0,
    meanMs: 0,
    p95Ms: 0,
    foundPct: 0,
    cameraFramesMissed: 0,
  };
  if (!hasRVFC(video)) {
    res.error = 'requestVideoFrameCallback non supportato';
    return res;
  }

  let lm: PoseLandmarker;
  const tLoad = performance.now();
  try {
    lm = await PoseLandmarker.createFromOptions(await fileset(), {
      baseOptions: { modelAssetPath: BASE + 'models/pose_landmarker_lite.task', delegate },
      runningMode: 'VIDEO',
      numPoses: 1,
    });
  } catch (e) {
    res.error = 'caricamento fallito: ' + (e instanceof Error ? e.message : String(e));
    return res;
  }
  res.loadMs = performance.now() - tLoad;

  const crop = document.createElement('canvas');
  crop.width = CROP;
  crop.height = CROP;
  const cctx = crop.getContext('2d')!;

  let lastTs = 0;
  const detect = (): boolean => {
    let src: HTMLVideoElement | HTMLCanvasElement = video;
    if (input === 'crop') {
      const sx = Math.round((video.videoWidth - CROP) / 2);
      const sy = Math.round((video.videoHeight - CROP) / 2);
      cctx.drawImage(video, sx, sy, CROP, CROP, 0, 0, CROP, CROP);
      src = crop;
    }
    lastTs = Math.max(lastTs + 1, performance.now());
    const r = lm.detectForVideo(src, lastTs);
    return r.landmarks.length > 0;
  };

  try {
    // Primo avvio (compilazione shader ecc.), misurato a parte e poi 3 chiamate di riscaldamento.
    const t = performance.now();
    detect();
    res.firstCallMs = performance.now() - t;
    for (let i = 0; i < 3; i++) detect();
  } catch (e) {
    res.error = 'analisi fallita: ' + (e instanceof Error ? e.message : String(e));
    lm.close();
    return res;
  }

  const times: number[] = [];
  let found = 0;
  let firstPf = -1;
  let lastPf = 0;
  let elapsedMs = 0;
  await new Promise<void>((resolve) => {
    const t0 = performance.now();
    const step = (_now: number, m: VFCMetadata) => {
      if (firstPf < 0) firstPf = m.presentedFrames;
      lastPf = m.presentedFrames;
      const a = performance.now();
      try {
        if (detect()) found++;
      } catch (e) {
        res.error = 'analisi fallita: ' + (e instanceof Error ? e.message : String(e));
        resolve();
        return;
      }
      times.push(performance.now() - a);
      const el = performance.now() - t0;
      elapsedMs = el;
      onTick?.(el);
      if (el >= durationMs) resolve();
      else rvfc(video, step);
    };
    rvfc(video, step);
  });
  lm.close();

  const n = times.length;
  if (n > 0) {
    const sorted = [...times].sort((a, b) => a - b);
    res.analyzed = n;
    res.analyzedFps = n / (elapsedMs / 1000);
    res.meanMs = times.reduce((a, b) => a + b, 0) / n;
    res.p95Ms = sorted[Math.min(n - 1, Math.floor(n * 0.95))];
    res.foundPct = (100 * found) / n;
    res.cameraFramesMissed = Math.max(0, lastPf - firstPf - (n - 1));
  }
  return res;
}
