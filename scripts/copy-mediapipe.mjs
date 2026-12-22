// Copia i file WASM di MediaPipe dentro public/, così l'app non dipende da un CDN.
import { cpSync, existsSync, mkdirSync } from 'node:fs';
const src = 'node_modules/@mediapipe/tasks-vision/wasm';
const dst = 'public/mediapipe/wasm';
if (!existsSync(src)) {
  console.error('Manca ' + src + ': esegui prima npm install');
  process.exit(1);
}
mkdirSync(dst, { recursive: true });
// Solo i file della visione (non il mask tracker, che non usiamo).
cpSync(src, dst, { recursive: true, filter: (f) => !/mask_tracker/.test(f) });
console.log('WASM MediaPipe copiati in ' + dst);
