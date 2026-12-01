import type { SessionStats, Solve, StatValue } from './types.js';

export const PLUS_TWO_PENALTY_MS = 2000;

/**
 * Returns the effective Solve duration in milliseconds, or null for DNF.
 */
export function getEffectiveDurationMs(solve: Pick<Solve, 'durationMs' | 'penalty'>): number | null {
  if (solve.penalty === 'DNF') {
    return null;
  }
  if (solve.penalty === '+2') {
    return solve.durationMs + PLUS_TWO_PENALTY_MS;
  }
  return solve.durationMs;
}

/**
 * Formats a duration in milliseconds to a centisecond speedcubing string (e.g., `12.34` or `1:05.32`).
 */
export function formatDurationMs(durationMs: number): string {
  const clamped = Math.max(0, Math.round(durationMs));
  const totalCentiseconds = Math.floor(clamped / 10);
  const cs = totalCentiseconds % 100;
  const totalSeconds = Math.floor(totalCentiseconds / 100);
  const secs = totalSeconds % 60;
  const mins = Math.floor(totalSeconds / 60);

  const csStr = String(cs).padStart(2, '0');
  if (mins > 0) {
    return `${mins}:${String(secs).padStart(2, '0')}.${csStr}`;
  }
  return `${secs}.${csStr}`;
}

/**
 * Formats a Solve including any applied `+2` or `DNF` Penalty.
 */
export function formatSolveTime(solve: Pick<Solve, 'durationMs' | 'penalty'>): string {
  const effectiveMs = getEffectiveDurationMs(solve);
  if (effectiveMs === null) {
    return 'DNF';
  }
  const formatted = formatDurationMs(effectiveMs);
  return solve.penalty === '+2' ? `${formatted}+` : formatted;
}

/**
 * Formats a WCA StatValue for display (`-`, `DNF`, or centisecond duration).
 */
export function formatStatValue(stat: StatValue): string {
  if (stat.kind === 'empty') return '-';
  if (stat.kind === 'dnf') return 'DNF';
  return formatDurationMs(stat.ms);
}

/**
 * Computes WCA trimmed average of the trailing `windowSize` Solves, dropping 1 best and 1 worst.
 */
function computeTrimmedAverage(solves: readonly Solve[], windowSize: number): StatValue {
  if (solves.length < windowSize) {
    return { kind: 'empty' };
  }

  const windowSolves = solves.slice(-windowSize);
  let dnfCount = 0;
  const validTimes: number[] = [];

  for (const solve of windowSolves) {
    const effective = getEffectiveDurationMs(solve);
    if (effective === null) {
      dnfCount += 1;
    } else {
      validTimes.push(effective);
    }
  }

  if (dnfCount >= 2) {
    return { kind: 'dnf' };
  }

  validTimes.sort((a, b) => a - b);

  // Drop 1 best (index 0). Drop 1 worst (either the single DNF or the slowest valid time).
  const counting = dnfCount === 1 ? validTimes.slice(1) : validTimes.slice(1, -1);
  const sum = counting.reduce((acc, ms) => acc + ms, 0);
  return { kind: 'time', ms: Math.round(sum / counting.length) };
}

/**
 * Computes WCA Best, Ao5, and Ao12 statistics for a Session's ordered Solves.
 */
export function computeSessionStats(solves: readonly Solve[]): SessionStats {
  let best: StatValue;
  if (solves.length === 0) {
    best = { kind: 'empty' };
  } else {
    let minMs = Infinity;
    for (const solve of solves) {
      const effective = getEffectiveDurationMs(solve);
      if (effective !== null && effective < minMs) {
        minMs = effective;
      }
    }
    best = Number.isFinite(minMs) ? { kind: 'time', ms: minMs } : { kind: 'dnf' };
  }

  return {
    count: solves.length,
    best,
    ao5: computeTrimmedAverage(solves, 5),
    ao12: computeTrimmedAverage(solves, 12),
  };
}
