// Grafico SVG minimale a un solo asse y, con mirino e tooltip al passaggio del dito/mouse.

export interface Series {
  name: string;
  color: string; // var(--series-N)
  x: number[];
  y: number[];
  kind: 'line' | 'points';
  dashed?: boolean;
}

export interface Marker {
  x: number;
  y: number;
  label: string;
}

export interface ChartSpec {
  title: string;
  xLabel: string;
  yLabel: string;
  xUnit: string;
  yUnit: string;
  series: Series[];
  markers?: Marker[];
  xMin?: number;
  yMin?: number;
  yDecimals?: number;
  xDecimals?: number;
}

const W = 640;
const H = 300;
const M = { l: 52, r: 24, t: 14, b: 42 };

function niceStep(min: number, max: number, count = 5): number {
  const raw = (max - min || 1) / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
}

/** Tacche "tonde" dentro [min, max]. Con extend = true l'ultima tacca copre il massimo. */
function niceTicks(min: number, max: number, extend = false, count = 5): number[] {
  const step = niceStep(min, max, count);
  const end = extend ? Math.ceil(max / step - 1e-9) * step : max;
  const out: number[] = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= end + step * 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

const svgNS = 'http://www.w3.org/2000/svg';
function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element) {
  const e = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent?.appendChild(e);
  return e;
}

