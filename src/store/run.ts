import type { Problem } from '../game/generator';
import type { CategoryId } from '../game/levels';

/** A run in progress, kept so a reload / killed tab / relaunched PWA can pick it up again. */
export interface SavedRun {
  profile: string;
  cat: CategoryId;
  lvl: number;
  problems: Problem[];
  idx: number;
  mistakes: number;
  /** ms already on the clock (solving time) and penalty ms, frozen at save time */
  elapsed: number;
  penalty: number;
  savedAt: number;
}

// localStorage, not IndexedDB: it is synchronous, so it can be written from `pagehide`,
// and it still works when IndexedDB is flaky (the very case this exists for).
const KEY = 'swiftmath:run';
const MAX_AGE = 12 * 3600_000;

export function saveRun(run: SavedRun) {
  try {
    localStorage.setItem(KEY, JSON.stringify(run));
  } catch {
    /* storage full or blocked: resuming is a nicety, never fatal */
  }
}

export function loadRun(profile?: string): SavedRun | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const r = JSON.parse(raw) as SavedRun;
    const ok =
      Array.isArray(r.problems) &&
      r.problems.length > 0 &&
      Number.isInteger(r.idx) &&
      r.idx >= 0 &&
      r.idx < r.problems.length &&
      Date.now() - r.savedAt < MAX_AGE &&
      (!profile || r.profile === profile);
    if (!ok) return null;
    return r;
  } catch {
    return null;
  }
}

export function clearRun() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
