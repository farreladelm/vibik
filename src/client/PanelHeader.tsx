import type { ChangeEvent, FormEvent } from 'react';
import {
  PUZZLE_TYPES,
  type AgentRunState,
  type PanelMode,
  type PuzzleType,
  type Session,
  type TimerState,
} from '../shared/types.js';

export type SessionFormMode = 'closed' | 'create' | 'rename';

export interface PanelHeaderProps {
  panelMode: PanelMode;
  agentRunState: AgentRunState;
  timerState: TimerState;
  snoozed: boolean;
  settingsOpen: boolean;
  isTimingActive: boolean;
  activePuzzleType: PuzzleType;
  activeSession: Session | null;
  sessionsByPuzzle: Array<{ puzzleType: PuzzleType; items: Session[] }>;
  canDeleteActiveSession: boolean;
  sessionFormMode: SessionFormMode;
  sessionNameDraft: string;
  sessionPuzzleDraft: PuzzleType;
  onToggleSnooze: () => void;
  onToggleSettings: () => void;
  onBeginInteraction: (token: string) => void;
  onEndInteraction: (token: string) => void;
  onPuzzleTypeChange: (event: ChangeEvent<HTMLSelectElement>) => void;
  onSelectSession: (sessionId: string) => void;
  onOpenCreateSession: () => void;
  onOpenRenameSession: () => void;
  onDeleteActiveSession: () => void;
  onSessionNameDraftChange: (value: string) => void;
  onSessionPuzzleDraftChange: (value: PuzzleType) => void;
  onSubmitSessionForm: (event: FormEvent) => void;
  onCloseSessionForm: () => void;
}

/**
 * Header bar for Vibik sidecar panel, sharing Agent Run State, Snooze, and Settings controls
 * across Standby and Active Timer modes.
 */
export function PanelHeader({
  panelMode,
  agentRunState,
  timerState,
  snoozed,
  settingsOpen,
  isTimingActive,
  activePuzzleType,
  activeSession,
  sessionsByPuzzle,
  canDeleteActiveSession,
  sessionFormMode,
  sessionNameDraft,
  sessionPuzzleDraft,
  onToggleSnooze,
  onToggleSettings,
  onBeginInteraction,
  onEndInteraction,
  onPuzzleTypeChange,
  onSelectSession,
  onOpenCreateSession,
  onOpenRenameSession,
  onDeleteActiveSession,
  onSessionNameDraftChange,
  onSessionPuzzleDraftChange,
  onSubmitSessionForm,
  onCloseSessionForm,
}: PanelHeaderProps) {
  const utilityBadges = (
    <div className="header-badges">
      <span
        className={`agent-state-badge agent-${agentRunState.toLowerCase()}`}
        data-testid="agent-run-state"
        data-agent-run-state={agentRunState}
        title="Agent Run State"
      >
        {agentRunState}
      </span>
      {panelMode === 'Active Timer' ? (
        <span className="timer-state-badge" data-testid="timer-state">
          {timerState}
        </span>
      ) : null}
      <button
        type="button"
        className={`snooze-toggle-btn${snoozed ? ' is-snoozed' : ''}`}
        data-testid="snooze-toggle-btn"
        aria-pressed={snoozed}
        aria-label="Snooze auto-show"
        onFocus={
          panelMode === 'Active Timer' ? () => onBeginInteraction('snooze-toggle') : undefined
        }
        onBlur={
          panelMode === 'Active Timer' ? () => onEndInteraction('snooze-toggle') : undefined
        }
        onClick={onToggleSnooze}
      >
        {snoozed ? 'Snoozed' : 'Snooze'}
      </button>
      <button
        type="button"
        className={`settings-toggle-btn${settingsOpen ? ' is-open' : ''}`}
        data-testid="settings-toggle-btn"
        aria-expanded={settingsOpen}
        aria-label="Settings"
        disabled={panelMode === 'Active Timer' && isTimingActive}
        onClick={onToggleSettings}
      >
        Settings
      </button>
    </div>
  );

  if (panelMode === 'Standby') {
    return (
      <div className="header-top-row">
        <span className="standby-brand">Vibik</span>
        {utilityBadges}
      </div>
    );
  }

  return (
    <>
      <div className="header-top-row">
        <span className="standby-brand">Vibik</span>
        {utilityBadges}
      </div>

      <div className="header-session-row">
        <div className="session-controls">
          <select
            className="puzzle-type-select"
            aria-label="Puzzle Type"
            data-testid="puzzle-type-select"
            value={activePuzzleType}
            disabled={isTimingActive}
            onFocus={() => onBeginInteraction('puzzle-select')}
            onBlur={() => onEndInteraction('puzzle-select')}
            onChange={onPuzzleTypeChange}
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
            disabled={isTimingActive}
            onFocus={() => onBeginInteraction('session-select')}
            onBlur={() => onEndInteraction('session-select')}
            onChange={(e) => onSelectSession(e.target.value)}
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
            disabled={isTimingActive}
            onClick={onOpenCreateSession}
          >
            + New
          </button>
          <button
            type="button"
            className="header-action-btn"
            aria-label="Rename Session"
            disabled={!activeSession || isTimingActive}
            onClick={onOpenRenameSession}
          >
            Rename
          </button>
          <button
            type="button"
            className="header-action-btn danger"
            aria-label="Delete Session"
            disabled={!canDeleteActiveSession || isTimingActive}
            onClick={onDeleteActiveSession}
          >
            Delete
          </button>
        </div>
      </div>

      {sessionFormMode !== 'closed' ? (
        <form className="session-form" onSubmit={onSubmitSessionForm}>
          <input
            type="text"
            className="session-input"
            aria-label={sessionFormMode === 'create' ? 'Session name' : 'Rename Session'}
            placeholder="Session name"
            value={sessionNameDraft}
            onChange={(e) => onSessionNameDraftChange(e.target.value)}
          />
          {sessionFormMode === 'create' ? (
            <select
              className="session-puzzle-select"
              aria-label="New Session Puzzle Type"
              value={sessionPuzzleDraft}
              onChange={(e) => onSessionPuzzleDraftChange(e.target.value as PuzzleType)}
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
            onClick={onCloseSessionForm}
          >
            Cancel
          </button>
        </form>
      ) : null}
    </>
  );
}
