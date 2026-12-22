import './style.css';
import { attach, describeError, KIND_LABEL, listCameras, openCamera, stopStream, type CameraInfo } from './cameras';
import { analyzeFrames, collectFrames, hasRVFC, type FrameStats } from './frames';
import { measureFrame, type Sharpness } from './sharpness';
import { runPoseBench, type BenchInput, type Delegate, type PoseBenchResult } from './poseBench';

// ---------- stato ----------
const TEST_MS = 10_000;
const WARMUP_MS = 1_500;
const POSE_MS = 6_000;

interface CamTest {
  camera: string;
  kind: string;
  reqW: number;
  reqH: number;
  reqFps: number;
  exactFps: boolean;
  declared: string;
  stats?: FrameStats;
  sharp?: Sharpness;
  thumb?: string;
  error?: string;
}

let cameras: CameraInfo[] = [];
let stream: MediaStream | null = null;
let busy = false;
const camTests: CamTest[] = [];
const poseTests: (PoseBenchResult & { camera: string })[] = [];

// ---------- elementi ----------
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const video = $<HTMLVideoElement>('video');
const statusEl = $('status');
const liveEl = $('live');
const camSel = $<HTMLSelectElement>('cam');
const resSel = $<HTMLSelectElement>('res');
const fpsSel = $<HTMLSelectElement>('fps');
const btnStart = $<HTMLButtonElement>('btn-start');
const btnPreview = $<HTMLButtonElement>('btn-preview');
const btnCam = $<HTMLButtonElement>('btn-camtest');
const btnPose = $<HTMLButtonElement>('btn-pose');
const btnAll = $<HTMLButtonElement>('btn-all');
const btnCopy = $<HTMLButtonElement>('btn-copy');

function setStatus(msg: string, kind: 'info' | 'err' | 'ok' = 'info') {
  statusEl.textContent = msg;
  statusEl.className = 'status ' + kind;
}

function setBusy(b: boolean) {
  busy = b;
  for (const el of [btnPreview, btnCam, btnPose, btnAll, camSel, resSel, fpsSel]) el.disabled = b || cameras.length === 0;
  btnStart.disabled = b;
}

const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : '—');
const f0 = (x: number) => (Number.isFinite(x) ? x.toFixed(0) : '—');
const f2 = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : '—');

