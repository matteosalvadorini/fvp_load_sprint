// Profilo Forza-Velocità-Potenza dello sprint ("simple method", Samozino et al. 2016).
// Replica i calcoli del foglio Excel di riferimento. Solo funzioni pure: niente UI, niente I/O.

import { levenbergMarquardt } from './levenbergMarquardt';

export const G = 9.81; // m/s², come nel foglio

// ---------------------------------------------------------------- utilità

export class FvpError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = 'FvpError';
  }
}

export interface LinearFit {
  slope: number;
  intercept: number;
}

/** Regressione lineare ordinaria ai minimi quadrati di y su x. */
export function linearRegression(x: number[], y: number[]): LinearFit {
  const n = x.length;
  if (n < 2 || y.length !== n) throw new FvpError('Regressione: servono almeno 2 punti con x e y della stessa lunghezza.');
  const mx = x.reduce((a, b) => a + b, 0) / n;
  const my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
  }
  const slope = sxy / sxx;
  return { slope, intercept: my - slope * mx };
}

export interface Environment {
  mass_kg: number;
  height_m: number;
  /** °C, default 20 */
  temperature_C?: number;
  /** mmHg, default 760. Nel foglio la cella dice "hPa" ma la formula divide per 760: è in mmHg. */
  pressure_mmHg?: number;
}

/** Converte hPa in mmHg. */
export const hPaToMmHg = (hPa: number) => hPa * 0.750062;

/** Coefficiente aerodinamico k [kg/m] (Arsac & Locatelli 2002), vento nullo. */
export function airDragK(env: Environment): number {
  const T = env.temperature_C ?? 20;
  const P = env.pressure_mmHg ?? 760;
  const rho = 1.293 * (P / 760) * (273 / (273 + T)); // kg/m³
  const Af = 0.2025 * env.height_m ** 0.725 * env.mass_kg ** 0.425 * 0.266; // m²
  const Cd = 0.9;
  return 0.5 * rho * Af * Cd;
}

function checkEnv(env: Environment) {
  if (!(env.mass_kg > 0)) throw new FvpError('La massa deve essere maggiore di 0 kg.');
  if (!(env.height_m > 0)) throw new FvpError('La statura deve essere maggiore di 0 m.');
  if (env.height_m > 3) throw new FvpError('Statura non plausibile: va espressa in metri (es. 1.78).');
}

function checkPlausible(vmax: number, tau: number) {
  if (!Number.isFinite(vmax) || !Number.isFinite(tau)) throw new FvpError('Il fit non è andato a buon fine (valori non numerici).');
  if (vmax <= 0 || tau <= 0) throw new FvpError('Il fit ha dato Vmax o τ non positivi: controlla i dati.');
  if (vmax > 13) throw new FvpError(`Vmax = ${vmax.toFixed(2)} m/s non è plausibile (> 13 m/s): controlla tempi e distanze.`);
  if (tau > 3) throw new FvpError(`τ = ${tau.toFixed(2)} s non è plausibile (> 3 s): controlla tempi e distanze.`);
}

function strictlyIncreasing(a: number[]) {
  return a.every((v, i) => i === 0 || v > a[i - 1]);
}

// ---------------------------------------------------------------- 1. da tempi di passaggio

/** Posizione del modello: x(t) = Vmax·(t + τ·e^(−t/τ)) − Vmax·τ  [m] */
export const modelPosition = (t: number, vmax: number, tau: number) => vmax * (t + tau * Math.exp(-t / tau)) - vmax * tau;
/** Velocità del modello: v(t) = Vmax·(1 − e^(−t/τ))  [m/s] */
export const modelVelocity = (t: number, vmax: number, tau: number) => vmax * (1 - Math.exp(-t / tau));
/** Accelerazione del modello: a(t) = (Vmax/τ)·e^(−t/τ)  [m/s²] */
export const modelAcceleration = (t: number, vmax: number, tau: number) => (vmax / tau) * Math.exp(-t / tau);

export interface SplitInput extends Environment {
  /** Distanze degli split [m], crescenti, es. [5, 10, 15, 20, 25, 30] */
  distances_m: number[];
  /** Tempi cumulativi dalla partenza [s] */
  times_s: number[];
  /** Distanza a cui leggere "Max speed" [m]; default ultimo split */
  target_distance_m?: number;
}

export interface FvpCurves {
  t_s: number[];
  x_m: number[];
  v_ms: number[];
  a_ms2: number[];
  Fair_N: number[];
  FH_N: number[];
  FH_rel_Nkg: number[];
  PH_W: number[];
  PH_rel_Wkg: number[];
  /** RF in frazione 0–1; NaN dove non calcolato (t < 0,51 s nel metodo split) */
  RF: number[];
}

export interface FvpProfile {
  vmax_ms: number;
  tau_s: number;
  sse: number;
  r2: number;
  F0_Nkg: number;
  F0_N: number;
  V0_ms: number;
  Pmax_Wkg: number;
  Pmax_W: number;
  SFV: number; // N·s/m/kg
  Vopt_ms: number;
  RFmax: number; // frazione 0–1
  DRF: number; // pendenza RF su v
  k_kgm: number;
  maxSpeed_ms: number;
  curves: FvpCurves;
}

