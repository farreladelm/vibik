import { useMemo } from 'react';
import { formatSolveTime, formatStatValue } from '../shared/stats.js';
import type { SessionStats, Solve } from '../shared/types.js';

export interface SolveHistoryProps {
  stats: SessionStats;
  solves: Solve[];
  expanded: boolean;
  isTimingActive: boolean;
  onToggleExpanded: () => void;
  onDeleteSolve: (solveId: string) => void;
  onBeginInteraction: (token: string) => void;
  onEndInteraction: (token: string) => void;
}

/**
 * Footer summary strip (Best, Ao5, Ao12) and collapsible Solve history list for the active Session.
 */
export function SolveHistory({
  stats,
  solves,
  expanded,
  isTimingActive,
  onToggleExpanded,
  onDeleteSolve,
  onBeginInteraction,
  onEndInteraction,
}: SolveHistoryProps) {
  const displayedSolves = useMemo(() => {
    return [...solves]
      .map((solve, idx) => ({ solve, number: idx + 1 }))
      .reverse();
  }, [solves]);

  return (
    <footer className="vibik-footer">
      <div className="stats-strip" aria-label="Session Statistics">
        <div className="stat-item">
          <span className="stat-label">Best</span>
          <span className="stat-value" data-testid="stat-best">
            {formatStatValue(stats.best)}
          </span>
        </div>
        <div className="stat-item">
          <span className="stat-label">Ao5</span>
          <span className="stat-value" data-testid="stat-ao5">
            {formatStatValue(stats.ao5)}
          </span>
        </div>
        <div className="stat-item">
          <span className="stat-label">Ao12</span>
          <span className="stat-value" data-testid="stat-ao12">
            {formatStatValue(stats.ao12)}
          </span>
        </div>
      </div>

      <div className="footer-meta-row">
        <span data-testid="solve-count">Solves: {solves.length}</span>
        <button
          type="button"
          className="history-toggle-btn"
          data-testid="history-toggle-btn"
          aria-expanded={expanded}
          onFocus={() => onBeginInteraction('history-toggle')}
          onBlur={() => onEndInteraction('history-toggle')}
          onClick={onToggleExpanded}
        >
          {expanded ? 'Hide History' : `History (${solves.length})`}
        </button>
      </div>

      {expanded ? (
        <div className="solve-history-panel">
          {displayedSolves.length === 0 ? (
            <p className="history-empty">No Solves recorded in this Session yet.</p>
          ) : (
            <ul className="solve-history-list" data-testid="solve-history-list">
              {displayedSolves.map(({ solve, number }) => (
                <li key={solve.id} className="solve-history-item">
                  <span className="solve-history-index">#{number}</span>
                  <span className="solve-history-time">{formatSolveTime(solve)}</span>
                  <span className="solve-history-scramble" title={solve.scramble}>
                    {solve.scramble}
                  </span>
                  <button
                    type="button"
                    className="solve-history-delete-btn"
                    aria-label={`Delete solve #${number}`}
                    data-testid={`delete-solve-${solve.id}`}
                    disabled={isTimingActive}
                    onClick={() => onDeleteSolve(solve.id)}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </footer>
  );
}