export function renderChart(container: HTMLElement, spec: ChartSpec): void {
  container.innerHTML = '';
  container.classList.add('chart');
  const h = document.createElement('h3');
  h.textContent = spec.title;
  container.appendChild(h);

  if (spec.series.length >= 2) {
    const lg = document.createElement('div');
    lg.className = 'legend';
    for (const s of spec.series) {
      const it = document.createElement('span');
      it.innerHTML = `<i class="${s.kind}${s.dashed ? ' dashed' : ''}" style="--c:${s.color}"></i>`;
      it.append(s.name);
      lg.appendChild(it);
    }
    container.appendChild(lg);
  }

  const allX = spec.series.flatMap((s) => s.x).concat((spec.markers ?? []).map((m) => m.x));
  const allY = spec.series.flatMap((s) => s.y).concat((spec.markers ?? []).map((m) => m.y)).filter(Number.isFinite);
  const x0 = spec.xMin ?? Math.min(...allX);
  const x1 = Math.max(...allX);
  const y0 = spec.yMin ?? Math.min(...allY);
  const y1raw = Math.max(...allY);
  const yTicks = niceTicks(y0, y1raw + (y1raw - y0) * 0.06, true);
  const y1 = yTicks[yTicks.length - 1];
  const xTicks = niceTicks(x0, x1);
  const sx = (x: number) => M.l + ((x - x0) / (x1 - x0)) * (W - M.l - M.r);
  const sy = (y: number) => H - M.b - ((y - y0) / (y1 - y0)) * (H - M.t - M.b);

  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': spec.title });
  container.appendChild(svg);

  // griglia e assi (recessivi)
  for (const t of yTicks) {
    el('line', { x1: M.l, x2: W - M.r, y1: sy(t), y2: sy(t), class: 'grid' }, svg);
    el('text', { x: M.l - 6, y: sy(t) + 4, class: 'tick', 'text-anchor': 'end' }, svg).textContent = fmt(t, spec.yDecimals ?? 1);
  }
  for (const t of xTicks) {
    el('text', { x: sx(t), y: H - M.b + 16, class: 'tick', 'text-anchor': 'middle' }, svg).textContent = fmt(t, spec.xDecimals ?? 1);
  }
  el('line', { x1: M.l, x2: W - M.r, y1: H - M.b, y2: H - M.b, class: 'axis' }, svg);
  el('text', { x: (M.l + W - M.r) / 2, y: H - 6, class: 'axis-label', 'text-anchor': 'middle' }, svg).textContent = `${spec.xLabel} (${spec.xUnit})`;
  el('text', { x: 12, y: M.t + (H - M.t - M.b) / 2, class: 'axis-label', 'text-anchor': 'middle', transform: `rotate(-90 12 ${M.t + (H - M.t - M.b) / 2})` }, svg).textContent =
    `${spec.yLabel} (${spec.yUnit})`;

  // serie
  for (const s of spec.series) {
    if (s.kind === 'line') {
      const d = s.x
        .map((x, i) => (Number.isFinite(s.y[i]) ? `${sx(x).toFixed(1)},${sy(s.y[i]).toFixed(1)}` : null))
        .filter(Boolean)
        .join(' L');
      el('path', { d: 'M' + d, class: 'line' + (s.dashed ? ' dashed' : ''), style: `stroke:${s.color}` }, svg);
    } else {
      s.x.forEach((x, i) => el('circle', { cx: sx(x), cy: sy(s.y[i]), r: 5, class: 'pt', style: `fill:${s.color}` }, svg));
    }
  }
  // punti notevoli con etichetta
  for (const m of spec.markers ?? []) {
    el('circle', { cx: sx(m.x), cy: sy(m.y), r: 5, class: 'marker' }, svg);
    const right = sx(m.x) < W / 2;
    el('text', { x: sx(m.x) + (right ? 9 : -9), y: sy(m.y) - 8, class: 'mlabel', 'text-anchor': right ? 'start' : 'end' }, svg).textContent = m.label;
  }

  // livello interattivo: mirino + tooltip
  const cross = el('line', { y1: M.t, y2: H - M.b, class: 'cross', visibility: 'hidden' }, svg);
  const dots = spec.series.map((s) => el('circle', { r: 5, class: 'hover-dot', style: `fill:${s.color}`, visibility: 'hidden' }, svg));
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.hidden = true;
  container.appendChild(tip);
  const hit = el('rect', { x: M.l, y: M.t, width: W - M.l - M.r, height: H - M.t - M.b, fill: 'transparent' }, svg);

  const move = (ev: PointerEvent) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    const xv = x0 + ((px - M.l) / (W - M.l - M.r)) * (x1 - x0);
    const rows: string[] = [];
    let cx = px;
    spec.series.forEach((s, si) => {
      let best = -1;
      let bd = Infinity;
      s.x.forEach((x, i) => {
        const d = Math.abs(x - xv);
        if (d < bd && Number.isFinite(s.y[i])) {
          bd = d;
          best = i;
        }
      });
      const tol = s.kind === 'points' ? (x1 - x0) * 0.04 : Infinity;
      if (best < 0 || bd > tol) {
        dots[si].setAttribute('visibility', 'hidden');
        return;
      }
      dots[si].setAttribute('cx', String(sx(s.x[best])));
      dots[si].setAttribute('cy', String(sy(s.y[best])));
      dots[si].setAttribute('visibility', 'visible');
      if (s.kind === 'line') cx = sx(s.x[best]);
      rows.push(
        `<div><i class="${s.kind}" style="--c:${s.color}"></i>${s.name}: <b>${fmt(s.y[best], (spec.yDecimals ?? 1) + 1)} ${spec.yUnit}</b>` +
          (s.kind === 'points' ? ` a ${fmt(s.x[best], 2)} ${spec.xUnit}` : '') +
          '</div>',
      );
    });
    cross.setAttribute('x1', String(cx));
    cross.setAttribute('x2', String(cx));
    cross.setAttribute('visibility', 'visible');
    tip.innerHTML = `<div class="tip-x">${spec.xLabel}: ${fmt(xv, 2)} ${spec.xUnit}</div>` + rows.join('');
    tip.hidden = false;
    const cr = container.getBoundingClientRect();
    const left = ev.clientX - cr.left;
    tip.style.left = `${Math.min(left + 12, cr.width - tip.offsetWidth - 4)}px`;
    tip.style.top = `${ev.clientY - cr.top - tip.offsetHeight - 12}px`;
  };
  const leave = () => {
    tip.hidden = true;
    cross.setAttribute('visibility', 'hidden');
    dots.forEach((d) => d.setAttribute('visibility', 'hidden'));
  };
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', leave);
}

export function fmt(v: number, dec: number): string {
  return Number.isFinite(v) ? v.toLocaleString('it-IT', { minimumFractionDigits: dec, maximumFractionDigits: dec }) : '—';
}