export const GRID_DT = 0.01;
export const GRID_N = 600; // t = 0,01 … 6,00 s
const RF_FIRST_K = 51; // la colonna RF del foglio parte da t = 0,51 s

/** Fit di Vmax e τ sui tempi di passaggio (minimi quadrati sulla posizione). */
export function fitSplits(distances_m: number[], times_s: number[]) {
  const n = distances_m.length;
  if (n !== times_s.length) throw new FvpError('Distanze e tempi devono avere lo stesso numero di valori.');
  if (n < 3) throw new FvpError('Servono almeno 3 tempi di passaggio (meglio 5 o più).');
  if (!distances_m.every((d) => d > 0) || !strictlyIncreasing(distances_m)) throw new FvpError('Le distanze devono essere positive e crescenti.');
  if (!times_s.every((t) => t > 0) || !strictlyIncreasing(times_s)) throw new FvpError('I tempi devono essere positivi e crescenti.');

  const lastV = (distances_m[n - 1] - distances_m[n - 2]) / (times_s[n - 1] - times_s[n - 2]);
  const p0 = [Number.isFinite(lastV) && lastV > 0 ? 1.1 * lastV : 9, 1.0];
  const fit = levenbergMarquardt(
    {
      residuals: ([V, tau]) => times_s.map((t, i) => modelPosition(t, V, tau) - distances_m[i]),
      jacobian: ([V, tau]) =>
        times_s.map((t) => {
          const e = Math.exp(-t / tau);
          return [t + tau * e - tau, V * (e * (1 + t / tau) - 1)];
        }),
      feasible: ([V, tau]) => V > 0 && tau > 0,
    },
    p0,
  );
  if (!fit.converged) throw new FvpError('Il fit non converge: controlla tempi e distanze.');
  const [vmax, tau] = fit.params;
  checkPlausible(vmax, tau);
  const mean = distances_m.reduce((a, b) => a + b, 0) / n;
  const sst = distances_m.reduce((a, d) => a + (d - mean) ** 2, 0);
  return { vmax, tau, sse: fit.sse, r2: 1 - fit.sse / sst };
}

/** FVP completo dai tempi di passaggio. */
export function fvpFromSplits(input: SplitInput): FvpProfile {
  checkEnv(input);
  const { vmax, tau, sse, r2 } = fitSplits(input.distances_m, input.times_s);
  const mass = input.mass_kg;
  const k = airDragK(input);
  const target = input.target_distance_m ?? input.distances_m[input.distances_m.length - 1];

  const c: FvpCurves = { t_s: [], x_m: [], v_ms: [], a_ms2: [], Fair_N: [], FH_N: [], FH_rel_Nkg: [], PH_W: [], PH_rel_Wkg: [], RF: [] };
  let x = 0;
  for (let kk = 1; kk <= GRID_N; kk++) {
    const t = kk / 100;
    const v = modelVelocity(t, vmax, tau);
    const a = modelAcceleration(t, vmax, tau);
    // Posizione come nel foglio: x(0,01) = 0, poi integrazione a rettangoli.
    if (kk > 1) x += v * GRID_DT;
    const Fair = k * v * v;
    const FH = mass * a + Fair;
    c.t_s.push(t);
    c.x_m.push(x);
    c.v_ms.push(v);
    c.a_ms2.push(a);
    c.Fair_N.push(Fair);
    c.FH_N.push(FH);
    c.FH_rel_Nkg.push(FH / mass);
    c.PH_W.push(FH * v);
    c.PH_rel_Wkg.push((FH / mass) * v);
    c.RF.push(kk >= RF_FIRST_K ? FH / Math.sqrt(FH * FH + (mass * G) ** 2) : NaN);
  }

  const fv = linearRegression(c.v_ms, c.FH_rel_Nkg);
  const F0 = fv.intercept;
  const SFV = fv.slope;
  const V0 = -F0 / SFV;

  const rfV = c.v_ms.slice(RF_FIRST_K - 1);
  const rf = c.RF.slice(RF_FIRST_K - 1);
  const RFmax = Math.max(...rf);
  const DRF = linearRegression(rfV, rf).slope;

  // "Max speed" come il CERCA.VERT approssimato del foglio: ultima riga con x ≤ target.
  let idx = 0;
  for (let i = 0; i < c.x_m.length; i++) if (c.x_m[i] <= target) idx = i;
  const maxSpeed = c.v_ms[idx];

  return {
    vmax_ms: vmax,
    tau_s: tau,
    sse,
    r2,
    F0_Nkg: F0,
    F0_N: F0 * mass,
    V0_ms: V0,
    Pmax_Wkg: (F0 * V0) / 4,
    Pmax_W: ((F0 * V0) / 4) * mass,
    SFV,
    Vopt_ms: V0 / 2,
    RFmax,
    DRF,
    k_kgm: k,
    maxSpeed_ms: maxSpeed,
    curves: c,
  };
}

// ---------------------------------------------------------------- 2. da curva velocità-tempo (radar/laser)

