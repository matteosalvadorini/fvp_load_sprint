// Passaggio dei tempi ai cancelli dal cronometro (fasi 4-5) alla pagina del profilo FVP.
// Tutto resta sul telefono (localStorage).

export interface StoredRun {
  /** Distanze dei cancelli [m], 0 compreso o no */
  distances_m: number[];
  /** Tempi cumulativi dalla partenza [s] */
  times_s: number[];
  athlete?: string;
  date?: string; // ISO
  note?: string;
}

const KEY = 'sprint_timer.lastRun';

export function saveLastRun(run: StoredRun): void {
  localStorage.setItem(KEY, JSON.stringify(run));
}

export function loadLastRun(): StoredRun | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const r = JSON.parse(raw) as StoredRun;
    return Array.isArray(r.distances_m) && Array.isArray(r.times_s) ? r : null;
  } catch {
    return null;
  }
}