// ---------- schermo acceso durante i test ----------
let wakeLock: { release(): Promise<void> } | null = null;
async function keepAwake(on: boolean) {
  try {
    const wl = (navigator as unknown as { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
    if (on && wl && !wakeLock) wakeLock = await wl.request('screen');
    if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    /* non disponibile: pazienza */
  }
}

// ---------- fotocamera ----------
function selectedCamera(): CameraInfo | undefined {
  return cameras.find((c) => c.deviceId === camSel.value);
}

async function open(cam: CameraInfo, w: number, h: number, fps: number) {
  stopStream(stream);
  stream = null;
  video.srcObject = null;
  const r = await openCamera(cam.deviceId, w, h, fps);
  stream = r.stream;
  await attach(video, stream);
  return r;
}

// Contatore fps dal vivo sopra l'anteprima (solo indicativo).
let liveCount = 0;
let liveT0 = performance.now();
function liveLoop() {
  if (!hasRVFC(video)) {
    liveEl.textContent = 'requestVideoFrameCallback non supportato';
    return;
  }
  (video as unknown as { requestVideoFrameCallback(cb: () => void): number }).requestVideoFrameCallback(() => {
    liveCount++;
    const now = performance.now();
    if (now - liveT0 >= 1000) {
      const s = stream?.getVideoTracks()[0]?.getSettings();
      liveEl.textContent = `${video.videoWidth}x${video.videoHeight} · ~${f0((liveCount * 1000) / (now - liveT0))} fps` +
        (s?.frameRate ? ` (dichiarati ${f0(s.frameRate)})` : '');
      liveCount = 0;
      liveT0 = now;
    }
    liveLoop();
  });
}
video.addEventListener('playing', () => {
  liveCount = 0;
  liveT0 = performance.now();
});

// ---------- test fotocamera ----------
async function cameraTest(cam: CameraInfo, w: number, h: number, fps: number): Promise<CamTest> {
  const t: CamTest = { camera: cam.label, kind: KIND_LABEL[cam.kind], reqW: w, reqH: h, reqFps: fps, exactFps: false, declared: '' };
  const name = `${KIND_LABEL[cam.kind]} · ${w}x${h} @ ${fps}`;
  try {
    setStatus(`Apro ${name}…`);
    const r = await open(cam, w, h, fps);
    t.exactFps = r.exactFpsAccepted;
    t.declared = `${r.settings.width ?? '?'}x${r.settings.height ?? '?'} @ ${r.settings.frameRate !== undefined ? f1(r.settings.frameRate) : '?'}`;
    const samples = await collectFrames(video, TEST_MS, WARMUP_MS, (el) => {
      const left = Math.max(0, (WARMUP_MS + TEST_MS - el) / 1000);
      setStatus(el < WARMUP_MS ? `${name}: riscaldamento…` : `${name}: misuro… ${left.toFixed(0)} s`);
    });
    t.stats = analyzeFrames(samples);
    const m = measureFrame(video);
    t.sharp = m.sharp;
    t.thumb = m.thumb;
  } catch (e) {
    t.error = describeError(e);
  }
  camTests.push(t);
  renderResults();
  return t;
}

async function poseTest(delegate: Delegate, input: BenchInput) {
  const cam = selectedCamera();
  setStatus(`Pose Landmarker ${delegate}, ${input === 'full' ? 'immagine intera' : 'ritaglio'}: carico il modello…`);
  const r = await runPoseBench(video, delegate, input, POSE_MS, (el) =>
    setStatus(`Pose Landmarker ${delegate}, ${input === 'full' ? 'immagine intera' : 'ritaglio'}: ${Math.max(0, (POSE_MS - el) / 1000).toFixed(0)} s`),
  );
  poseTests.push({ ...r, camera: cam ? `${KIND_LABEL[cam.kind]} ${video.videoWidth}x${video.videoHeight}` : '?' });
  renderResults();
}

async function poseSuite() {
  for (const d of ['GPU', 'CPU'] as Delegate[]) {
    for (const i of ['full', 'crop'] as BenchInput[]) await poseTest(d, i);
  }
}

// ---------- risultati ----------
function camRow(t: CamTest): string[] {
  const s = t.stats;
  if (!s) return [t.kind, `${t.reqW}x${t.reqH}@${t.reqFps}`, t.error ?? 'errore', '', '', '', '', '', '', '', ''];
  return [
    t.kind,
    `${t.reqW}x${t.reqH}@${t.reqFps}`,
    `${t.declared}${t.exactFps ? '' : ' (fps esatti rifiutati)'}`,
    `${s.width}x${s.height}`,
    f1(s.meanFps),
    `${f1(s.meanIntervalMs)} / ${f1(s.maxIntervalMs)}`,
    f1(s.stdIntervalMs),
    String(s.lostFrames),
    String(s.callbackSkipped),
    s.clock + (s.clockNote ? ` (${s.clockNote})` : ''),
    t.sharp ? `${f2(t.sharp.edgeRatio)} (sx ${f0(t.sharp.left)}, c ${f0(t.sharp.center)}, dx ${f0(t.sharp.right)})` : '—',
  ];
}
const CAM_HEAD = ['Obiettivo', 'Richiesto', 'Dichiarato', 'Frame reali', 'fps reali', 'Intervallo medio / max (ms)', 'Dev. std (ms)', 'Frame persi', 'Callback saltati', 'Orologio', 'Nitidezza bordi/centro'];

function poseRow(p: PoseBenchResult & { camera: string }): string[] {
  if (p.error) return [p.delegate, p.inputSize, p.camera, p.error, '', '', '', '', '', ''];
  return [p.delegate, p.inputSize, p.camera, f1(p.analyzedFps), f1(p.meanMs), f1(p.p95Ms), f0(p.firstCallMs), f0(p.loadMs), f0(p.foundPct) + '%', String(p.cameraFramesMissed)];
}
const POSE_HEAD = ['Delegate', 'Input', 'Fotocamera', 'Frame analizzati/s', 'ms medi', 'ms 95°', '1ª chiamata ms', 'Caricamento ms', 'Pose trovate', 'Frame camera non analizzati'];

function table(head: string[], rows: string[][]): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;
}

function renderCameras() {
  $('cams').innerHTML = table(
    ['Etichetta', 'Tipo', 'Capacità dichiarate'],
    cameras.map((c) => [c.label, KIND_LABEL[c.kind], c.caps]),
  );
  camSel.innerHTML = '';
  for (const c of cameras.filter((c) => c.kind !== 'front')) {
    const o = document.createElement('option');
    o.value = c.deviceId;
    o.textContent = `${KIND_LABEL[c.kind]} — ${c.label}`;
    camSel.appendChild(o);
  }
  const wide = cameras.find((c) => c.kind === 'wide');
  if (wide) camSel.value = wide.deviceId;
}

function renderResults() {
  $('cam-results').innerHTML = camTests.length ? table(CAM_HEAD, camTests.map(camRow)) : '<p class="muted">Nessun test ancora.</p>';
  $('pose-results').innerHTML = poseTests.length ? table(POSE_HEAD, poseTests.map(poseRow)) : '<p class="muted">Nessun test ancora.</p>';
  // Miniature: una per obiettivo e risoluzione, per confrontare il campo inquadrato.
  const seen = new Set<string>();
  const thumbs: string[] = [];
  for (const t of camTests) {
    const key = `${t.kind} ${t.stats?.width}x${t.stats?.height}`;
    if (!t.thumb || seen.has(key)) continue;
    seen.add(key);
    thumbs.push(`<figure><img src="${t.thumb}" alt=""><figcaption>${key}</figcaption></figure>`);
  }
  $('thumbs').innerHTML = thumbs.join('');
  btnCopy.disabled = camTests.length + poseTests.length === 0;
}

function deviceInfo(): string[] {
  const sc = navigator.mediaDevices?.getSupportedConstraints?.() ?? {};
  return [
    `Data: ${new Date().toLocaleString('it-IT')}`,
    `Browser: ${navigator.userAgent}`,
    `Schermo: ${screen.width}x${screen.height} @${devicePixelRatio}x, pagina installata: ${matchMedia('(display-mode: standalone)').matches ? 'sì' : 'no'}`,
    `requestVideoFrameCallback: ${hasRVFC(video) ? 'sì' : 'no'} · Wake Lock: ${'wakeLock' in navigator ? 'sì' : 'no'} · WebGL2: ${document.createElement('canvas').getContext('webgl2') ? 'sì' : 'no'}`,
    `Vincoli supportati: ${Object.keys(sc).filter((k) => (sc as Record<string, boolean>)[k]).join(', ')}`,
  ];
}

function resultsText(): string {
  const lines: string[] = ['SPRINT TIMER – FASE 1 – RISULTATI', ...deviceInfo(), '', 'FOTOCAMERE'];
  for (const c of cameras) lines.push(`- ${c.label} [${KIND_LABEL[c.kind]}]: ${c.caps}`);
  lines.push('', 'TEST FOTOCAMERA (10 s ciascuno)', CAM_HEAD.join(' | '));
  for (const t of camTests) lines.push(camRow(t).join(' | '));
  lines.push('', 'TEST POSE LANDMARKER (lite)', POSE_HEAD.join(' | '));
  for (const p of poseTests) lines.push(poseRow(p).join(' | '));
  const note = $<HTMLTextAreaElement>('notes').value.trim();
  if (note) lines.push('', 'NOTE', note);
  return lines.join('\n');
}

async function copyResults() {
  const text = resultsText();
  try {
    await navigator.clipboard.writeText(text);
    setStatus('Risultati copiati: incollali nella chat.', 'ok');
  } catch {
    const ta = $<HTMLTextAreaElement>('copy-fallback');
    ta.hidden = false;
    ta.value = text;
    ta.select();
    const ok = document.execCommand('copy');
    setStatus(ok ? 'Risultati copiati: incollali nella chat.' : 'Copia automatica non riuscita: seleziona il testo qui sotto e copialo a mano.', ok ? 'ok' : 'err');
  }
}

// ---------- azioni ----------
async function run(fn: () => Promise<void>) {
  if (busy) return;
  setBusy(true);
  await keepAwake(true);
  try {
    await fn();
  } catch (e) {
    setStatus(describeError(e), 'err');
  } finally {
    await keepAwake(false);
    setBusy(false);
  }
}

const res = () => resSel.value.split('x').map(Number) as [number, number];

btnStart.onclick = () =>
  run(async () => {
    setStatus('Chiedo il permesso e leggo le fotocamere…');
    cameras = await listCameras();
    renderCameras();
    const cam = selectedCamera();
    if (!cam) throw new Error('Nessuna fotocamera posteriore trovata.');
    await open(cam, 1280, 720, 60);
    liveLoop();
    setStatus(`Trovate ${cameras.length} fotocamere. Ora puoi lanciare il test completo.`, 'ok');
  });

btnPreview.onclick = () =>
  run(async () => {
    const cam = selectedCamera();
    if (!cam) return;
    const [w, h] = res();
    await open(cam, w, h, Number(fpsSel.value));
    setStatus('Anteprima attiva.', 'ok');
  });

btnCam.onclick = () =>
  run(async () => {
    const cam = selectedCamera();
    if (!cam) return;
    const [w, h] = res();
    await cameraTest(cam, w, h, Number(fpsSel.value));
    setStatus('Test fotocamera finito.', 'ok');
  });

btnPose.onclick = () =>
  run(async () => {
    if (!stream) throw new Error('Prima avvia la fotocamera.');
    await poseSuite();
    setStatus('Test Pose Landmarker finito.', 'ok');
  });

btnAll.onclick = () =>
  run(async () => {
    // Solo obiettivi fisici: i virtuali (doppia/tripla) cambiano obiettivo da soli.
    let list = cameras.filter((c) => c.kind === 'ultra' || c.kind === 'wide');
    if (list.length === 0) list = cameras.filter((c) => c.kind !== 'front');
    for (const cam of list) {
      for (const [w, h] of [[1280, 720], [1920, 1080]]) {
        for (const fps of [60, 120]) await cameraTest(cam, w, h, fps);
      }
    }
    const main = cameras.find((c) => c.kind === 'wide') ?? list[0];
    if (main) {
      camSel.value = main.deviceId;
      await open(main, 1280, 720, 60);
      await poseSuite();
    }
    setStatus('Test completo finito. Premi "Copia risultati" e incollali nella chat.', 'ok');
  });

btnCopy.onclick = () => void copyResults();

// ---------- avvio ----------
if (!window.isSecureContext) setStatus('Questa pagina non è in HTTPS: la fotocamera non funzionerà.', 'err');
else if (!hasRVFC(video)) setStatus('Attenzione: requestVideoFrameCallback non supportato, gli fps non si possono misurare.', 'err');
setBusy(false);
renderResults();