export interface VelocityInput extends Environment {
  t_s: number[];
  /** Velocità misurata [m/s] (se in km/h dividi per 3,6) */
  v_measured_ms: number[];
}

export interface VelocityProfile extends Omit<FvpProfile, 'maxSpeed_ms' | 'r2'> {
  td_s: number;
  F0_rel_Nkg: number;
  /** Posizione integrata dai campioni [m] */
  x_int_m: number[];
  /** Posizione dal modello [m] */
  x_model_m: number[];
}

export function fvpFromVelocity(input: VelocityInput): VelocityProfile {
  checkEnv(input);
  const { t_s: ts, v_measured_ms: vm } = input;
  if (ts.length !== vm.length) throw new FvpError('Tempi e velocità devono avere lo stesso numero di valori.');
  if (ts.length < 10) throw new FvpError('Servono almeno 10 campioni di velocità.');
  if (!strictlyIncreasing(ts)) throw new FvpError('I tempi devono essere crescenti.');

  const fit = levenbergMarquardt(
    {
      residuals: ([V, tau, td]) => ts.map((t, i) => V * (1 - Math.exp(-(t - td) / tau)) - vm[i]),
      jacobian: ([V, tau, td]) =>
        ts.map((t) => {
          const e = Math.exp(-(t - td) / tau);
          return [1 - e, (-V * e * (t - td)) / (tau * tau), (-V * e) / tau];
        }),
      feasible: ([V, tau]) => V > 0 && tau > 0,
    },
    [Math.max(...vm), 1.0, 0],
  );
  if (!fit.converged) throw new FvpError('Il fit della velocità non converge: controlla i dati.');
  const [vmax, tau, td] = fit.params;
  checkPlausible(vmax, tau);

  const mass = input.mass_kg;
  const k = airDragK(input);
  const c: FvpCurves = { t_s: [], x_m: [], v_ms: [], a_ms2: [], Fair_N: [], FH_N: [], FH_rel_Nkg: [], PH_W: [], PH_rel_Wkg: [], RF: [] };
  const xInt: number[] = [];
  const xModel: number[] = [];
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i];
    const e = Math.exp(-(t - td) / tau);
    const v = vmax * (1 - e);
    const a = (vmax / tau) * e;
    const FH = mass * a + k * v * v;
    xModel.push(vmax * (t + tau * e) - vmax * tau);
    xInt.push(i === 0 ? 0 : v * (t - ts[i - 1]) + xInt[i - 1]);
    c.t_s.push(t);
    c.x_m.push(xModel[i]);
    c.v_ms.push(v);
    c.a_ms2.push(a);
    c.Fair_N.push(k * v * v);
    c.FH_N.push(FH);
    c.FH_rel_Nkg.push(FH / mass);
    c.PH_W.push(FH * v);
    c.PH_rel_Wkg.push((FH / mass) * v);
    c.RF.push(FH / Math.sqrt(FH * FH + (mass * G) ** 2));
  }

  const F0 = linearRegression(c.v_ms, c.FH_N).intercept;
  const F0rel = F0 / mass;
  const SFV = linearRegression(c.v_ms, c.FH_rel_Nkg).slope;
  const V0 = -F0rel / SFV;
  const Pmax = (F0 * V0) / 4;

  const first = ts.findIndex((t) => t >= 0.3);
  if (first < 0 || ts.length - first < 2) throw new FvpError('Servono campioni dopo 0,30 s per calcolare RF.');
  const RFmax = c.RF[first];
  const DRF = linearRegression(c.v_ms.slice(first), c.RF.slice(first)).slope;

  return {
    vmax_ms: vmax,
    tau_s: tau,
    td_s: td,
    sse: fit.sse,
    F0_N: F0,
    F0_rel_Nkg: F0rel,
    F0_Nkg: F0rel,
    V0_ms: V0,
    Pmax_W: Pmax,
    Pmax_Wkg: Pmax / mass,
    SFV,
    Vopt_ms: V0 / 2,
    RFmax,
    DRF,
    k_kgm: k,
    curves: c,
    x_int_m: xInt,
    x_model_m: xModel,
  };
}

// ---------------------------------------------------------------- 3. parallasse della videocamera

/**
 * Dove mettere i paletti perché, visti dalla camera, siano allineati con l'atleta.
 * @param D_m distanza perpendicolare camera – linea di corsa [m]
 * @param d_m distanza linea dei paletti – linea di corsa [m]
 * @param xCam_m posizione della camera lungo il rettilineo, dalla partenza [m]
 * @param xAthlete_m distanze desiderate sulla linea di corsa [m]
 * @returns posizioni dei paletti [m]
 */
export function parallaxMarkers(D_m: number, d_m: number, xCam_m: number, xAthlete_m: number[]): number[] {
  if (!(D_m > 0)) throw new FvpError('La distanza camera – corsia deve essere maggiore di 0.');
  if (d_m < 0 || d_m >= D_m) throw new FvpError('La linea dei paletti deve stare tra la camera e la corsia.');
  return xAthlete_m.map((x) => x - (d_m * (x - xCam_m)) / D_m);
}
