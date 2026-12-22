// Elenco, classificazione e apertura delle fotocamere.

export type LensKind = 'ultra' | 'wide' | 'tele' | 'virtual' | 'front' | 'unknown';

export const KIND_LABEL: Record<LensKind, string> = {
  ultra: '0.5x ultra grandangolo',
  wide: '1x grandangolo',
  tele: 'teleobiettivo',
  virtual: 'virtuale (cambia obiettivo da sola)',
  front: 'anteriore',
  unknown: 'non riconosciuta',
};

export interface CameraInfo {
  deviceId: string;
  label: string;
  kind: LensKind;
  caps: string; // capacità dichiarate, in testo
  maxFps: number | null;
}

/** Classifica in base all'etichetta che Safari fornisce (italiano o inglese). */
export function classify(label: string): LensKind {
  const l = label.toLowerCase();
  if (/front|anterior|frontale/.test(l)) return 'front';
  if (/dual|doppia|doppio|duale|triple|tripla|triplo/.test(l)) return 'virtual';
  if (/ultra/.test(l)) return 'ultra';
  if (/tele/.test(l)) return 'tele';
  if (/back|rear|posterior|retro/.test(l)) return 'wide';
  return 'unknown';
}

export function describeError(e: unknown): string {
  const name = e instanceof DOMException || e instanceof Error ? e.name : '';
  const msg = e instanceof Error ? e.message : String(e);
  switch (name) {
    case 'NotAllowedError':
      return 'Permesso fotocamera negato. Su iPhone: Impostazioni > App > Safari > Fotocamera > "Chiedi" o "Consenti", poi ricarica la pagina.';
    case 'NotReadableError':
      return 'La fotocamera è occupata (forse da un\'altra app o da un\'altra scheda). Chiudi le altre app che la usano e riprova.';
    case 'NotFoundError':
      return 'Nessuna fotocamera trovata.';
    case 'OverconstrainedError':
      return 'La fotocamera non supporta le impostazioni richieste.';
    case 'SecurityError':
      return 'La fotocamera richiede una pagina HTTPS.';
    default:
      return `${name || 'Errore'}: ${msg}`;
  }
}

export function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((t) => t.stop());
}

function capsToText(track: MediaStreamTrack): { text: string; maxFps: number | null } {
  const getCaps = (track as { getCapabilities?: () => MediaTrackCapabilities }).getCapabilities;
  if (!getCaps) return { text: 'getCapabilities non disponibile', maxFps: null };
  const c = getCaps.call(track) as Record<string, unknown>;
  const range = (v: unknown): string => {
    if (v && typeof v === 'object' && 'max' in v) {
      const r = v as { min?: number; max?: number };
      return `${r.min ?? '?'}–${r.max ?? '?'}`;
    }
    return v === undefined ? '—' : JSON.stringify(v);
  };
  const fr = c.frameRate as { max?: number } | undefined;
  const parts = [
    `larghezza ${range(c.width)}`,
    `altezza ${range(c.height)}`,
    `fps ${range(c.frameRate)}`,
  ];
  if (c.zoom !== undefined) parts.push(`zoom ${range(c.zoom)}`);
  if (c.focusMode !== undefined) parts.push(`fuoco ${range(c.focusMode)}`);
  return { text: parts.join(', '), maxFps: fr?.max ?? null };
}

/** Chiede il permesso (servono le etichette) ed elenca le fotocamere con le capacità. */
export async function listCameras(): Promise<CameraInfo[]> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Questo browser non permette di usare la fotocamera (serve Safari su HTTPS).');
  }
  let devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  if (devices.length === 0 || devices.every((d) => !d.label)) {
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    stopStream(s);
    devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  }
  const out: CameraInfo[] = [];
  for (const d of devices) {
    const kind = classify(d.label);
    let caps = '—';
    let maxFps: number | null = null;
    if (kind !== 'front') {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: d.deviceId } }, audio: false });
        const r = capsToText(s.getVideoTracks()[0]);
        caps = r.text;
        maxFps = r.maxFps;
        stopStream(s);
      } catch (e) {
        caps = 'non apribile: ' + describeError(e);
      }
    }
    out.push({ deviceId: d.deviceId, label: d.label || '(senza nome)', kind, caps, maxFps });
  }
  return out;
}

export interface OpenResult {
  stream: MediaStream;
  exactFpsAccepted: boolean;
  settings: MediaTrackSettings;
}

/**
 * Apre una fotocamera precisa (deviceId esatto, così iOS non cambia obiettivo da solo).
 * Prova prima gli fps "esatti"; se rifiutati, riprova con fps "ideali".
 */
export async function openCamera(deviceId: string, width: number, height: number, fps: number): Promise<OpenResult> {
  const base = { deviceId: { exact: deviceId }, width: { ideal: width }, height: { ideal: height } };
  let exactFpsAccepted = true;
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...base, frameRate: { exact: fps } } });
  } catch (e) {
    const name = e instanceof DOMException || e instanceof Error ? e.name : '';
    if (name !== 'OverconstrainedError' && name !== 'TypeError') throw e;
    exactFpsAccepted = false;
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...base, frameRate: { ideal: fps } } });
  }
  const settings = stream.getVideoTracks()[0].getSettings();
  return { stream, exactFpsAccepted, settings };
}

export async function attach(video: HTMLVideoElement, stream: MediaStream): Promise<void> {
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  if (video.readyState < 1) {
    await new Promise<void>((res) => video.addEventListener('loadedmetadata', () => res(), { once: true }));
  }
  await video.play();
}
