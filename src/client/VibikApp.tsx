import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { computeSessionStats, formatDurationMs, formatSolveTime } from '../shared/stats.js';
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
import { PanelHeader, type SessionFormMode } from './PanelHeader.js';
import { SettingsDrawer } from './SettingsDrawer.js';
import { SolveHistory } from './SolveHistory.js';
import { usePanelMode } from './usePanelMode.js';

export { formatDurationMs };

const HOLD_READY_MS = 300;
const TICK_INTERVAL_MS = 16;
const INSPECTION_TICK_MS = 50;
const WCA_INSPECTION_LIMIT_MS = 15_000;
const WCA_INSPECTION_DNF_MS = 17_000;

function getInspectionPenalty(inspectionElapsedMs: number): Penalty {
  if (inspectionElapsedMs >= WCA_INSPECTION_DNF_MS) return 'DNF';
  if (inspectionElapsedMs >= WCA_INSPECTION_LIMIT_MS) return '+2';
  return 'none';
}

function formatInspectionDisplay(inspectionElapsedMs: number): string {
  if (inspectionElapsedMs >= WCA_INSPECTION_DNF_MS) return 'DNF';
  if (inspectionElapsedMs >= WCA_INSPECTION_LIMIT_MS) return '+2';
  return String(Math.ceil((WCA_INSPECTION_LIMIT_MS - inspectionElapsedMs) / 1000));
}

