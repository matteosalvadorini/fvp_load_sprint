// Levenberg-Marquardt minimale per pochi parametri (2-3), con jacobiano analitico.
// Minimizza Σ r_i(p)² dove r_i = modello_i(p) − osservato_i.

export interface LMProblem {
  /** Residui per i parametri p. */
  residuals(p: number[]): number[];
  /** Jacobiano: J[i][j] = ∂r_i/∂p_j. */
  jacobian(p: number[]): number[][];
  /** Facoltativo: true se i parametri sono ammissibili (es. τ > 0). */
  feasible?(p: number[]): boolean;
}

export interface LMResult {
  params: number[];
  sse: number;
  iterations: number;
  converged: boolean;
}

const sumSq = (r: number[]) => r.reduce((a, b) => a + b * b, 0);

/** Risolve A x = b (A piccola, simmetrica definita positiva) con eliminazione di Gauss e pivot. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-300) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / M[r][r];
  }
  return x;
}

export function levenbergMarquardt(problem: LMProblem, p0: number[], maxIter = 500): LMResult {
  let p = [...p0];
  let r = problem.residuals(p);
  let sse = sumSq(r);
  let lambda = 1e-3;
  const np = p.length;
  let converged = false;
  let it = 0;
  for (; it < maxIter; it++) {
    const J = problem.jacobian(p);
    const JtJ = Array.from({ length: np }, () => new Array<number>(np).fill(0));
    const Jtr = new Array<number>(np).fill(0);
    for (let i = 0; i < r.length; i++) {
      for (let a = 0; a < np; a++) {
        Jtr[a] += J[i][a] * r[i];
        for (let b = 0; b < np; b++) JtJ[a][b] += J[i][a] * J[i][b];
      }
    }
    let improved = false;
    for (let tries = 0; tries < 30; tries++) {
      const A = JtJ.map((row, a) => row.map((v, b) => (a === b ? v + lambda * Math.max(v, 1e-12) : v)));
      const step = solve(A, Jtr.map((v) => -v));
      if (!step) {
        lambda *= 10;
        continue;
      }
      const pNew = p.map((v, k) => v + step[k]);
      if (problem.feasible && !problem.feasible(pNew)) {
        lambda *= 10;
        continue;
      }
      const rNew = problem.residuals(pNew);
      const sseNew = sumSq(rNew);
      if (Number.isFinite(sseNew) && sseNew <= sse) {
        const relStep = Math.max(...step.map((s, k) => Math.abs(s) / Math.max(1e-12, Math.abs(p[k]))));
        const relSse = (sse - sseNew) / Math.max(sse, 1e-300);
        p = pNew;
        r = rNew;
        sse = sseNew;
        lambda = Math.max(lambda / 10, 1e-12);
        improved = true;
        if (relStep < 1e-12 || relSse < 1e-15) converged = true;
        break;
      }
      lambda *= 10;
    }
    if (!improved) {
      // Nessun passo migliora: siamo al minimo (entro la precisione numerica).
      converged = true;
      break;
    }
    if (converged) break;
  }
  return { params: p, sse, iterations: it, converged };
}
