import '../style.css';
import './fvp.css';
import { fvpFromSplits, fvpFromVelocity, FvpError, hPaToMmHg, modelPosition, parallaxMarkers, type Environment } from './fvp';
import { fmt, renderChart } from './chart';
import { loadLastRun } from './splitStore';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const inp = (id: string) => $<HTMLInputElement>(id);
const C1 = 'var(--series-1)';
const C2 = 'var(--series-2)';
// Sotto questo R² l'adattamento è considerato scarso e i valori del modello non si mostrano.
const MIN_R2 = 0.99;

const EXAMPLE = {
  dist: '5, 10, 15, 20, 25, 30',
  times: '1.54, 2.382, 3.105, 3.812, 4.494, 5.192',
  mass: '85',
  height: '1.78',
  temp: '20',
  press: '900',
  target: '30',
};

function parseList(s: string): number[] {
  // "5, 10, 15" oppure "1,54; 2,382" (virgola decimale se si separa con il punto e virgola)
  const parts = s.includes(';') ? s.split(';') : s.split(/[\s,]+/);
  return parts.map((x) => x.trim().replace(',', '.')).filter(Boolean).map(Number);
}
function num(id: string): number {
  return Number(inp(id).value.trim().replace(',', '.'));
}

function env(): Environment {
  const p = num('press');
  return {
    mass_kg: num('mass'),
    height_m: num('height'),
    temperature_C: num('temp'),
    pressure_mmHg: $<HTMLSelectElement>('press-unit').value === 'hPa' ? hPaToMmHg(p) : p,
  };
}

function showError(msg: string | null) {
  const e = $('error');
  e.hidden = !msg;
  e.textContent = msg ?? '';
}

