import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  PUZZLE_TYPES,
  type AgentRunState,
  type PuzzleType,
  type Session,
  type Solve,
  type TimerState,
} from '../shared/types.js';
import type { VibikClient } from './api.js';

const HOLD_READY_MS = 300;
const TICK_INTERVAL_MS = 16;

export type HoldPhase = 'idle' | 'holding' | 'ready';

export interface VibikAppProps {
  client: VibikClient;
}

/**
 * Formats an elapsed Solve duration in milliseconds to centisecond string (e.g., `12.34` or `1:05.32`).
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

function isInteractiveInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/**
 * Root Vibik aux_pane panel application.
 */
export function VibikApp({ client }: VibikAppProps) {
  const [activeSession, setActiveSession] = useState<Session | null>(null);
  const [currentScramble, setCurrentScramble] = useState<string>('');
  const [solves, setSolves] = useState<Solve[]>([]);
  const [agentRunState, setAgentRunState] = useState<AgentRunState>('Idle');
  const [timerState, setTimerState] = useState<TimerState>('Idle');
  const [holdPhase, setHoldPhase] = useState<HoldPhase>('idle');
  const [elapsedMs, setElapsedMs] = useState<number>(0);
  const [copied, setCopied] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const timerStateRef = useRef<TimerState>(timerState);
  const holdPhaseRef = useRef<HoldPhase>(holdPhase);
  const scrambleRef = useRef<string>(currentScramble);
  const startedAtRef = useRef<number>(0);
  const holdTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tickIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const justStoppedRef = useRef<boolean>(false);

  timerStateRef.current = timerState;
  holdPhaseRef.current = holdPhase;
  scrambleRef.current = currentScramble;

  const clearHoldTimeout = useCallback(() => {
    if (holdTimeoutRef.current !== null) {
      clearTimeout(holdTimeoutRef.current);
      holdTimeoutRef.current = null;
    }
  }, []);

  const clearTickInterval = useCallback(() => {
    if (tickIntervalRef.current !== null) {
      clearInterval(tickIntervalRef.current);
      tickIntervalRef.current = null;
    }
  }, []);

  const clearCopyFeedback = useCallback(() => {
    if (copyTimeoutRef.current !== null) {
      clearTimeout(copyTimeoutRef.current);
      copyTimeoutRef.current = null;
    }
    setCopied(false);
  }, []);

  const startTimer = useCallback(() => {
    clearHoldTimeout();
    clearTickInterval();
    const now = Date.now();
    startedAtRef.current = now;
    holdPhaseRef.current = 'idle';
    timerStateRef.current = 'Running';
    setHoldPhase('idle');
    setTimerState('Running');
    setElapsedMs(0);

    tickIntervalRef.current = setInterval(() => {
      setElapsedMs(Date.now() - startedAtRef.current);
    }, TICK_INTERVAL_MS);
  }, [clearHoldTimeout, clearTickInterval]);

  const stopTimer = useCallback(() => {
    clearTickInterval();
    const durationMs = Math.max(0, Date.now() - startedAtRef.current);
    timerStateRef.current = 'Post-Solve';
    setTimerState('Post-Solve');
    setElapsedMs(durationMs);

    const scramble = scrambleRef.current;
    if (!scramble) return;

    void client
      .recordSolve({ scramble, durationMs })
      .then((res) => {
        clearCopyFeedback();
        setCurrentScramble(res.nextScramble);
        setSolves(res.solves);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Failed to record Solve');
      });
  }, [clearCopyFeedback, clearTickInterval, client]);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    client
      .getState()
      .then((state) => {
        if (cancelled) return;
        setActiveSession(state.activeSession);
        setCurrentScramble(state.currentScramble);
        setSolves(state.solves);
        setAgentRunState(state.agentRunState);
        unsubscribe = client.subscribeAgentState(state.eventsUrl, (event) => {
          if (!cancelled) {
            setAgentRunState(event.agentRunState);
          }
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load Vibik state');
      });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [client]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isInteractiveInput(event.target)) return;
      if (event.repeat) return;

      if (timerStateRef.current === 'Running') {
        event.preventDefault();
        justStoppedRef.current = true;
        stopTimer();
        return;
      }

      if (event.code === 'Space' && !justStoppedRef.current) {
        if (holdPhaseRef.current !== 'idle') return;
        event.preventDefault();
        holdPhaseRef.current = 'holding';
        setHoldPhase('holding');
        clearHoldTimeout();
        holdTimeoutRef.current = setTimeout(() => {
          holdTimeoutRef.current = null;
          holdPhaseRef.current = 'ready';
          setHoldPhase('ready');
        }, HOLD_READY_MS);
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space' && !isInteractiveInput(event.target)) {
        event.preventDefault();
      }
      if (justStoppedRef.current) {
        justStoppedRef.current = false;
        return;
      }

      if (event.code !== 'Space') return;
      if (timerStateRef.current === 'Running') return;

      clearHoldTimeout();
      const wasReady = holdPhaseRef.current === 'ready';
      holdPhaseRef.current = 'idle';
      setHoldPhase('idle');

      if (wasReady) {
        startTimer();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      clearHoldTimeout();
      clearTickInterval();
      clearCopyFeedback();
    };
  }, [clearCopyFeedback, clearHoldTimeout, clearTickInterval, startTimer, stopTimer]);

  const handleFallbackToggle = useCallback(() => {
    if (timerStateRef.current === 'Running') {
      stopTimer();
    } else {
      startTimer();
    }
  }, [startTimer, stopTimer]);

  const handlePuzzleTypeChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      if (timerStateRef.current === 'Running') return;
      const nextPuzzleType = event.target.value as PuzzleType;
      setError(null);
      void client
        .switchPuzzleType(nextPuzzleType)
        .then((state) => {
          clearCopyFeedback();
          setActiveSession(state.activeSession);
          setCurrentScramble(state.currentScramble);
          setSolves(state.solves);
        })
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'Failed to switch Puzzle Type');
        });
    },
    [clearCopyFeedback, client],
  );

  const activePuzzleType: PuzzleType = activeSession?.puzzleType ?? '3x3';

  const handleNextScramble = useCallback(() => {
    if (timerStateRef.current === 'Running') return;
    setError(null);
    void client
      .requestScramble(activePuzzleType)
      .then((res) => {
        clearCopyFeedback();
        setCurrentScramble(res.scramble);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Failed to fetch next Scramble');
      });
  }, [activePuzzleType, clearCopyFeedback, client]);

  const handleCopyScramble = useCallback(() => {
    const scramble = scrambleRef.current;
    if (!scramble) return;
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      setError('Clipboard unavailable');
      return;
    }

    setError(null);
    void navigator.clipboard
      .writeText(scramble)
      .then(() => {
        clearCopyFeedback();
        setCopied(true);
        copyTimeoutRef.current = setTimeout(() => {
          copyTimeoutRef.current = null;
          setCopied(false);
        }, 1500);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Failed to copy Scramble');
      });
  }, [clearCopyFeedback]);

  const statusHint =
    timerState === 'Running'
      ? 'Press any key or click to stop'
      : holdPhase === 'ready'
        ? 'Ready — release Spacebar to start'
        : holdPhase === 'holding'
          ? 'Keep holding Spacebar...'
          : 'Hold Spacebar to start';

  return (
    <div className="vibik-panel" data-testid="vibik-panel">
      <header className="vibik-header">
        <div className="vibik-header-left">
          <select
            className="puzzle-type-select"
            aria-label="Puzzle Type"
            data-testid="puzzle-type-select"
            value={activePuzzleType}
            disabled={timerState === 'Running'}
            onChange={handlePuzzleTypeChange}
          >
            {PUZZLE_TYPES.map((puzzleType) => (
              <option key={puzzleType} value={puzzleType}>
                {puzzleType}
              </option>
            ))}
          </select>
          <span className="session-badge" data-testid="session-badge">
            {activeSession ? activeSession.name : '3x3 Default'}
          </span>
        </div>
        <div className="header-badges">
          <span
            className={`agent-state-badge agent-${agentRunState.toLowerCase()}`}
            data-testid="agent-run-state"
            data-agent-run-state={agentRunState}
            title="Agent Run State"
          >
            {agentRunState}
          </span>
          <span className="timer-state-badge" data-testid="timer-state">
            {timerState}
          </span>
        </div>
      </header>

      <section className="scramble-section" aria-label="Scramble">
        <p className="scramble-text" data-testid="scramble-text">
          {currentScramble || 'Loading scramble...'}
        </p>
        <div className="scramble-actions">
          <button
            type="button"
            className="scramble-action-btn"
            data-testid="next-scramble-btn"
            disabled={timerState === 'Running'}
            onClick={handleNextScramble}
          >
            Next Scramble
          </button>
          <button
            type="button"
            className={`scramble-action-btn${copied ? ' copied' : ''}`}
            data-testid="copy-scramble-btn"
            disabled={!currentScramble}
            onClick={handleCopyScramble}
          >
            {copied ? 'Copied!' : 'Copy'}
          </button>
        </div>
      </section>

      <section
        className={`timer-section hold-${holdPhase}`}
        aria-label="Timer"
        data-testid="timer-surface"
        data-hold-phase={holdPhase}
      >
        <div className="timer-display" data-testid="timer-display">
          {formatDurationMs(elapsedMs)}
        </div>
        <p className="timer-hint" data-testid="timer-hint">
          {statusHint}
        </p>
        <button
          type="button"
          className="timer-toggle-btn"
          data-testid="timer-toggle-btn"
          onClick={handleFallbackToggle}
        >
          {timerState === 'Running' ? 'Stop Timer' : 'Start Timer'}
        </button>
        {error ? (
          <p className="error-banner" role="alert">
            {error}
          </p>
        ) : null}
      </section>

      <footer className="vibik-footer">
        <span data-testid="solve-count">Solves: {solves.length}</span>
      </footer>
    </div>
  );
}
