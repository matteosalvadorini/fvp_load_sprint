import { describe, expect, it } from 'vitest';
import { airDragK, fvpFromSplits, fvpFromVelocity, FvpError, parallaxMarkers } from './fvp';

const rel = (got: number, exp: number, tol: number) => expect(Math.abs(got - exp) / Math.abs(exp)).toBeLessThan(tol);

describe('1. FVP da tempi di passaggio (valori del foglio Excel)', () => {
  const p = fvpFromSplits({
    distances_m: [5, 10, 15, 20, 25, 30],
    times_s: [1.54, 2.382, 3.105, 3.812, 4.494, 5.192],
    mass_kg: 85,
    height_m: 1.78,
    temperature_C: 20,
    pressure_mmHg: 900,
    target_distance_m: 30,
  });

  it('Vmax e τ', () => {
    rel(p.vmax_ms, 7.52429, 1e-4);
    rel(p.tau_s, 1.21111, 1e-4);
  });
  it('SSE e k', () => {
    rel(p.sse, 0.023831, 1e-3);
    rel(p.k_kgm, 0.347056, 1e-3);
  });
  it('profilo F-v', () => {
    rel(p.F0_Nkg, 6.14745, 1e-3);
    rel(p.V0_ms, 7.80185, 1e-3);
    rel(p.Pmax_Wkg, 11.99037, 1e-3);
    rel(p.SFV, -0.787947, 1e-3);
    rel(p.Vopt_ms, 3.90093, 1e-3);
    rel(p.F0_N, 6.14745 * 85, 1e-3);
    rel(p.Pmax_W, 11.99037 * 85, 1e-3);
  });
  it('RF da 0,51 s e Max speed', () => {
    rel(p.RFmax, 0.386007, 1e-3);
    rel(p.DRF, -0.0751246, 1e-3);
    rel(p.maxSpeed_ms, 7.41896, 1e-3);
  });
  it('griglia di 600 punti', () => {
    expect(p.curves.t_s.length).toBe(600);
    expect(p.curves.x_m[0]).toBe(0);
    expect(p.r2).toBeGreaterThan(0.999);
  });
});

describe('controlli degli input', () => {
  const base = { mass_kg: 80, height_m: 1.8 };
  it('tempi non crescenti', () => {
    expect(() => fvpFromSplits({ ...base, distances_m: [5, 10, 15], times_s: [1.5, 1.4, 3] })).toThrow(FvpError);
  });
  it('troppo pochi split', () => {
    expect(() => fvpFromSplits({ ...base, distances_m: [5, 10], times_s: [1.5, 2.4] })).toThrow(/almeno 3/);
  });
  it('massa non valida', () => {
    expect(() => fvpFromSplits({ ...base, mass_kg: 0, distances_m: [5, 10, 15], times_s: [1.5, 2.4, 3.1] })).toThrow(/massa/);
  });
  it('dati non plausibili', () => {
    // Velocità crescente quasi lineare: τ enorme
    expect(() => fvpFromSplits({ ...base, distances_m: [5, 10, 15, 20], times_s: [3, 4.2, 5.1, 5.8] })).toThrow(FvpError);
  });
});

describe('2. FVP da curva velocità-tempo (dati sintetici)', () => {
  // Generatore pseudo-casuale con seme fisso, così il test è ripetibile.
  let seed = 12345;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());

  const Vmax = 9.2;
  const tau = 1.33;
  const td = -0.011;
  const t: number[] = [];
  const v: number[] = [];
  for (let ti = 0; ti <= 6; ti += 0.02) {
    t.push(+ti.toFixed(2));
    v.push(Vmax * (1 - Math.exp(-(ti - td) / tau)) + 0.03 * gauss());
  }
  const p = fvpFromVelocity({ t_s: t, v_measured_ms: v, mass_kg: 75, height_m: 1.8 });

  it('recupera i parametri', () => {
    rel(p.vmax_ms, Vmax, 2e-3);
    rel(p.tau_s, tau, 1e-2);
    expect(Math.abs(p.td_s - td)).toBeLessThan(0.01);
  });
  it('grandezze derivate coerenti', () => {
    rel(p.F0_rel_Nkg, p.F0_N / 75, 1e-12);
    rel(p.Pmax_Wkg, (p.F0_rel_Nkg * p.V0_ms) / 4, 1e-9);
    expect(p.SFV).toBeLessThan(0);
    expect(p.DRF).toBeLessThan(0);
    expect(p.RFmax).toBeGreaterThan(0);
    expect(p.RFmax).toBeLessThan(1);
    expect(p.x_int_m[0]).toBe(0);
  });
});

describe('3. parallasse della videocamera', () => {
  it('valori di esempio', () => {
    const m = parallaxMarkers(6, 0.57, 15, [0, 15, 30]);
    expect(m[0]).toBeCloseTo(1.425, 10);
    expect(m[1]).toBeCloseTo(15, 10);
    expect(m[2]).toBeCloseTo(28.575, 10);
  });
});

describe('aria', () => {
  it('k a pressione standard è minore che a 900 mmHg', () => {
    expect(airDragK({ mass_kg: 85, height_m: 1.78 })).toBeLessThan(airDragK({ mass_kg: 85, height_m: 1.78, pressure_mmHg: 900 }));
  });
});