export type HoldPhase = 'idle' | 'holding' | 'ready';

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
  const [inspectionElapsedMs, setInspectionElapsedMs] = useState<number>(0);
  const [pendingPenalty, setPendingPenalty] = useState<Penalty>('none');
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
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);

  const timerStateRef = useRef<TimerState>(timerState);
  const holdPhaseRef = useRef<HoldPhase>(holdPhase);
  const panelModeRef = useRef<PanelMode>('Standby');
  const scrambleRef = useRef<string>(currentScramble);
  const inspectionEnabledRef = useRef<boolean>(settings.inspectionEnabled);
  const startedAtRef = useRef<number>(0);
  const inspectionStartedAtRef = useRef<number>(0);
  const inspectionArmingRef = useRef<boolean>(false);
  const pendingPenaltyRef = useRef<Penalty>('none');
  const holdTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tickIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stoppedKeyCodeRef = useRef<string | null>(null);
  const settingsRequestSeqRef = useRef<number>(0);

  timerStateRef.current = timerState;
  holdPhaseRef.current = holdPhase;
  scrambleRef.current = currentScramble;
  inspectionEnabledRef.current = settings.inspectionEnabled;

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
    inspectionArmingRef.current = false;
    pendingPenaltyRef.current = 'none';
    holdPhaseRef.current = 'idle';
    timerStateRef.current = 'Idle';
    setPendingPenalty('none');
    setHoldPhase('idle');
    setTimerState('Idle');
    setElapsedMs(0);
    setInspectionElapsedMs(0);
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

  const startInspection = useCallback(() => {
    clearHoldTimeout();
    clearTickInterval();
    inspectionArmingRef.current = false;
    pendingPenaltyRef.current = 'none';
    setPendingPenalty('none');
    const now = Date.now();
    inspectionStartedAtRef.current = now;
    holdPhaseRef.current = 'idle';
    timerStateRef.current = 'Inspecting';
    setHoldPhase('idle');
    setTimerState('Inspecting');
    setInspectionElapsedMs(0);
    setSettingsOpen(false);
    setSessionFormMode('closed');
    endInteraction('session-form');

    tickIntervalRef.current = setInterval(() => {
      setInspectionElapsedMs(Date.now() - inspectionStartedAtRef.current);
    }, INSPECTION_TICK_MS);
  }, [clearHoldTimeout, clearTickInterval, endInteraction]);

  const cancelInspection = useCallback(() => {
    if (timerStateRef.current !== 'Inspecting') return;
    clearHoldTimeout();
    clearTickInterval();
    inspectionArmingRef.current = false;
    pendingPenaltyRef.current = 'none';
    setPendingPenalty('none');
    holdPhaseRef.current = 'idle';
    timerStateRef.current = 'Idle';
    setHoldPhase('idle');
    setTimerState('Idle');
    setInspectionElapsedMs(0);
  }, [clearHoldTimeout, clearTickInterval]);

  const startTimer = useCallback(() => {
    clearHoldTimeout();
    clearTickInterval();
    inspectionArmingRef.current = false;
    const inspectionPenalty: Penalty =
      timerStateRef.current === 'Inspecting'
        ? getInspectionPenalty(Date.now() - inspectionStartedAtRef.current)
        : 'none';
    pendingPenaltyRef.current = inspectionPenalty;
    setPendingPenalty(inspectionPenalty);
    const now = Date.now();
    startedAtRef.current = now;
    holdPhaseRef.current = 'idle';
    timerStateRef.current = 'Running';
    setHoldPhase('idle');
    setTimerState('Running');
    setElapsedMs(0);
    setSettingsOpen(false);
    setSessionFormMode('closed');
    endInteraction('session-form');

    tickIntervalRef.current = setInterval(() => {
      setElapsedMs(Date.now() - startedAtRef.current);
    }, TICK_INTERVAL_MS);
  }, [clearHoldTimeout, clearTickInterval, endInteraction]);

  const stopTimer = useCallback(() => {
    clearTickInterval();
    const durationMs = Math.max(0, Date.now() - startedAtRef.current);
    const penalty = pendingPenaltyRef.current;
    timerStateRef.current = 'Post-Solve';
    setTimerState('Post-Solve');
    setElapsedMs(durationMs);

    const scramble = scrambleRef.current;
    if (!scramble) return;

    setAwaitingSave(true);
    void client
      .recordSolve({
        scramble,
        durationMs,
        ...(penalty !== 'none' ? { penalty } : {}),
      })
      .then((res) => {
        setAwaitingSave(false);
        pendingPenaltyRef.current = 'none';
        setPendingPenalty('none');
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
    const startHoldToReady = () => {
      if (holdPhaseRef.current !== 'idle') return;
      holdPhaseRef.current = 'holding';
      setHoldPhase('holding');
      clearHoldTimeout();
      holdTimeoutRef.current = setTimeout(() => {
        holdTimeoutRef.current = null;
        holdPhaseRef.current = 'ready';
        setHoldPhase('ready');
      }, HOLD_READY_MS);
    };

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

      if (timerStateRef.current === 'Inspecting') {
        if (event.code === 'Escape') {
          event.preventDefault();
          cancelInspection();
          return;
        }
        if (event.code === 'Space' && stoppedKeyCodeRef.current !== 'Space') {
          stoppedKeyCodeRef.current = null;
          event.preventDefault();
          startHoldToReady();
        }
        return;
      }

      if (event.code === 'Space' && stoppedKeyCodeRef.current !== 'Space') {
        stoppedKeyCodeRef.current = null;
        event.preventDefault();
        if (inspectionEnabledRef.current) {
          inspectionArmingRef.current = true;
          return;
        }
        startHoldToReady();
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

      if (
        timerStateRef.current !== 'Inspecting' &&
        inspectionEnabledRef.current &&
        inspectionArmingRef.current
      ) {
        inspectionArmingRef.current = false;
        startInspection();
        return;
      }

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
  }, [
    cancelInspection,
    clearCopyFeedback,
    clearHoldTimeout,
    clearTickInterval,
    startInspection,
    startTimer,
    stopTimer,
  ]);

  const handleFallbackToggle = useCallback(() => {
    if (timerStateRef.current === 'Running') {
      stopTimer();
    } else if (timerStateRef.current === 'Inspecting') {
      startTimer();
    } else if (inspectionEnabledRef.current) {
      startInspection();
    } else {
      startTimer();
    }
  }, [startInspection, startTimer, stopTimer]);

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
      if (timerStateRef.current === 'Running' || timerStateRef.current === 'Inspecting') return;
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
    if (timerStateRef.current === 'Running' || timerStateRef.current === 'Inspecting') return;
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
        if (isLatest && timerStateRef.current === 'Post-Solve') {
          timerStateRef.current = 'Idle';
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

  useEffect(() => {
    if (settingsOpen) {
      beginInteraction('settings-drawer');
    } else {
      endInteraction('settings-drawer');
    }
  }, [beginInteraction, endInteraction, settingsOpen]);

  const handleUpdateSettings = useCallback(
    (partial: Partial<VibikSettings>) => {
      setError(null);
      const seq = ++settingsRequestSeqRef.current;
      setServerSettings((prev) => ({ ...prev, ...partial }));
      void client
        .updateSettings(partial)
        .then((res) => {
          if (seq === settingsRequestSeqRef.current && res?.settings) {
            setServerSettings(res.settings);
          }
        })
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'Failed to save settings');
        });
    },
    [client],
  );

  const stats = useMemo(() => computeSessionStats(solves), [solves]);

  const isTimingActive = timerState === 'Running' || timerState === 'Inspecting';

  const displayedTimerText =
    timerState === 'Inspecting'
      ? formatInspectionDisplay(inspectionElapsedMs)
      : timerState === 'Post-Solve'
        ? !awaitingSave && latestSolve
          ? formatSolveTime(latestSolve)
          : formatSolveTime({ durationMs: elapsedMs, penalty: pendingPenalty })
        : formatDurationMs(elapsedMs);

  const inspectionOverrunClass =
    timerState === 'Inspecting'
      ? inspectionElapsedMs >= WCA_INSPECTION_DNF_MS
        ? ' inspecting-dnf'
        : inspectionElapsedMs >= WCA_INSPECTION_LIMIT_MS
          ? ' inspecting-plus2'
          : ' inspecting'
      : '';

  const statusHint =
    timerState === 'Running'
      ? 'Press any key or click to stop'
      : timerState === 'Inspecting'
        ? holdPhase === 'ready'
          ? 'Ready — release Spacebar to start'
          : holdPhase === 'holding'
            ? 'Keep holding Spacebar...'
            : 'Inspecting — hold Spacebar to start'
        : holdPhase === 'ready'
          ? 'Ready — release Spacebar to start'
          : holdPhase === 'holding'
            ? 'Keep holding Spacebar...'
            : settings.inspectionEnabled
              ? 'Press Spacebar to start 15s inspection'
              : 'Hold Spacebar to start';

  const fallbackButtonLabel =
    timerState === 'Running'
      ? 'Stop Timer'
      : timerState === 'Inspecting'
        ? 'Start Timer'
        : settings.inspectionEnabled
          ? 'Start Inspection'
          : 'Start Timer';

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
        <PanelHeader
          panelMode={panelMode}
          agentRunState={agentRunState}
          timerState={timerState}
          snoozed={snoozed}
          settingsOpen={settingsOpen}
          isTimingActive={isTimingActive}
          activePuzzleType={activePuzzleType}
          activeSession={activeSession}
          sessionsByPuzzle={sessionsByPuzzle}
          canDeleteActiveSession={canDeleteActiveSession}
          sessionFormMode={sessionFormMode}
          sessionNameDraft={sessionNameDraft}
          sessionPuzzleDraft={sessionPuzzleDraft}
          onToggleSnooze={toggleSnooze}
          onToggleSettings={() => setSettingsOpen((prev) => !prev)}
          onBeginInteraction={beginInteraction}
          onEndInteraction={endInteraction}
          onPuzzleTypeChange={handlePuzzleTypeChange}
          onSelectSession={(sessionId) => {
            void handleSelectSession(sessionId);
          }}
          onOpenCreateSession={handleOpenCreateSession}
          onOpenRenameSession={handleOpenRenameSession}
          onDeleteActiveSession={() => {
            void handleDeleteActiveSession();
          }}
          onSessionNameDraftChange={setSessionNameDraft}
          onSessionPuzzleDraftChange={setSessionPuzzleDraft}
          onSubmitSessionForm={(e) => void handleSubmitSessionForm(e)}
          onCloseSessionForm={() => setSessionFormMode('closed')}
        />

        {settingsOpen ? (
          <SettingsDrawer
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            onClose={() => setSettingsOpen(false)}
          />
        ) : null}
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
                disabled={isTimingActive}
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
            className={`timer-section hold-${holdPhase}${inspectionOverrunClass}`}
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
            {latestSolve && !isTimingActive ? (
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
            <div className="timer-fallback-actions">
              <button
                type="button"
                className="timer-toggle-btn"
                data-testid="timer-toggle-btn"
                onClick={handleFallbackToggle}
              >
                {fallbackButtonLabel}
              </button>
              {timerState === 'Inspecting' ? (
                <button
                  type="button"
                  className="timer-cancel-btn"
                  data-testid="cancel-inspection-btn"
                  onClick={cancelInspection}
                >
                  Cancel
                </button>
              ) : null}
            </div>
            {error ? (
              <p className="error-banner" role="alert">
                {error}
              </p>
            ) : null}
          </section>

          <SolveHistory
            stats={stats}
            solves={solves}
            expanded={historyExpanded}
            isTimingActive={isTimingActive}
            onToggleExpanded={() => setHistoryExpanded((prev) => !prev)}
            onDeleteSolve={(solveId) => {
              void handleDeleteSolve(solveId);
            }}
            onBeginInteraction={beginInteraction}
            onEndInteraction={endInteraction}
          />
        </>
      )}
    </div>
  );
}
