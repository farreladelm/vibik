import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  computeSessionStats,
  formatDurationMs,
  formatSolveTime,
  formatStatValue,
} from '../shared/stats.js';
import {
  DEFAULT_VIBIK_SETTINGS,
  PUZZLE_TYPES,
  type AgentRunState,
  type PanelMode,
  type Penalty,
  type PuzzleType,
  type Session,
  type Solve,
  type TimerState,
  type VibikSettings,
} from '../shared/types.js';
import type { VibikClient } from './api.js';
import { usePanelMode } from './usePanelMode.js';

export { formatDurationMs };

const HOLD_READY_MS = 300;
const TICK_INTERVAL_MS = 16;

export type HoldPhase = 'idle' | 'holding' | 'ready';
type SessionFormMode = 'closed' | 'create' | 'rename';

export interface VibikAppProps {
  client: VibikClient;
  settings?: Partial<VibikSettings>;
}

function isInteractiveInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/**
 * Root Vibik aux_pane panel application.
 */
export function VibikApp({ client, settings: settingsOverride }: VibikAppProps) {
  const [activeSession, setActiveSession] = useState<Session | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [currentScramble, setCurrentScramble] = useState<string>('');
  const [solves, setSolves] = useState<Solve[]>([]);
  const [agentRunState, setAgentRunState] = useState<AgentRunState>('Idle');
  const [serverSettings, setServerSettings] = useState<Partial<VibikSettings>>({});
  const [timerState, setTimerState] = useState<TimerState>('Idle');
  const [holdPhase, setHoldPhase] = useState<HoldPhase>('idle');
  const [elapsedMs, setElapsedMs] = useState<number>(0);
  const [awaitingSave, setAwaitingSave] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const settings = useMemo<VibikSettings>(
    () => ({
      ...DEFAULT_VIBIK_SETTINGS,
      ...serverSettings,
      ...settingsOverride,
    }),
    [serverSettings, settingsOverride],
  );

  const [sessionFormMode, setSessionFormMode] = useState<SessionFormMode>('closed');
  const [sessionNameDraft, setSessionNameDraft] = useState<string>('');
  const [sessionPuzzleDraft, setSessionPuzzleDraft] = useState<PuzzleType>('3x3');
  const [historyExpanded, setHistoryExpanded] = useState<boolean>(false);

  const timerStateRef = useRef<TimerState>(timerState);
  const holdPhaseRef = useRef<HoldPhase>(holdPhase);
  const panelModeRef = useRef<PanelMode>('Standby');
  const scrambleRef = useRef<string>(currentScramble);
  const startedAtRef = useRef<number>(0);
  const holdTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tickIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stoppedKeyCodeRef = useRef<string | null>(null);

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

  const handleEnterStandby = useCallback(() => {
    clearHoldTimeout();
    clearTickInterval();
    stoppedKeyCodeRef.current = null;
    holdPhaseRef.current = 'idle';
    timerStateRef.current = 'Idle';
    setHoldPhase('idle');
    setTimerState('Idle');
    setElapsedMs(0);
    setSessionFormMode('closed');
  }, [clearHoldTimeout, clearTickInterval]);

  const handlePostSolveSettled = useCallback(() => {
    if (timerStateRef.current === 'Post-Solve') {
      timerStateRef.current = 'Idle';
      setTimerState('Idle');
    }
  }, []);

  const {
    panelMode,
    snoozed,
    openTimerManually,
    toggleSnooze,
    beginInteraction,
    endInteraction,
    panelHoverProps,
  } = usePanelMode({
    agentRunState,
    timerState,
    settings,
    onEnterStandby: handleEnterStandby,
    onPostSolveSettled: handlePostSolveSettled,
  });

  panelModeRef.current = panelMode;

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

    setAwaitingSave(true);
    void client
      .recordSolve({ scramble, durationMs })
      .then((res) => {
        setAwaitingSave(false);
        clearCopyFeedback();
        setCurrentScramble(res.nextScramble);
        setSolves(res.solves);
      })
      .catch((err: unknown) => {
        setAwaitingSave(false);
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
        setSessions(state.sessions);
        setCurrentScramble(state.currentScramble);
        setSolves(state.solves);
        setAgentRunState(state.agentRunState);
        if (state.settings) {
          setServerSettings(state.settings);
        }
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
      if (panelModeRef.current !== 'Active Timer') return;
      if (isInteractiveInput(event.target)) return;
      if (event.repeat) return;

      if (timerStateRef.current === 'Running') {
        event.preventDefault();
        stoppedKeyCodeRef.current = event.code;
        stopTimer();
        return;
      }

      if (event.code === 'Space' && stoppedKeyCodeRef.current !== 'Space') {
        stoppedKeyCodeRef.current = null;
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
      if (panelModeRef.current !== 'Active Timer') return;
      if (isInteractiveInput(event.target) && timerStateRef.current !== 'Running') {
        return;
      }
      if (event.code === 'Space' && !isInteractiveInput(event.target)) {
        event.preventDefault();
      }
      if (stoppedKeyCodeRef.current === event.code) {
        stoppedKeyCodeRef.current = null;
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

  const applySessionState = useCallback(
    (state: {
      activeSession: Session;
      sessions: Session[];
      solves: Solve[];
      currentScramble: string;
    }) => {
      clearCopyFeedback();
      setActiveSession(state.activeSession);
      setSessions(state.sessions);
      setSolves(state.solves);
      setCurrentScramble(state.currentScramble);
      setError(null);
    },
    [clearCopyFeedback],
  );

  const handlePuzzleTypeChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      if (timerStateRef.current === 'Running') return;
      const nextPuzzleType = event.target.value as PuzzleType;
      setError(null);
      void client
        .switchPuzzleType(nextPuzzleType)
        .then((state) => {
          applySessionState(state);
          setTimerState('Idle');
          setElapsedMs(0);
          setSessionFormMode('closed');
        })
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'Failed to switch Puzzle Type');
        });
    },
    [applySessionState, client],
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

  const handleSelectSession = useCallback(
    async (sessionId: string) => {
      if (!sessionId || sessionId === activeSession?.id) return;
      try {
        const next = await client.activateSession(sessionId);
        applySessionState(next);
        setTimerState('Idle');
        setElapsedMs(0);
        setSessionFormMode('closed');
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to switch Session');
      }
    },
    [activeSession?.id, applySessionState, client],
  );

  const handleOpenCreateSession = useCallback(() => {
    setSessionNameDraft('');
    setSessionPuzzleDraft(activeSession?.puzzleType ?? '3x3');
    setSessionFormMode('create');
    setError(null);
  }, [activeSession?.puzzleType]);

  const handleOpenRenameSession = useCallback(() => {
    if (!activeSession) return;
    setSessionNameDraft(activeSession.name);
    setSessionFormMode('rename');
    setError(null);
  }, [activeSession]);

  const handleSubmitSessionForm = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      const trimmed = sessionNameDraft.trim();
      if (!trimmed) {
        setError('Session name is required');
        return;
      }

      try {
        if (sessionFormMode === 'create') {
          const next = await client.createSession({
            name: trimmed,
            puzzleType: sessionPuzzleDraft,
            activate: true,
          });
          applySessionState(next);
          setTimerState('Idle');
          setElapsedMs(0);
        } else if (sessionFormMode === 'rename' && activeSession) {
          const next = await client.renameSession(activeSession.id, { name: trimmed });
          applySessionState(next);
        }
        setSessionFormMode('closed');
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to save Session');
      }
    },
    [activeSession, applySessionState, client, sessionFormMode, sessionNameDraft, sessionPuzzleDraft],
  );

  const handleDeleteActiveSession = useCallback(async () => {
    if (!activeSession) return;
    try {
      const next = await client.deleteSession(activeSession.id);
      applySessionState(next);
      setTimerState('Idle');
      setElapsedMs(0);
      setSessionFormMode('closed');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to delete Session');
    }
  }, [activeSession, applySessionState, client]);

  const sessionsByPuzzle = useMemo(() => {
    return PUZZLE_TYPES.map((puzzleType) => ({
      puzzleType,
      items: sessions.filter((s) => s.puzzleType === puzzleType),
    })).filter((group) => group.items.length > 0);
  }, [sessions]);

  const canDeleteActiveSession = useMemo(() => {
    if (!activeSession) return false;
    return sessions.filter((s) => s.puzzleType === activeSession.puzzleType).length > 1;
  }, [activeSession, sessions]);

  const latestSolve = solves.length > 0 ? solves[solves.length - 1] : null;

  const handleToggleLatestPenalty = useCallback(
    async (targetPenalty: Exclude<Penalty, 'none'>) => {
      if (!latestSolve || timerState === 'Running') return;
      const nextPenalty: Penalty =
        latestSolve.penalty === targetPenalty ? 'none' : targetPenalty;
      beginInteraction('solve-action');
      try {
        const res = await client.updateSolvePenalty(latestSolve.id, nextPenalty);
        setSolves(res.solves);
        setError(null);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to update Penalty');
      } finally {
        endInteraction('solve-action');
      }
    },
    [beginInteraction, client, endInteraction, latestSolve, timerState],
  );

  const handleDeleteSolve = useCallback(
    async (solveId: string) => {
      if (timerState === 'Running') return;
      const isLatest = latestSolve?.id === solveId;
      beginInteraction('solve-action');
      try {
        const res = await client.deleteSolve(solveId);
        setSolves(res.solves);
        if (isLatest && timerState === 'Post-Solve') {
          setTimerState('Idle');
          setElapsedMs(0);
        }
        setError(null);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to delete Solve');
      } finally {
        endInteraction('solve-action');
      }
    },
    [beginInteraction, client, endInteraction, latestSolve?.id, timerState],
  );

  useEffect(() => {
    if (sessionFormMode !== 'closed') {
      beginInteraction('session-form');
    } else {
      endInteraction('session-form');
    }
  }, [beginInteraction, endInteraction, sessionFormMode]);

  const stats = useMemo(() => computeSessionStats(solves), [solves]);

  const displayedSolves = useMemo(() => {
    return [...solves]
      .map((solve, idx) => ({ solve, number: idx + 1 }))
      .reverse();
  }, [solves]);

  const displayedTimerText =
    timerState === 'Post-Solve' && !awaitingSave && latestSolve
      ? formatSolveTime(latestSolve)
      : formatDurationMs(elapsedMs);

  const statusHint =
    timerState === 'Running'
      ? 'Press any key or click to stop'
      : holdPhase === 'ready'
        ? 'Ready — release Spacebar to start'
        : holdPhase === 'holding'
          ? 'Keep holding Spacebar...'
          : 'Hold Spacebar to start';

  const standbyMessage =
    agentRunState === 'Idle'
      ? 'Agent done'
      : snoozed
        ? 'Timer snoozed'
        : settings.showMode === 'manual'
          ? 'Manual mode'
          : 'Agent working...';

  return (
    <div
      className={`vibik-panel${panelMode === 'Standby' ? ' panel-standby' : ' panel-active'}`}
      data-testid="vibik-panel"
      data-panel-mode={panelMode}
      {...panelHoverProps}
    >
      <header className="vibik-header">
        {panelMode === 'Standby' ? (
          <div className="header-top-row">
            <span className="standby-brand">Vibik</span>
            <div className="header-badges">
              <span
                className={`agent-state-badge agent-${agentRunState.toLowerCase()}`}
                data-testid="agent-run-state"
                data-agent-run-state={agentRunState}
                title="Agent Run State"
              >
                {agentRunState}
              </span>
              <button
                type="button"
                className={`snooze-toggle-btn${snoozed ? ' is-snoozed' : ''}`}
                data-testid="snooze-toggle-btn"
                aria-pressed={snoozed}
                aria-label="Snooze auto-show"
                onClick={toggleSnooze}
              >
                {snoozed ? 'Snoozed' : 'Snooze'}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="header-top-row">
              <div className="session-controls">
                <select
                  className="puzzle-type-select"
                  aria-label="Puzzle Type"
                  data-testid="puzzle-type-select"
                  value={activePuzzleType}
                  disabled={timerState === 'Running'}
                  onFocus={() => beginInteraction('puzzle-select')}
                  onBlur={() => endInteraction('puzzle-select')}
                  onChange={handlePuzzleTypeChange}
                >
                  {PUZZLE_TYPES.map((puzzleType) => (
                    <option key={puzzleType} value={puzzleType}>
                      {puzzleType}
                    </option>
                  ))}
                </select>
                <select
                  className="session-select"
                  aria-label="Active Session"
                  value={activeSession?.id ?? ''}
                  disabled={timerState === 'Running'}
                  onFocus={() => beginInteraction('session-select')}
                  onBlur={() => endInteraction('session-select')}
                  onChange={(e) => {
                    void handleSelectSession(e.target.value);
                  }}
                >
                  {sessionsByPuzzle.map((group) => (
                    <optgroup key={group.puzzleType} label={group.puzzleType}>
                      {group.items.map((session) => (
                        <option key={session.id} value={session.id}>
                          {session.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <span className="session-badge" data-testid="session-badge">
                  {activeSession ? activeSession.name : '3x3 Default'}
                </span>
              </div>
              <div className="header-actions">
                <button
                  type="button"
                  className="header-action-btn"
                  aria-label="New Session"
                  disabled={timerState === 'Running'}
                  onClick={handleOpenCreateSession}
                >
                  + New
                </button>
                <button
                  type="button"
                  className="header-action-btn"
                  aria-label="Rename Session"
                  disabled={!activeSession || timerState === 'Running'}
                  onClick={handleOpenRenameSession}
                >
                  Rename
                </button>
                <button
                  type="button"
                  className="header-action-btn danger"
                  aria-label="Delete Session"
                  disabled={!canDeleteActiveSession || timerState === 'Running'}
                  onClick={() => {
                    void handleDeleteActiveSession();
                  }}
                >
                  Delete
                </button>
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
                  <button
                    type="button"
                    className={`snooze-toggle-btn${snoozed ? ' is-snoozed' : ''}`}
                    data-testid="snooze-toggle-btn"
                    aria-pressed={snoozed}
                    aria-label="Snooze auto-show"
                    onFocus={() => beginInteraction('snooze-toggle')}
                    onBlur={() => endInteraction('snooze-toggle')}
                    onClick={toggleSnooze}
                  >
                    {snoozed ? 'Snoozed' : 'Snooze'}
                  </button>
                </div>
              </div>
            </div>

            {sessionFormMode !== 'closed' ? (
              <form className="session-form" onSubmit={(e) => void handleSubmitSessionForm(e)}>
                <input
                  type="text"
                  className="session-input"
                  aria-label={sessionFormMode === 'create' ? 'Session name' : 'Rename Session'}
                  placeholder="Session name"
                  value={sessionNameDraft}
                  onChange={(e) => setSessionNameDraft(e.target.value)}
                />
                {sessionFormMode === 'create' ? (
                  <select
                    className="session-puzzle-select"
                    aria-label="New Session Puzzle Type"
                    value={sessionPuzzleDraft}
                    onChange={(e) => setSessionPuzzleDraft(e.target.value as PuzzleType)}
                  >
                    {PUZZLE_TYPES.map((puzzleType) => (
                      <option key={puzzleType} value={puzzleType}>
                        {puzzleType}
                      </option>
                    ))}
                  </select>
                ) : null}
                <button type="submit" className="session-form-submit">
                  {sessionFormMode === 'create' ? 'Create' : 'Save'}
                </button>
                <button
                  type="button"
                  className="session-form-cancel"
                  onClick={() => setSessionFormMode('closed')}
                >
                  Cancel
                </button>
              </form>
            ) : null}
          </>
        )}
      </header>

      {panelMode === 'Standby' ? (
        <section className="standby-section" aria-label="Standby" data-testid="standby-screen">
          <p className="standby-status" data-testid="standby-message">
            {standbyMessage}
          </p>
          <p className="standby-subtext">
            {agentRunState === 'Idle'
              ? 'Return to Antigravity chat or open the timer to practice.'
              : 'Timer stays in Standby while you focus on the chat.'}
          </p>
          <button
            type="button"
            className="open-timer-btn"
            data-testid="open-timer-btn"
            onClick={openTimerManually}
          >
            Open Timer
          </button>
          {error ? (
            <p className="error-banner" role="alert">
              {error}
            </p>
          ) : null}
        </section>
      ) : (
        <>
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
              {displayedTimerText}
            </div>
            <p className="timer-hint" data-testid="timer-hint">
              {statusHint}
            </p>
            {latestSolve && timerState !== 'Running' ? (
              <div className="latest-solve-actions" aria-label="Latest Solve Actions">
                <button
                  type="button"
                  className={`penalty-btn ${latestSolve.penalty === '+2' ? 'active' : ''}`}
                  data-testid="latest-plus2-btn"
                  aria-pressed={latestSolve.penalty === '+2'}
                  onFocus={() => beginInteraction('latest-plus2')}
                  onBlur={() => endInteraction('latest-plus2')}
                  onClick={() => {
                    void handleToggleLatestPenalty('+2');
                  }}
                >
                  +2
                </button>
                <button
                  type="button"
                  className={`penalty-btn ${latestSolve.penalty === 'DNF' ? 'active' : ''}`}
                  data-testid="latest-dnf-btn"
                  aria-pressed={latestSolve.penalty === 'DNF'}
                  onFocus={() => beginInteraction('latest-dnf')}
                  onBlur={() => endInteraction('latest-dnf')}
                  onClick={() => {
                    void handleToggleLatestPenalty('DNF');
                  }}
                >
                  DNF
                </button>
                <button
                  type="button"
                  className="penalty-btn danger"
                  data-testid="latest-delete-btn"
                  onFocus={() => beginInteraction('latest-delete')}
                  onBlur={() => endInteraction('latest-delete')}
                  onClick={() => {
                    void handleDeleteSolve(latestSolve.id);
                  }}
                >
                  Delete
                </button>
              </div>
            ) : null}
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
                aria-expanded={historyExpanded}
                onFocus={() => beginInteraction('history-toggle')}
                onBlur={() => endInteraction('history-toggle')}
                onClick={() => setHistoryExpanded((prev) => !prev)}
              >
                {historyExpanded ? 'Hide History' : `History (${solves.length})`}
              </button>
            </div>

            {historyExpanded ? (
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
                          disabled={timerState === 'Running'}
                          onClick={() => {
                            void handleDeleteSolve(solve.id);
                          }}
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
        </>
      )}
    </div>
  );
}
