import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentRunState, PanelMode, TimerState, VibikSettings } from '../shared/types.js';

export interface UsePanelModeOptions {
  agentRunState: AgentRunState;
  timerState: TimerState;
  settings: VibikSettings;
  onEnterStandby?: () => void;
  onPostSolveSettled?: () => void;
}

export interface UsePanelModeResult {
  panelMode: PanelMode;
  snoozed: boolean;
  openTimerManually: () => void;
  toggleSnooze: () => void;
  setSnoozed: (snoozed: boolean) => void;
  beginInteraction: (token: string) => void;
  endInteraction: (token: string) => void;
  panelHoverProps: {
    onMouseEnter: () => void;
    onMouseLeave: () => void;
    onPointerEnter: () => void;
    onPointerLeave: () => void;
  };
}

/**
 * Manages Panel Mode (`Active Timer` | `Standby`), Snooze state, manual open pinning,
 * and hover/control interaction pauses for the aux_pane UI.
 */
export function usePanelMode({
  agentRunState,
  timerState,
  settings,
  onEnterStandby,
  onPostSolveSettled,
}: UsePanelModeOptions): UsePanelModeResult {
  const [panelMode, setPanelMode] = useState<PanelMode>('Standby');
  const [snoozed, setSnoozed] = useState<boolean>(false);
  const [mouseHovered, setMouseHovered] = useState<boolean>(false);
  const [pointerHovered, setPointerHovered] = useState<boolean>(false);
  const [activeInteractions, setActiveInteractions] = useState<Set<string>>(() => new Set());

  const pinnedInIdleCycleRef = useRef<boolean>(false);
  const autoShowTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const postSolveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const postSolveInitializedRef = useRef<boolean>(false);
  const postSolveRemainingMsRef = useRef<number>(0);
  const postSolveStartedAtRef = useRef<number | null>(null);

  const isPaused = mouseHovered || pointerHovered || activeInteractions.size > 0;

  const clearAutoShowTimeout = useCallback(() => {
    if (autoShowTimeoutRef.current !== null) {
      clearTimeout(autoShowTimeoutRef.current);
      autoShowTimeoutRef.current = null;
    }
  }, []);

  const clearPostSolveTimeout = useCallback(() => {
    if (postSolveTimeoutRef.current !== null) {
      clearTimeout(postSolveTimeoutRef.current);
      postSolveTimeoutRef.current = null;
    }
    postSolveStartedAtRef.current = null;
  }, []);

  const resetPostSolveTracking = useCallback(() => {
    clearPostSolveTimeout();
    postSolveInitializedRef.current = false;
    postSolveRemainingMsRef.current = 0;
  }, [clearPostSolveTimeout]);

  const transitionToStandby = useCallback(() => {
    clearAutoShowTimeout();
    resetPostSolveTracking();
    pinnedInIdleCycleRef.current = false;
    setPanelMode('Standby');
    onEnterStandby?.();
  }, [clearAutoShowTimeout, onEnterStandby, resetPostSolveTracking]);

  useEffect(() => {
    if (agentRunState === 'Busy') {
      pinnedInIdleCycleRef.current = false;
    }
  }, [agentRunState]);

  // Standby -> Active Timer auto-show
  useEffect(() => {
    clearAutoShowTimeout();

    if (
      panelMode === 'Standby' &&
      agentRunState === 'Busy' &&
      !snoozed &&
      settings.showMode !== 'manual'
    ) {
      const delayMs = Math.max(0, settings.autoShowDelayMs);
      if (delayMs === 0) {
        setPanelMode('Active Timer');
      } else {
        autoShowTimeoutRef.current = setTimeout(() => {
          autoShowTimeoutRef.current = null;
          setPanelMode('Active Timer');
        }, delayMs);
      }
    }

    return clearAutoShowTimeout;
  }, [agentRunState, clearAutoShowTimeout, panelMode, settings.autoShowDelayMs, settings.showMode, snoozed]);

  // Active Timer -> Standby immediate hide when Idle (held while Settings drawer is open)
  useEffect(() => {
    if (
      panelMode === 'Active Timer' &&
      agentRunState === 'Idle' &&
      timerState === 'Idle' &&
      settings.autoHideWhenIdle &&
      !pinnedInIdleCycleRef.current &&
      !activeInteractions.has('settings-drawer')
    ) {
      transitionToStandby();
    }
  }, [
    activeInteractions,
    agentRunState,
    panelMode,
    settings.autoHideWhenIdle,
    timerState,
    transitionToStandby,
  ]);

  // Reset Post-Solve countdown tracking whenever Post-Solve exits or postSolveDelayMs changes
  useEffect(() => {
    if (panelMode !== 'Active Timer' || timerState !== 'Post-Solve') {
      resetPostSolveTracking();
    }
  }, [panelMode, resetPostSolveTracking, timerState]);

  useEffect(() => {
    if (panelMode === 'Active Timer' && timerState === 'Post-Solve') {
      postSolveRemainingMsRef.current = Math.max(0, settings.postSolveDelayMs);
      postSolveInitializedRef.current = true;
    }
    // Only re-initialize when delay setting itself changes during Post-Solve
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.postSolveDelayMs]);

  // Post-Solve grace countdown (auto-hide to Standby when Idle, or settle to Idle when Busy/pinned)
  useEffect(() => {
    if (panelMode !== 'Active Timer' || timerState !== 'Post-Solve') {
      return undefined;
    }

    if (!postSolveInitializedRef.current) {
      postSolveRemainingMsRef.current = Math.max(0, settings.postSolveDelayMs);
      postSolveInitializedRef.current = true;
    }

    const shouldAutoHide = agentRunState === 'Idle' && !pinnedInIdleCycleRef.current;

    if (isPaused) {
      if (postSolveStartedAtRef.current !== null) {
        const elapsed = Math.max(0, Date.now() - postSolveStartedAtRef.current);
        postSolveRemainingMsRef.current = Math.max(0, postSolveRemainingMsRef.current - elapsed);
      }
      clearPostSolveTimeout();
      return undefined;
    }

    const remainingMs = postSolveRemainingMsRef.current;
    const finishPostSolve = () => {
      postSolveTimeoutRef.current = null;
      postSolveStartedAtRef.current = null;
      postSolveInitializedRef.current = false;
      postSolveRemainingMsRef.current = 0;
      if (shouldAutoHide) {
        transitionToStandby();
      } else {
        onPostSolveSettled?.();
      }
    };

    if (remainingMs <= 0) {
      finishPostSolve();
      return undefined;
    }

    clearPostSolveTimeout();
    postSolveStartedAtRef.current = Date.now();
    postSolveTimeoutRef.current = setTimeout(finishPostSolve, remainingMs);

    return () => {
      if (postSolveStartedAtRef.current !== null) {
        const elapsed = Math.max(0, Date.now() - postSolveStartedAtRef.current);
        postSolveRemainingMsRef.current = Math.max(0, postSolveRemainingMsRef.current - elapsed);
      }
      clearPostSolveTimeout();
    };
  }, [
    agentRunState,
    clearPostSolveTimeout,
    isPaused,
    onPostSolveSettled,
    panelMode,
    settings.postSolveDelayMs,
    timerState,
    transitionToStandby,
  ]);

  const openTimerManually = useCallback(() => {
    clearAutoShowTimeout();
    pinnedInIdleCycleRef.current = agentRunState === 'Idle';
    setPanelMode('Active Timer');
  }, [agentRunState, clearAutoShowTimeout]);

  const toggleSnooze = useCallback(() => {
    setSnoozed((prev) => !prev);
  }, []);

  const beginInteraction = useCallback((token: string) => {
    setActiveInteractions((prev) => {
      if (prev.has(token)) return prev;
      const next = new Set(prev);
      next.add(token);
      return next;
    });
  }, []);

  const endInteraction = useCallback((token: string) => {
    setActiveInteractions((prev) => {
      if (!prev.has(token)) return prev;
      const next = new Set(prev);
      next.delete(token);
      return next;
    });
  }, []);

  const panelHoverProps = {
    onMouseEnter: () => setMouseHovered(true),
    onMouseLeave: () => setMouseHovered(false),
    onPointerEnter: () => setPointerHovered(true),
    onPointerLeave: () => setPointerHovered(false),
  };

  return {
    panelMode,
    snoozed,
    openTimerManually,
    toggleSnooze,
    setSnoozed,
    beginInteraction,
    endInteraction,
    panelHoverProps,
  };
}