function esc(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
}
function table(head: string[], rows: string[][]) {
  return `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;
}
function kpi(label: string, value: string, unit: string, sub = '') {
  return `<div class="kpi"><div class="kpi-l">${label}</div><div class="kpi-v">${value}<small> ${unit}</small></div>${sub ? `<div class="kpi-s">${sub}</div>` : ''}</div>`;
}

function calculate() {
  showError(null);
  $('out').hidden = true;
  try {
    let d = parseList(inp('dist').value);
    let t = parseList(inp('times').value);
    if (d.length !== t.length) throw new FvpError(`Hai inserito ${d.length} distanze e ${t.length} tempi: devono essere lo stesso numero.`);
    if (d.some((x) => !Number.isFinite(x)) || t.some((x) => !Number.isFinite(x))) throw new FvpError('Controlla distanze e tempi: c\'è un valore non numerico.');
    // Il cancello 0 m (tempo 0 per definizione) non entra nel fit.
    const keep = d.map((x) => x > 0);
    d = d.filter((_, i) => keep[i]);
    t = t.filter((_, i) => keep[i]);
    const target = inp('target').value.trim() ? num('target') : undefined;
    const p = fvpFromSplits({ ...env(), distances_m: d, times_s: t, target_distance_m: target });

    // tempi misurati
    const rows = d.map((di, i) => {
      const d0 = i ? d[i - 1] : 0;
      const t0 = i ? t[i - 1] : 0;
      const res = modelPosition(t[i], p.vmax_ms, p.tau_s) - di;
      return [`${fmt(di, 1)} m`, fmt(t[i], 2), fmt(t[i] - t0, 2), fmt((di - d0) / (t[i] - t0), 2), fmt(res * 100, 1)];
    });
    $('splits').innerHTML = table(['Cancello', 'Tempo (s)', 'Parziale (s)', 'Velocità media tratto (m/s)', 'Scarto dal modello (cm)'], rows);
    $('out').hidden = false;

    const q = $('quality');
    const fewNote = d.length < 5 ? ' Con meno di 5 cancelli la stima è poco robusta.' : '';
    if (p.r2 < MIN_R2) {
      q.className = 'status err';
      q.textContent = `Adattamento scarso (R² = ${fmt(p.r2, 4)}): i valori del modello non sono affidabili e non vengono mostrati. Controlla i tempi.${fewNote}`;
      $('kpis').innerHTML = '';
      for (const id of ['ch-vt', 'ch-fv', 'ch-pv', 'ch-rf']) $(id).innerHTML = '';
      return;
    }
    q.className = 'status ' + (fewNote ? 'info' : 'ok');
    q.textContent = `Qualità dell'adattamento: R² = ${fmt(p.r2, 5)}, SSE = ${fmt(p.sse, 5)} m². ${fewNote}`;

    $('kpis').innerHTML = [
      kpi('Vmax', fmt(p.vmax_ms, 2), 'm/s'),
      kpi('τ', fmt(p.tau_s, 3), 's'),
      kpi('F0', fmt(p.F0_Nkg, 2), 'N/kg', `${fmt(p.F0_N, 0)} N`),
      kpi('V0', fmt(p.V0_ms, 2), 'm/s'),
      kpi('Pmax', fmt(p.Pmax_Wkg, 2), 'W/kg', `${fmt(p.Pmax_W, 0)} W`),
      kpi('S<sub>FV</sub>', fmt(p.SFV, 3), 'N·s/m/kg'),
      kpi('Vopt', fmt(p.Vopt_ms, 2), 'm/s'),
      kpi('RFmax', fmt(p.RFmax * 100, 1), '%', 'da 0,51 s'),
      kpi('D<sub>RF</sub>', fmt(p.DRF, 4), ''),
      kpi(`Velocità a ${fmt(target ?? d[d.length - 1], 0)} m`, fmt(p.maxSpeed_ms, 2), 'm/s'),
      kpi('k aria', fmt(p.k_kgm, 4), 'kg/m'),
    ].join('');

    const c = p.curves;
    const tMax = Math.min(6, Math.ceil(t[t.length - 1] + 1));
    const nShow = Math.round(tMax * 100);
    const midT = t.map((ti, i) => ((i ? t[i - 1] : 0) + ti) / 2);
    const segV = d.map((di, i) => (di - (i ? d[i - 1] : 0)) / (t[i] - (i ? t[i - 1] : 0)));
    renderChart($('ch-vt'), {
      title: 'Velocità nel tempo',
      xLabel: 'Tempo',
      xUnit: 's',
      yLabel: 'Velocità',
      yUnit: 'm/s',
      xMin: 0,
      yMin: 0,
      series: [
        { name: 'Modello v(t)', color: C1, kind: 'line', x: [0, ...c.t_s.slice(0, nShow)], y: [0, ...c.v_ms.slice(0, nShow)] },
        { name: 'Velocità media dei tratti (misurata)', color: C2, kind: 'points', x: midT, y: segV },
      ],
    });

    const vLine = Array.from({ length: 101 }, (_, i) => (p.V0_ms * i) / 100);
    renderChart($('ch-fv'), {
      title: 'Forza-velocità',
      xLabel: 'Velocità',
      xUnit: 'm/s',
      yLabel: 'Forza orizzontale',
      yUnit: 'N/kg',
      xMin: 0,
      yMin: 0,
      series: [{ name: 'F-v', color: C1, kind: 'line', x: vLine, y: vLine.map((v) => p.F0_Nkg + p.SFV * v) }],
      markers: [
        { x: 0, y: p.F0_Nkg, label: `F0 ${fmt(p.F0_Nkg, 2)} N/kg` },
        { x: p.V0_ms, y: 0, label: `V0 ${fmt(p.V0_ms, 2)} m/s` },
      ],
    });
    renderChart($('ch-pv'), {
      title: 'Potenza-velocità',
      xLabel: 'Velocità',
      xUnit: 'm/s',
      yLabel: 'Potenza orizzontale',
      yUnit: 'W/kg',
      xMin: 0,
      yMin: 0,
      series: [{ name: 'P-v', color: C1, kind: 'line', x: vLine, y: vLine.map((v) => v * (p.F0_Nkg + p.SFV * v)) }],
      markers: [{ x: p.Vopt_ms, y: p.Pmax_Wkg, label: `Pmax ${fmt(p.Pmax_Wkg, 2)} W/kg a ${fmt(p.Vopt_ms, 2)} m/s` }],
    });
    const rfIdx = c.RF.map((r, i) => (Number.isFinite(r) && i < nShow ? i : -1)).filter((i) => i >= 0);
    renderChart($('ch-rf'), {
      title: 'Efficacia meccanica (RF) e velocità, da 0,51 s',
      xLabel: 'Velocità',
      xUnit: 'm/s',
      yLabel: 'RF',
      yUnit: '%',
      yMin: 0,
      series: [{ name: 'RF', color: C1, kind: 'line', x: rfIdx.map((i) => c.v_ms[i]), y: rfIdx.map((i) => c.RF[i] * 100) }],
      markers: [{ x: c.v_ms[rfIdx[0]], y: p.RFmax * 100, label: `RFmax ${fmt(p.RFmax * 100, 1)} %` }],
    });
  } catch (e) {
    showError(e instanceof Error ? e.message : String(e));
  }
}

function parallax() {
  try {
    const xs = parseList(inp('px-x').value);
    const m = parallaxMarkers(num('px-D'), num('px-d'), num('px-cam'), xs);
    $('px-out').innerHTML = table(
      ['Distanza voluta (m)', 'Metti il paletto a (m)', 'Spostamento (cm)'],
      xs.map((x, i) => [fmt(x, 2), fmt(m[i], 3), fmt((m[i] - x) * 100, 1)]),
    );
  } catch (e) {
    $('px-out').innerHTML = `<div class="status err">${esc(e instanceof Error ? e.message : String(e))}</div>`;
  }
}

function radar() {
  const out = $('radar-out');
  try {
    const lines = $<HTMLTextAreaElement>('radar').value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const t: number[] = [];
    const v: number[] = [];
    const kmh = inp('radar-kmh').checked;
    for (const l of lines) {
      const [a, b] = l.split(/[;\t ]+/).map((x) => Number(x.replace(',', '.')));
      if (!Number.isFinite(a) || !Number.isFinite(b)) throw new FvpError(`Riga non valida: "${l}"`);
      t.push(a);
      v.push(kmh ? b / 3.6 : b);
    }
    const p = fvpFromVelocity({ ...env(), t_s: t, v_measured_ms: v });
    out.innerHTML =
      `<p class="muted">Valori stimati dal modello (non misure dirette).</p><div class="kpis">` +
      [
        kpi('Vmax', fmt(p.vmax_ms, 2), 'm/s'),
        kpi('τ', fmt(p.tau_s, 3), 's'),
        kpi('Ritardo t<sub>d</sub>', fmt(p.td_s, 3), 's'),
        kpi('F0', fmt(p.F0_rel_Nkg, 2), 'N/kg', `${fmt(p.F0_N, 0)} N`),
        kpi('V0', fmt(p.V0_ms, 2), 'm/s'),
        kpi('Pmax', fmt(p.Pmax_Wkg, 2), 'W/kg', `${fmt(p.Pmax_W, 0)} W`),
        kpi('S<sub>FV</sub>', fmt(p.SFV, 3), 'N·s/m/kg'),
        kpi('RFmax', fmt(p.RFmax * 100, 1), '%', 'primo campione ≥ 0,30 s'),
        kpi('D<sub>RF</sub>', fmt(p.DRF, 4), ''),
      ].join('') +
      `</div><div id="ch-radar"></div>`;
    renderChart($('ch-radar'), {
      title: 'Velocità nel tempo (radar)',
      xLabel: 'Tempo',
      xUnit: 's',
      yLabel: 'Velocità',
      yUnit: 'm/s',
      yMin: 0,
      series: [
        { name: 'Modello', color: C1, kind: 'line', x: t, y: p.curves.v_ms },
        { name: 'Misurata', color: C2, kind: 'points', x: t, y: v },
      ],
    });
  } catch (e) {
    out.innerHTML = `<div class="status err">${esc(e instanceof Error ? e.message : String(e))}</div>`;
  }
}

function fillExample() {
  for (const [k, v] of Object.entries(EXAMPLE)) inp(k).value = v;
  $<HTMLSelectElement>('press-unit').value = 'mmHg';
  $('source').textContent = 'Dati di esempio del foglio Excel di riferimento.';
}

// ---------- avvio ----------
$('calc').onclick = calculate;
$('example').onclick = () => {
  fillExample();
  calculate();
};
$('px-calc').onclick = parallax;
$('radar-calc').onclick = radar;

const last = loadLastRun();
if (location.hash === '#esempio') {
  fillExample();
  calculate();
} else if (last) {
  inp('dist').value = last.distances_m.join(', ');
  inp('times').value = last.times_s.join(', ');
  $('source').textContent = `Tempi dell'ultima prova${last.athlete ? ' di ' + last.athlete : ''}${last.date ? ' del ' + new Date(last.date).toLocaleString('it-IT') : ''}. Inserisci massa e statura e premi Calcola.`;
} else {
  $('source').textContent = 'Il cronometro non ha ancora salvato prove (arriverà con le fasi 4-5). Puoi inserire i tempi a mano o provare l\'esempio del foglio.';
}
