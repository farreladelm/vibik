// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createVibikClient, type AgentStateEvent, type VibikClient } from '../../src/client/api.js';
import { VibikApp } from '../../src/client/VibikApp.js';
import {
  DEFAULT_VIBIK_SETTINGS,
  PUZZLE_TYPES,
  type CreateSessionRequest,
  type CreateSessionResponse,
  type DeleteSessionResponse,
  type DeleteSolveResponse,
  type Penalty,
  type PuzzleType,
  type RecordSolveRequest,
  type RecordSolveResponse,
  type RenameSessionRequest,
  type RenameSessionResponse,
  type ScrambleResponse,
  type Session,
  type Solve,
  type UpdateSettingsRequest,
  type UpdateSettingsResponse,
  type UpdateSolvePenaltyResponse,
  type VibikSettings,
  type VibikStateResponse,
} from '../../src/shared/types.js';

function makeStubClient(overrides?: Partial<VibikClient>): VibikClient {
  const defaultSessions: Session[] = PUZZLE_TYPES.map((puzzleType, index) => ({
    id: `session-${index + 1}`,
    name: `${puzzleType} Default`,
    puzzleType,
    isDefault: true,
    createdAt: '2026-12-01T00:00:00.000Z',
  }));

  let activeSession: Session = defaultSessions[0];
  let sessions: Session[] = [...defaultSessions];
  let solvesBySession: Record<string, Solve[]> = {};
  let settings: VibikSettings = { ...DEFAULT_VIBIK_SETTINGS };
  let currentScramble = "R U R' U' F2 L D' B2 R2 U";
  let solveSeq = 1;
  let sessionSeq = defaultSessions.length + 1;

  const currentSolves = () => solvesBySession[activeSession.id] ?? [];

  const getSnapshot = (): VibikStateResponse => ({
    activeSession,
    sessions: [...sessions],
    solves: [...currentSolves()],
    currentScramble,
    agentRunState: 'Idle',
    eventsUrl: 'http://127.0.0.1:4317/api/events',
  });

  return {
    getState: vi.fn(async (): Promise<VibikStateResponse> => getSnapshot()),
    switchPuzzleType: vi.fn(async (puzzleType: PuzzleType): Promise<VibikStateResponse> => {
      activeSession =
        sessions.find((s) => s.puzzleType === puzzleType && s.isDefault) ??
        sessions.find((s) => s.puzzleType === puzzleType)!;
      currentScramble = puzzleType === 'Skewb' ? "R' U B L' B R B' U'" : "F2 R' U2 F' R U'";
      return getSnapshot();
    }),
    requestScramble: vi.fn(async (puzzleType?: PuzzleType): Promise<ScrambleResponse> => ({
      puzzleType: puzzleType ?? activeSession.puzzleType,
      scramble: "D2 F' L2 U R2 B' D L F2",
    })),
    recordSolve: vi.fn(async (input: RecordSolveRequest): Promise<RecordSolveResponse> => {
      const solve: Solve = {
        id: `solve-${solveSeq++}`,
        sessionId: activeSession.id,
        puzzleType: activeSession.puzzleType,
        scramble: input.scramble,
        durationMs: input.durationMs,
        penalty: input.penalty ?? 'none',
        createdAt: '2026-12-01T00:01:00.000Z',
      };
      solvesBySession[activeSession.id] = [...currentSolves(), solve];
      currentScramble = "L2 B2 U' R2 D F2 R' U2 L";
      return {
        solve,
        nextScramble: currentScramble,
        solves: [...currentSolves()],
      };
    }),
    createSession: vi.fn(async (input: CreateSessionRequest): Promise<CreateSessionResponse> => {
      const session: Session = {
        id: `session-${sessionSeq++}`,
        name: input.name.trim(),
        puzzleType: input.puzzleType,
        isDefault: false,
        createdAt: '2026-12-01T00:02:00.000Z',
      };
      sessions = [...sessions, session];
      if (input.activate) {
        activeSession = session;
        currentScramble = `${input.puzzleType} SCRAMBLE`;
      }
      return { ...getSnapshot(), session };
    }),
    renameSession: vi.fn(
      async (id: string, input: RenameSessionRequest): Promise<RenameSessionResponse> => {
        sessions = sessions.map((s) => (s.id === id ? { ...s, name: input.name.trim() } : s));
        const updated = sessions.find((s) => s.id === id)!;
        if (activeSession.id === id) {
          activeSession = updated;
        }
        return { ...getSnapshot(), session: updated };
      },
    ),
    deleteSession: vi.fn(async (id: string): Promise<DeleteSessionResponse> => {
      const target = sessions.find((s) => s.id === id)!;
      sessions = sessions.filter((s) => s.id !== id);
      delete solvesBySession[id];
      if (activeSession.id === id) {
        activeSession = sessions.find((s) => s.puzzleType === target.puzzleType)!;
        currentScramble = `${activeSession.puzzleType} SCRAMBLE`;
      }
      return { ...getSnapshot(), deletedId: id };
    }),
    activateSession: vi.fn(async (id: string): Promise<VibikStateResponse> => {
      activeSession = sessions.find((s) => s.id === id)!;
      currentScramble = `${activeSession.puzzleType} SCRAMBLE`;
      return getSnapshot();
    }),
    updateSolvePenalty: vi.fn(
      async (id: string, penalty: Penalty): Promise<UpdateSolvePenaltyResponse> => {
        const updatedList = currentSolves().map((s) => (s.id === id ? { ...s, penalty } : s));
        solvesBySession[activeSession.id] = updatedList;
        return {
          solve: updatedList.find((s) => s.id === id)!,
          solves: [...updatedList],
        };
      },
    ),
    deleteSolve: vi.fn(async (id: string): Promise<DeleteSolveResponse> => {
      const updatedList = currentSolves().filter((s) => s.id !== id);
      solvesBySession[activeSession.id] = updatedList;
      return {
        deletedId: id,
        solves: [...updatedList],
      };
    }),
    updateSettings: vi.fn(async (partial: UpdateSettingsRequest): Promise<UpdateSettingsResponse> => {
      settings = { ...settings, ...partial };
      return { settings: { ...settings } };
    }),
    subscribeAgentState: vi.fn(() => () => {}),
    ...overrides,
  };
}

async function renderActiveTimer(client: VibikClient) {
  const result = render(<VibikApp client={client} />);
  await waitFor(() => {
    expect(screen.getByTestId('open-timer-btn')).toBeInTheDocument();
  });
  fireEvent.click(screen.getByTestId('open-timer-btn'));
  await waitFor(() => {
    expect(screen.getByTestId('scramble-text')).toHaveTextContent(/\S/);
  });
  return result;
}

describe('Panel UI seam', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('renders Standby screen with calm Agent done message, Snooze toggle, and opens Active Timer on Open Timer click without stealing focus', async () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    try {
      input.focus();
      expect(document.activeElement).toBe(input);

      const client = makeStubClient();
      render(<VibikApp client={client} />);

      await waitFor(() => {
        expect(screen.getByTestId('standby-screen')).toBeInTheDocument();
      });

      expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Standby');
      expect(screen.getByTestId('standby-screen')).toHaveTextContent(/agent done/i);
      expect(screen.getByTestId('agent-run-state')).toHaveTextContent('Idle');
      expect(screen.getByTestId('snooze-toggle-btn')).toBeInTheDocument();
      expect(screen.queryByTestId('timer-display')).not.toBeInTheDocument();
      expect(document.activeElement).toBe(input);

      fireEvent.click(screen.getByRole('button', { name: /open timer/i }));

      expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');
      expect(screen.getByTestId('scramble-text')).toHaveTextContent("R U R' U' F2 L D' B2 R2 U");
      expect(screen.getByTestId('timer-display')).toHaveTextContent('0.00');
    } finally {
      input.remove();
    }
  });

  it('displays the initial 3x3 Scramble and Idle timer without stealing focus when opened', async () => {
    const client = makeStubClient();
    render(<VibikApp client={client} />);

    await waitFor(() => {
      expect(screen.getByTestId('open-timer-btn')).toBeInTheDocument();
    });
    expect(document.activeElement).toBe(document.body);

    fireEvent.click(screen.getByTestId('open-timer-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('scramble-text')).toHaveTextContent("R U R' U' F2 L D' B2 R2 U");
    });

    expect(screen.getByTestId('session-badge')).toHaveTextContent('3x3 Default');
    expect(screen.getByTestId('timer-display')).toHaveTextContent('0.00');
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Idle');
  });

  it('requires holding Spacebar >= 300ms to become ready, starts on release, stops on any key, and records the Solve', async () => {
    const client = makeStubClient();
    await renderActiveTimer(client);

    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00.000Z'));

    // Short tap (< 300 ms) must not arm or start the timer
    act(() => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
    });
    expect(screen.getByTestId('timer-surface')).toHaveAttribute('data-hold-phase', 'holding');
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(screen.getByTestId('timer-surface')).toHaveAttribute('data-hold-phase', 'holding');
    act(() => {
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
    });
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Idle');
    expect(screen.getByTestId('timer-surface')).toHaveAttribute('data-hold-phase', 'idle');

    // Full hold (>= 300 ms) transitions to ready, then release starts Running
    act(() => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
    });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByTestId('timer-surface')).toHaveAttribute('data-hold-phase', 'ready');

    act(() => {
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
    });
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Running');

    // Advance 1250 ms while running, then stop with any key
    act(() => {
      vi.advanceTimersByTime(1250);
    });

    await act(async () => {
      fireEvent.keyDown(window, { key: 'Enter', code: 'Enter' });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(client.recordSolve).toHaveBeenCalledWith({
      scramble: "R U R' U' F2 L D' B2 R2 U",
      durationMs: 1250,
    });
    expect(screen.getByTestId('timer-state')).not.toHaveTextContent('Running');
    expect(screen.getByTestId('timer-display')).toHaveTextContent('1.25');
    expect(screen.getByTestId('scramble-text')).toHaveTextContent("L2 B2 U' R2 D F2 R' U2 L");
  });

  it('supports click/tap fallback control to start and stop timing and updates solve count', async () => {
    const client = makeStubClient();
    await renderActiveTimer(client);

    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:05:00.000Z'));

    const toggleButton = screen.getByRole('button', { name: /start timer/i });
    act(() => {
      fireEvent.click(toggleButton);
    });
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Running');

    act(() => {
      vi.advanceTimersByTime(3420);
    });

    const stopButton = screen.getByRole('button', { name: /stop timer/i });
    await act(async () => {
      fireEvent.click(stopButton);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(client.recordSolve).toHaveBeenCalledWith({
      scramble: "R U R' U' F2 L D' B2 R2 U",
      durationMs: 3420,
    });
    expect(screen.getByTestId('timer-display')).toHaveTextContent('3.42');
    expect(screen.getByTestId('solve-count')).toHaveTextContent('Solves: 1');
    expect(screen.getByTestId('scramble-text')).toHaveTextContent("L2 B2 U' R2 D F2 R' U2 L");
  });

  it('does not re-arm Spacebar hold when Spacebar is used to stop a running Solve', async () => {
    const client = makeStubClient();
    await renderActiveTimer(client);

    vi.useFakeTimers();

    act(() => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      vi.advanceTimersByTime(300);
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
    });
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Running');

    act(() => {
      vi.advanceTimersByTime(900);
    });

    await act(async () => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      vi.advanceTimersByTime(400);
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('timer-state')).not.toHaveTextContent('Running');
    expect(screen.getByTestId('timer-surface')).toHaveAttribute('data-hold-phase', 'idle');
    expect(client.recordSolve).toHaveBeenCalledTimes(1);
  });

  it('switches the active Puzzle Type and updates the displayed Scramble and Session', async () => {
    const client = makeStubClient();
    await renderActiveTimer(client);

    const select = screen.getByLabelText(/puzzle type/i) as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.value)).toEqual([...PUZZLE_TYPES]);

    await act(async () => {
      fireEvent.change(select, { target: { value: 'Skewb' } });
    });

    await waitFor(() => {
      expect(client.switchPuzzleType).toHaveBeenCalledWith('Skewb');
      expect(screen.getByTestId('session-badge')).toHaveTextContent('Skewb Default');
      expect(screen.getByTestId('scramble-text')).toHaveTextContent("R' U B L' B R B' U'");
    });
  });

  it('fetches and displays a fresh Scramble when clicking Next Scramble with no 2D/3D preview', async () => {
    const client = makeStubClient({
      requestScramble: vi.fn(async (puzzleType?: PuzzleType): Promise<ScrambleResponse> => ({
        puzzleType: puzzleType ?? '3x3',
        scramble: "U2 B' R2 D' L2 F2 U R2",
      })),
    });
    await renderActiveTimer(client);

    const scrambleSection = screen.getByRole('region', { name: /scramble/i });
    expect(scrambleSection.querySelector('canvas')).toBeNull();
    expect(scrambleSection.querySelector('svg')).toBeNull();

    const nextButton = screen.getByRole('button', { name: /next scramble/i });
    await act(async () => {
      fireEvent.click(nextButton);
    });

    await waitFor(() => {
      expect(client.requestScramble).toHaveBeenCalledWith('3x3');
      expect(screen.getByTestId('scramble-text')).toHaveTextContent("U2 B' R2 D' L2 F2 U R2");
    });
  });

  it('copies the current Scramble to clipboard and shows brief visual confirmation', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const client = makeStubClient();
    await renderActiveTimer(client);

    vi.useFakeTimers();

    const copyButton = screen.getByRole('button', { name: /copy/i });
    await act(async () => {
      fireEvent.click(copyButton);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledWith("R U R' U' F2 L D' B2 R2 U");
    expect(screen.getByTestId('copy-scramble-btn')).toHaveTextContent('Copied!');

    act(() => {
      vi.advanceTimersByTime(1600);
    });

    expect(screen.getByTestId('copy-scramble-btn')).toHaveTextContent('Copy');
  });

  it('switches Sessions grouped by Puzzle Type and supports inline create, rename, and delete with last-session protection', async () => {
    const client = makeStubClient();
    await renderActiveTimer(client);

    const selector = screen.getByRole('combobox', { name: /active session/i });
    expect(selector.querySelectorAll('optgroup')).toHaveLength(6);

    // Delete button is disabled while only 1 Session exists for 3x3
    const deleteSessionBtn = screen.getByRole('button', { name: /delete session/i });
    expect(deleteSessionBtn).toBeDisabled();

    // Switch to 2x2 Default
    fireEvent.change(selector, { target: { value: 'session-2' } });
    await waitFor(() => {
      expect(client.activateSession).toHaveBeenCalledWith('session-2');
      expect(screen.getByTestId('session-badge')).toHaveTextContent('2x2 Default');
      expect(screen.getByTestId('scramble-text')).toHaveTextContent('2x2 SCRAMBLE');
    });

    // Create a new named 3x3 OH Session (typing Space inside input must not arm timer)
    fireEvent.click(screen.getByRole('button', { name: /new session/i }));
    const nameInput = screen.getByRole('textbox', { name: /session name/i });
    fireEvent.keyDown(nameInput, { key: ' ', code: 'Space' });
    expect(screen.getByTestId('timer-surface')).toHaveAttribute('data-hold-phase', 'idle');

    fireEvent.change(nameInput, { target: { value: 'OH Finals' } });
    const puzzleSelect = screen.getByRole('combobox', { name: /new session puzzle type/i });
    fireEvent.change(puzzleSelect, { target: { value: '3x3 OH' } });
    fireEvent.click(screen.getByRole('button', { name: /^create$/i }));

    await waitFor(() => {
      expect(client.createSession).toHaveBeenCalledWith({
        name: 'OH Finals',
        puzzleType: '3x3 OH',
        activate: true,
      });
      expect(screen.getByTestId('session-badge')).toHaveTextContent('OH Finals');
      expect(screen.getByTestId('scramble-text')).toHaveTextContent('3x3 OH SCRAMBLE');
    });

    // Now 2 Sessions exist for 3x3 OH, so Delete Session is enabled
    expect(screen.getByRole('button', { name: /delete session/i })).toBeEnabled();

    // Rename the active Session
    fireEvent.click(screen.getByRole('button', { name: /rename session/i }));
    const renameInput = screen.getByRole('textbox', { name: /rename session/i });
    fireEvent.change(renameInput, { target: { value: 'OH Warmup' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => {
      expect(client.renameSession).toHaveBeenCalledWith('session-7', { name: 'OH Warmup' });
      expect(screen.getByTestId('session-badge')).toHaveTextContent('OH Warmup');
    });

    // Delete the active Session -> switches back to 3x3 OH Default and disables delete again
    fireEvent.click(screen.getByRole('button', { name: /delete session/i }));
    await waitFor(() => {
      expect(client.deleteSession).toHaveBeenCalledWith('session-7');
      expect(screen.getByTestId('session-badge')).toHaveTextContent('3x3 OH Default');
      expect(screen.getByRole('button', { name: /delete session/i })).toBeDisabled();
    });
  });

  it('toggles +2 and DNF penalties and deletes the most recent Solve from timer quick actions', async () => {
    const client = makeStubClient();
    await renderActiveTimer(client);

    expect(screen.queryByTestId('latest-plus2-btn')).not.toBeInTheDocument();

    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:10:00.000Z'));

    // Start and stop timer via fallback button for 1250ms
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /start timer/i }));
    });
    act(() => {
      vi.advanceTimersByTime(1250);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /stop timer/i }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('timer-display')).toHaveTextContent('1.25');

    const plus2Btn = screen.getByTestId('latest-plus2-btn');
    const dnfBtn = screen.getByTestId('latest-dnf-btn');
    const deleteBtn = screen.getByTestId('latest-delete-btn');

    // Toggle +2 on
    await act(async () => {
      fireEvent.click(plus2Btn);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(client.updateSolvePenalty).toHaveBeenCalledWith('solve-1', '+2');
    expect(screen.getByTestId('timer-display')).toHaveTextContent('3.25+');
    expect(plus2Btn).toHaveAttribute('aria-pressed', 'true');

    // Toggle +2 off
    await act(async () => {
      fireEvent.click(plus2Btn);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(client.updateSolvePenalty).toHaveBeenCalledWith('solve-1', 'none');
    expect(screen.getByTestId('timer-display')).toHaveTextContent('1.25');
    expect(plus2Btn).toHaveAttribute('aria-pressed', 'false');

    // Toggle DNF on
    await act(async () => {
      fireEvent.click(dnfBtn);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(client.updateSolvePenalty).toHaveBeenCalledWith('solve-1', 'DNF');
    expect(screen.getByTestId('timer-display')).toHaveTextContent('DNF');
    expect(dnfBtn).toHaveAttribute('aria-pressed', 'true');

    // Delete latest Solve
    await act(async () => {
      fireEvent.click(deleteBtn);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(client.deleteSolve).toHaveBeenCalledWith('solve-1');
    expect(screen.getByTestId('solve-count')).toHaveTextContent('Solves: 0');
    expect(screen.getByTestId('timer-display')).toHaveTextContent('0.00');
    expect(screen.queryByTestId('latest-plus2-btn')).not.toBeInTheDocument();
  });

  it('displays WCA Best, Ao5, and Ao12 in footer and supports collapsible Solve history deletion', async () => {
    const seededSolves: Solve[] = [
      {
        id: 's1',
        sessionId: 'session-1',
        puzzleType: '3x3',
        scramble: 'R U',
        durationMs: 9000,
        penalty: 'none',
        createdAt: '2026-12-01T00:01:00.000Z',
      },
      {
        id: 's2',
        sessionId: 'session-1',
        puzzleType: '3x3',
        scramble: 'R U',
        durationMs: 10000,
        penalty: '+2', // effective 12000
        createdAt: '2026-12-01T00:02:00.000Z',
      },
      {
        id: 's3',
        sessionId: 'session-1',
        puzzleType: '3x3',
        scramble: 'R U',
        durationMs: 11000,
        penalty: 'none',
        createdAt: '2026-12-01T00:03:00.000Z',
      },
      {
        id: 's4',
        sessionId: 'session-1',
        puzzleType: '3x3',
        scramble: 'R U',
        durationMs: 13000,
        penalty: 'none',
        createdAt: '2026-12-01T00:04:00.000Z',
      },
      {
        id: 's5',
        sessionId: 'session-1',
        puzzleType: '3x3',
        scramble: 'R U',
        durationMs: 8000,
        penalty: 'DNF',
        createdAt: '2026-12-01T00:05:00.000Z',
      },
    ];

    let currentSolves = [...seededSolves];
    const client = makeStubClient({
      getState: vi.fn(async (): Promise<VibikStateResponse> => ({
        activeSession: {
          id: 'session-1',
          name: '3x3 Default',
          puzzleType: '3x3',
          isDefault: true,
          createdAt: '2026-12-01T00:00:00.000Z',
        },
        sessions: [
          {
            id: 'session-1',
            name: '3x3 Default',
            puzzleType: '3x3',
            isDefault: true,
            createdAt: '2026-12-01T00:00:00.000Z',
          },
        ],
        solves: [...currentSolves],
        currentScramble: "R U R' U'",
        agentRunState: 'Idle',
      })),
      deleteSolve: vi.fn(async (id: string) => {
        currentSolves = currentSolves.filter((s) => s.id !== id);
        return { deletedId: id, solves: [...currentSolves] };
      }),
    });

    await renderActiveTimer(client);

    await waitFor(() => {
      expect(screen.getByTestId('solve-count')).toHaveTextContent('Solves: 5');
    });

    // Best = 9.00, Ao5 = 12.00 (1 DNF dropped as worst, 9.00 dropped as best), Ao12 = -
    expect(screen.getByTestId('stat-best')).toHaveTextContent('9.00');
    expect(screen.getByTestId('stat-ao5')).toHaveTextContent('12.00');
    expect(screen.getByTestId('stat-ao12')).toHaveTextContent('-');

    // History starts collapsed
    const toggleBtn = screen.getByTestId('history-toggle-btn');
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('solve-history-list')).not.toBeInTheDocument();

    // Expand history and verify effective time formatting (+2 and DNF)
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    const historyList = screen.getByTestId('solve-history-list');
    expect(historyList).toHaveTextContent('12.00+');
    expect(historyList).toHaveTextContent('DNF');
    expect(historyList).toHaveTextContent('9.00');

    // Delete individual solve s1 (the 9.00 best) from history -> Solves drops to 4, Ao5 becomes -, Best becomes 11.00
    await act(async () => {
      fireEvent.click(screen.getByTestId('delete-solve-s1'));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(client.deleteSolve).toHaveBeenCalledWith('s1');
    expect(screen.getByTestId('solve-count')).toHaveTextContent('Solves: 4');
    expect(screen.getByTestId('stat-best')).toHaveTextContent('11.00');
    expect(screen.getByTestId('stat-ao5')).toHaveTextContent('-');
    expect(screen.queryByTestId('delete-solve-s1')).not.toBeInTheDocument();
  });

  it('shows Ao12 once 12 Solves exist and reports DNF when 2+ DNFs fall in Ao5/Ao12', async () => {
    const twelveSolves: Solve[] = [
      10000, 10000, 11000, 11000, 11000, 12000, 12000, 12000, 12000, 13000, 13000, 14000,
    ].map((durationMs, idx) => ({
      id: `s-${idx + 1}`,
      sessionId: 'session-1',
      puzzleType: '3x3',
      scramble: 'R U',
      durationMs,
      penalty: idx === 7 ? ('DNF' as const) : idx === 10 ? ('DNF' as const) : ('none' as const),
      createdAt: `2026-12-01T00:${String(idx).padStart(2, '0')}:00.000Z`,
    }));

    const client = makeStubClient({
      getState: vi.fn(async (): Promise<VibikStateResponse> => ({
        activeSession: {
          id: 'session-1',
          name: '3x3 Default',
          puzzleType: '3x3',
          isDefault: true,
          createdAt: '2026-12-01T00:00:00.000Z',
        },
        sessions: [
          {
            id: 'session-1',
            name: '3x3 Default',
            puzzleType: '3x3',
            isDefault: true,
            createdAt: '2026-12-01T00:00:00.000Z',
          },
        ],
        solves: twelveSolves,
        currentScramble: "R U R' U'",
        agentRunState: 'Idle',
      })),
    });

    await renderActiveTimer(client);

    await waitFor(() => {
      expect(screen.getByTestId('solve-count')).toHaveTextContent('Solves: 12');
    });

    // Last 5 solves are indices 7..11: [DNF, 12000, 13000, DNF, 14000] -> 2 DNFs -> Ao5 is DNF
    // All 12 solves have 2 DNFs -> Ao12 is DNF
    expect(screen.getByTestId('stat-best')).toHaveTextContent('10.00');
    expect(screen.getByTestId('stat-ao5')).toHaveTextContent('DNF');
    expect(screen.getByTestId('stat-ao12')).toHaveTextContent('DNF');
  });

  it('displays the live Agent Run State badge and updates it via SSE events', async () => {
    let emitAgentState: ((evt: AgentStateEvent) => void) | null = null;
    const unsubscribeMock = vi.fn();

    const client = makeStubClient({
      subscribeAgentState: vi.fn((eventsUrl, onChange) => {
        expect(eventsUrl).toBe('http://127.0.0.1:4317/api/events');
        emitAgentState = onChange;
        return unsubscribeMock;
      }),
    });

    const { unmount } = render(<VibikApp client={client} />);

    await waitFor(() => {
      expect(screen.getByTestId('agent-run-state')).toHaveTextContent('Idle');
    });
    expect(screen.getByTestId('agent-run-state')).toHaveAttribute('data-agent-run-state', 'Idle');

    act(() => {
      emitAgentState?.({ agentRunState: 'Busy', trackedConversationId: 'conv-1' });
    });
    expect(screen.getByTestId('agent-run-state')).toHaveTextContent('Busy');
    expect(screen.getByTestId('agent-run-state')).toHaveAttribute('data-agent-run-state', 'Busy');

    act(() => {
      emitAgentState?.({ agentRunState: 'Idle', trackedConversationId: 'conv-1' });
    });
    expect(screen.getByTestId('agent-run-state')).toHaveTextContent('Idle');

    unmount();
    expect(unsubscribeMock).toHaveBeenCalledTimes(1);
  });

  it('transitions from Standby to Active Timer after autoShowDelayMs (2000ms) when Agent Run State becomes Busy without stealing focus, and ignores Spacebar while in Standby', async () => {
    let emitAgentState: ((evt: AgentStateEvent) => void) | null = null;
    const client = makeStubClient({
      subscribeAgentState: vi.fn((_eventsUrl, onChange) => {
        emitAgentState = onChange;
        return () => {};
      }),
    });

    const chatInput = document.createElement('input');
    document.body.appendChild(chatInput);
    try {
      chatInput.focus();
      render(<VibikApp client={client} />);
      await waitFor(() => {
        expect(screen.getByTestId('standby-screen')).toBeInTheDocument();
      });

      vi.useFakeTimers();

      // Spacebar while in Standby must not arm or start the timer
      act(() => {
        fireEvent.keyDown(window, { key: ' ', code: 'Space' });
        vi.advanceTimersByTime(350);
        fireEvent.keyUp(window, { key: ' ', code: 'Space' });
      });
      expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Standby');

      act(() => {
        emitAgentState?.({ agentRunState: 'Busy', trackedConversationId: 'conv-1' });
      });

      act(() => {
        vi.advanceTimersByTime(1999);
      });
      expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Standby');

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');
      expect(screen.getByTestId('timer-display')).toBeInTheDocument();
      expect(document.activeElement).toBe(chatInput);
    } finally {
      chatInput.remove();
    }
  });

  it('cancels pending auto-show and stays in Standby if Agent Run State returns to Idle before autoShowDelayMs elapses', async () => {
    let emitAgentState: ((evt: AgentStateEvent) => void) | null = null;
    const client = makeStubClient({
      subscribeAgentState: vi.fn((_eventsUrl, onChange) => {
        emitAgentState = onChange;
        return () => {};
      }),
    });

    render(<VibikApp client={client} />);
    await waitFor(() => {
      expect(screen.getByTestId('standby-screen')).toBeInTheDocument();
    });

    vi.useFakeTimers();

    act(() => {
      emitAgentState?.({ agentRunState: 'Busy', trackedConversationId: 'conv-1' });
    });
    act(() => {
      vi.advanceTimersByTime(1200);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Standby');

    act(() => {
      emitAgentState?.({ agentRunState: 'Idle', trackedConversationId: 'conv-1' });
    });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Standby');
    expect(screen.getByTestId('standby-screen')).toBeInTheDocument();
  });

  it('suppresses automatic Standby -> Active Timer transitions while Snooze is active until un-snoozed, while still allowing manual Open Timer', async () => {
    let emitAgentState: ((evt: AgentStateEvent) => void) | null = null;
    const client = makeStubClient({
      subscribeAgentState: vi.fn((_eventsUrl, onChange) => {
        emitAgentState = onChange;
        return () => {};
      }),
    });

    render(<VibikApp client={client} />);
    await waitFor(() => {
      expect(screen.getByTestId('standby-screen')).toBeInTheDocument();
    });

    vi.useFakeTimers();

    const snoozeBtn = screen.getByTestId('snooze-toggle-btn');
    act(() => {
      fireEvent.click(snoozeBtn);
    });
    expect(snoozeBtn).toHaveAttribute('aria-pressed', 'true');

    act(() => {
      emitAgentState?.({ agentRunState: 'Busy', trackedConversationId: 'conv-1' });
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Standby');

    // Un-snooze while Busy -> schedules auto-show after 2000 ms
    act(() => {
      fireEvent.click(snoozeBtn);
    });
    expect(snoozeBtn).toHaveAttribute('aria-pressed', 'false');

    act(() => {
      vi.advanceTimersByTime(1999);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Standby');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');
  });

  it('allows manual Open Timer while Snooze is active and suppresses auto-show when showMode is manual', async () => {
    let emitAgentState: ((evt: AgentStateEvent) => void) | null = null;
    const client = makeStubClient({
      getState: vi.fn(async () => ({
        ...(await makeStubClient().getState()),
        settings: { showMode: 'manual' as const },
      })),
      subscribeAgentState: vi.fn((_eventsUrl, onChange) => {
        emitAgentState = onChange;
        return () => {};
      }),
    });

    render(<VibikApp client={client} />);
    await waitFor(() => {
      expect(screen.getByTestId('standby-screen')).toBeInTheDocument();
    });

    vi.useFakeTimers();

    act(() => {
      fireEvent.click(screen.getByTestId('snooze-toggle-btn'));
      emitAgentState?.({ agentRunState: 'Busy', trackedConversationId: 'conv-1' });
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Standby');

    act(() => {
      fireEvent.click(screen.getByTestId('open-timer-btn'));
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');
  });

  it('immediately transitions Active Timer -> Standby when Agent Run State becomes Idle while Timer State is Idle, unless autoHideWhenIdle is false', async () => {
    let emitAgentState: ((evt: AgentStateEvent) => void) | null = null;
    const client = makeStubClient({
      subscribeAgentState: vi.fn((_eventsUrl, onChange) => {
        emitAgentState = onChange;
        return () => {};
      }),
    });

    const input = document.createElement('input');
    document.body.appendChild(input);
    try {
      input.focus();
      render(<VibikApp client={client} />);
      await waitFor(() => {
        expect(screen.getByTestId('standby-screen')).toBeInTheDocument();
      });

      vi.useFakeTimers();

      act(() => {
        emitAgentState?.({ agentRunState: 'Busy', trackedConversationId: 'conv-1' });
      });
      act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');

      act(() => {
        emitAgentState?.({ agentRunState: 'Idle', trackedConversationId: 'conv-1' });
      });
      expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Standby');
      expect(screen.getByTestId('standby-screen')).toBeInTheDocument();
      expect(document.activeElement).toBe(input);
    } finally {
      input.remove();
    }
  });

  it('stays open when manually opened while Idle, then auto-hides normally after a Busy -> Idle cycle (and respects autoHideWhenIdle: false)', async () => {
    let emitAgentState: ((evt: AgentStateEvent) => void) | null = null;
    const client = makeStubClient({
      subscribeAgentState: vi.fn((_eventsUrl, onChange) => {
        emitAgentState = onChange;
        return () => {};
      }),
    });

    render(<VibikApp client={client} />);
    await waitFor(() => {
      expect(screen.getByTestId('standby-screen')).toBeInTheDocument();
    });

    vi.useFakeTimers();

    // Manually open while Idle -> stays in Active Timer during this Idle cycle
    act(() => {
      fireEvent.click(screen.getByTestId('open-timer-btn'));
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');

    // Once agent becomes Busy and then Idle again, auto-hide applies normally
    act(() => {
      emitAgentState?.({ agentRunState: 'Busy', trackedConversationId: 'conv-1' });
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');

    act(() => {
      emitAgentState?.({ agentRunState: 'Idle', trackedConversationId: 'conv-1' });
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Standby');
  });

  it('stays in Active Timer when Agent Run State becomes Idle if autoHideWhenIdle is disabled', async () => {
    let emitAgentState: ((evt: AgentStateEvent) => void) | null = null;
    const client = makeStubClient({
      getState: vi.fn(async () => ({
        ...(await makeStubClient().getState()),
        settings: { autoHideWhenIdle: false },
      })),
      subscribeAgentState: vi.fn((_eventsUrl, onChange) => {
        emitAgentState = onChange;
        return () => {};
      }),
    });

    render(<VibikApp client={client} />);
    await waitFor(() => {
      expect(screen.getByTestId('standby-screen')).toBeInTheDocument();
    });

    vi.useFakeTimers();

    act(() => {
      emitAgentState?.({ agentRunState: 'Busy', trackedConversationId: 'conv-1' });
    });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');

    act(() => {
      emitAgentState?.({ agentRunState: 'Idle', trackedConversationId: 'conv-1' });
    });
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');
  });

  it('stays in Active Timer if Agent Run State becomes Idle mid-solve, enters Post-Solve on stop, and returns to Standby after postSolveDelayMs (2500ms)', async () => {
    let emitAgentState: ((evt: AgentStateEvent) => void) | null = null;
    const client = makeStubClient({
      subscribeAgentState: vi.fn((_eventsUrl, onChange) => {
        emitAgentState = onChange;
        return () => {};
      }),
    });

    render(<VibikApp client={client} />);
    await waitFor(() => {
      expect(screen.getByTestId('standby-screen')).toBeInTheDocument();
    });

    vi.useFakeTimers();

    act(() => {
      emitAgentState?.({ agentRunState: 'Busy', trackedConversationId: 'conv-1' });
    });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');

    // Start solve with Spacebar hold
    act(() => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      vi.advanceTimersByTime(300);
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
    });
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Running');

    // Agent finishes while Running -> stays in Active Timer
    act(() => {
      emitAgentState?.({ agentRunState: 'Idle', trackedConversationId: 'conv-1' });
    });
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Running');

    // Stop solve -> enters Post-Solve and stays visible for 2500 ms
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Enter', code: 'Enter' });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Post-Solve');

    act(() => {
      vi.advanceTimersByTime(2499);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Standby');
  });

  it('transitions immediately to Standby on Solve stop when postSolveDelayMs is 0 and Agent Run State is Idle', async () => {
    let emitAgentState: ((evt: AgentStateEvent) => void) | null = null;
    const client = makeStubClient({
      getState: vi.fn(async () => ({
        ...(await makeStubClient().getState()),
        settings: { postSolveDelayMs: 0 },
      })),
      subscribeAgentState: vi.fn((_eventsUrl, onChange) => {
        emitAgentState = onChange;
        return () => {};
      }),
    });

    render(<VibikApp client={client} />);
    await waitFor(() => {
      expect(screen.getByTestId('standby-screen')).toBeInTheDocument();
    });

    vi.useFakeTimers();

    act(() => {
      emitAgentState?.({ agentRunState: 'Busy', trackedConversationId: 'conv-1' });
    });
    act(() => {
      vi.advanceTimersByTime(2000);
    });

    act(() => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      vi.advanceTimersByTime(300);
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
    });
    act(() => {
      emitAgentState?.({ agentRunState: 'Idle', trackedConversationId: 'conv-1' });
    });

    await act(async () => {
      fireEvent.keyDown(window, { key: 'Enter', code: 'Enter' });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Standby');
  });

  it('pauses Post-Solve auto-hide countdown while hovering the panel and resumes remaining time on unhover', async () => {
    let emitAgentState: ((evt: AgentStateEvent) => void) | null = null;
    const client = makeStubClient({
      subscribeAgentState: vi.fn((_eventsUrl, onChange) => {
        emitAgentState = onChange;
        return () => {};
      }),
    });

    render(<VibikApp client={client} />);
    await waitFor(() => {
      expect(screen.getByTestId('standby-screen')).toBeInTheDocument();
    });

    vi.useFakeTimers();

    act(() => {
      emitAgentState?.({ agentRunState: 'Busy', trackedConversationId: 'conv-1' });
    });
    act(() => {
      vi.advanceTimersByTime(2000);
    });

    // Start solve, agent becomes Idle mid-solve, then stop solve
    act(() => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      vi.advanceTimersByTime(300);
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
    });
    act(() => {
      emitAgentState?.({ agentRunState: 'Idle', trackedConversationId: 'conv-1' });
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Enter', code: 'Enter' });
      await Promise.resolve();
      await Promise.resolve();
    });

    // Advance 1000 ms of 2500 ms Post-Solve window -> 1500 ms remaining
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');

    const panel = screen.getByTestId('vibik-panel');
    act(() => {
      fireEvent.mouseEnter(panel);
    });

    // Even after 10 seconds hovered, panel stays in Active Timer
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Post-Solve');

    // Unhover -> remaining 1500 ms resumes
    act(() => {
      fireEvent.mouseLeave(panel);
    });
    act(() => {
      vi.advanceTimersByTime(1499);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Standby');
  });

  it('pauses Post-Solve auto-hide countdown while interacting with panel controls and resumes when interaction ends', async () => {
    let emitAgentState: ((evt: AgentStateEvent) => void) | null = null;
    const client = makeStubClient({
      subscribeAgentState: vi.fn((_eventsUrl, onChange) => {
        emitAgentState = onChange;
        return () => {};
      }),
    });

    render(<VibikApp client={client} />);
    await waitFor(() => {
      expect(screen.getByTestId('standby-screen')).toBeInTheDocument();
    });

    vi.useFakeTimers();

    act(() => {
      emitAgentState?.({ agentRunState: 'Busy', trackedConversationId: 'conv-1' });
    });
    act(() => {
      vi.advanceTimersByTime(2000);
    });

    act(() => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      vi.advanceTimersByTime(300);
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
    });
    act(() => {
      emitAgentState?.({ agentRunState: 'Idle', trackedConversationId: 'conv-1' });
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Enter', code: 'Enter' });
      await Promise.resolve();
      await Promise.resolve();
    });

    const plus2Btn = screen.getByTestId('latest-plus2-btn');
    act(() => {
      fireEvent.focus(plus2Btn);
    });
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');

    act(() => {
      fireEvent.blur(plus2Btn);
    });
    act(() => {
      vi.advanceTimersByTime(2499);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Standby');
  });

  it('keeps Panel Mode in Active Timer, shows fresh Scramble, and allows immediate next Solve via Spacebar when stopping a Solve while Agent Run State is Busy', async () => {
    let emitAgentState: ((evt: AgentStateEvent) => void) | null = null;
    const client = makeStubClient({
      subscribeAgentState: vi.fn((_eventsUrl, onChange) => {
        emitAgentState = onChange;
        return () => {};
      }),
    });

    render(<VibikApp client={client} />);
    await waitFor(() => {
      expect(screen.getByTestId('standby-screen')).toBeInTheDocument();
    });

    vi.useFakeTimers();

    act(() => {
      emitAgentState?.({ agentRunState: 'Busy', trackedConversationId: 'conv-1' });
    });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');

    // First Solve while Busy
    act(() => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      vi.advanceTimersByTime(300);
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
    });
    act(() => {
      vi.advanceTimersByTime(1100);
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Enter', code: 'Enter' });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');
    expect(screen.getByTestId('scramble-text')).toHaveTextContent("L2 B2 U' R2 D F2 R' U2 L");

    // Advance past postSolveDelayMs while still Busy -> stays in Active Timer and settles to Idle
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Idle');

    // Immediately ready for next Solve via Spacebar hold
    act(() => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      vi.advanceTimersByTime(300);
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
    });
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Running');

    // Stop second Solve while Busy and immediately start third Solve from Post-Solve without waiting
    await act(async () => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Post-Solve');

    act(() => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      vi.advanceTimersByTime(300);
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
    });
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Running');
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');
  });

  it('auto-shows after autoShowDelayMs when initial state loads with Agent Run State Busy', async () => {
    const client = makeStubClient({
      getState: vi.fn(async () => ({
        ...(await makeStubClient().getState()),
        agentRunState: 'Busy' as const,
        settings: { autoShowDelayMs: 1500 },
      })),
    });

    vi.useFakeTimers();
    render(<VibikApp client={client} />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Standby');
    expect(screen.getByTestId('agent-run-state')).toHaveTextContent('Busy');

    act(() => {
      vi.advanceTimersByTime(1499);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Standby');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');
  });

  it('connects EventSource to eventsUrl in createVibikClient().subscribeAgentState', () => {
    const listeners = new Map<string, (ev: MessageEvent) => void>();
    const closeMock = vi.fn();
    let constructedUrl = '';

    class StubEventSource {
      constructor(url: string) {
        constructedUrl = url;
      }
      addEventListener(type: string, cb: (ev: MessageEvent) => void) {
        listeners.set(type, cb);
      }
      close() {
        closeMock();
      }
    }

    vi.stubGlobal('EventSource', StubEventSource);
    try {
      const client = createVibikClient();
      const received: AgentStateEvent[] = [];
      const unsubscribe = client.subscribeAgentState('http://127.0.0.1:9999/api/events', (evt) => {
        received.push(evt);
      });

      expect(constructedUrl).toBe('http://127.0.0.1:9999/api/events');
      listeners.get('agent-state')?.(
        new MessageEvent('agent-state', {
          data: JSON.stringify({ agentRunState: 'Busy', trackedConversationId: 'conv-es' }),
        }),
      );
      expect(received).toEqual([{ agentRunState: 'Busy', trackedConversationId: 'conv-es' }]);

      unsubscribe();
      expect(closeMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('opens Settings drawer from header, persists setting changes, pauses Post-Solve auto-hide while open, and immediately updates Panel Mode behavior', async () => {
    let emitAgentState: ((evt: AgentStateEvent) => void) | null = null;
    const client = makeStubClient({
      subscribeAgentState: vi.fn((_eventsUrl, onChange) => {
        emitAgentState = onChange;
        return () => {};
      }),
    });
    const updateSettingsSpy = vi.spyOn(client, 'updateSettings');

    render(<VibikApp client={client} />);
    await waitFor(() => {
      expect(screen.getByTestId('standby-screen')).toBeInTheDocument();
    });

    vi.useFakeTimers();

    // Open Settings from Standby header
    const settingsBtn = screen.getByTestId('settings-toggle-btn');
    expect(settingsBtn).toHaveAttribute('aria-expanded', 'false');
    act(() => {
      fireEvent.click(settingsBtn);
    });
    expect(settingsBtn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('settings-drawer')).toBeInTheDocument();

    // Switch showMode to manual and set postSolveDelayMs to 0s
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/auto-show mode/i), {
        target: { value: 'manual' },
      });
      await Promise.resolve();
    });
    expect(updateSettingsSpy).toHaveBeenCalledWith({ showMode: 'manual' });

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/post-solve delay/i), {
        target: { value: '0' },
      });
      await Promise.resolve();
    });
    expect(updateSettingsSpy).toHaveBeenCalledWith({ postSolveDelayMs: 0 });

    // Close Settings -> Agent becomes Busy, manual mode prevents auto-show
    act(() => {
      fireEvent.click(settingsBtn);
    });
    expect(screen.queryByTestId('settings-drawer')).not.toBeInTheDocument();

    act(() => {
      emitAgentState?.({ agentRunState: 'Busy', trackedConversationId: 'conv-1' });
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Standby');

    // Switch back to auto mode and autoShowDelayMs = 1s while Agent is Busy -> auto-shows after 1000ms
    act(() => {
      fireEvent.click(screen.getByTestId('settings-toggle-btn'));
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/auto-show delay/i), {
        target: { value: '1' },
      });
      fireEvent.change(screen.getByLabelText(/auto-show mode/i), {
        target: { value: 'auto' },
      });
      await Promise.resolve();
    });
    act(() => {
      fireEvent.click(screen.getByTestId('settings-toggle-btn'));
    });

    act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Standby');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');

    // Configure postSolveDelayMs = 2s, start a Solve, Agent goes Idle mid-solve, stop Solve, and verify Settings drawer pauses Post-Solve auto-hide
    act(() => {
      fireEvent.click(screen.getByTestId('settings-toggle-btn'));
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/post-solve delay/i), {
        target: { value: '2' },
      });
      await Promise.resolve();
    });
    act(() => {
      fireEvent.click(screen.getByTestId('settings-toggle-btn'));
    });

    act(() => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      vi.advanceTimersByTime(300);
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
    });
    act(() => {
      emitAgentState?.({ agentRunState: 'Idle', trackedConversationId: 'conv-1' });
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Enter', code: 'Enter' });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Post-Solve');

    // Open Settings during Post-Solve -> pauses auto-hide even past 2000ms
    act(() => {
      fireEvent.click(screen.getByTestId('settings-toggle-btn'));
    });
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');

    // Toggle Auto-hide when idle off & back on, then set postSolveDelayMs to 0s and close Settings -> immediately transitions to Standby
    await act(async () => {
      fireEvent.click(screen.getByLabelText(/auto-hide when idle/i));
      await Promise.resolve();
    });
    expect(updateSettingsSpy).toHaveBeenCalledWith({ autoHideWhenIdle: false });
    await act(async () => {
      fireEvent.click(screen.getByLabelText(/auto-hide when idle/i));
      await Promise.resolve();
    });
    expect(updateSettingsSpy).toHaveBeenCalledWith({ autoHideWhenIdle: true });

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/post-solve delay/i), {
        target: { value: '0' },
      });
      await Promise.resolve();
    });
    act(() => {
      fireEvent.click(screen.getByTestId('settings-toggle-btn'));
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Standby');
  });

  it('supports WCA 15s inspection countdown when enabled, keeps Active Timer if Agent becomes Idle mid-inspection, and records a clean Solve when started under 15s', async () => {
    let emitAgentState: ((evt: AgentStateEvent) => void) | null = null;
    const client = makeStubClient({
      subscribeAgentState: vi.fn((_eventsUrl, onChange) => {
        emitAgentState = onChange;
        return () => {};
      }),
    });

    render(<VibikApp client={client} />);
    await waitFor(() => {
      expect(screen.getByTestId('standby-screen')).toBeInTheDocument();
    });

    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:20:00.000Z'));

    // Enable WCA 15s inspection in Settings
    act(() => {
      fireEvent.click(screen.getByTestId('settings-toggle-btn'));
    });
    await act(async () => {
      fireEvent.click(screen.getByLabelText(/wca 15s inspection/i));
      await Promise.resolve();
    });
    expect(client.updateSettings).toHaveBeenCalledWith({ inspectionEnabled: true });
    act(() => {
      fireEvent.click(screen.getByTestId('settings-toggle-btn'));
    });

    // Agent becomes Busy -> auto-show Active Timer
    act(() => {
      emitAgentState?.({ agentRunState: 'Busy', trackedConversationId: 'conv-1' });
    });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');

    // Short Spacebar press + release from Idle enters Inspecting at 15s
    act(() => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      vi.advanceTimersByTime(50);
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
    });
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Inspecting');
    expect(screen.getByTestId('timer-display')).toHaveTextContent('15');

    // Agent goes Idle mid-inspection -> panel MUST remain in Active Timer
    act(() => {
      emitAgentState?.({ agentRunState: 'Idle', trackedConversationId: 'conv-1' });
    });
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Inspecting');
    expect(screen.getByTestId('timer-display')).toHaveTextContent('10');

    // Short tap during Inspecting does NOT start Running
    act(() => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      vi.advanceTimersByTime(150);
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
    });
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Inspecting');

    // Hold >= 300ms and release (< 15s total) starts Running
    act(() => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByTestId('timer-surface')).toHaveAttribute('data-hold-phase', 'ready');
    act(() => {
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
    });
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Running');

    act(() => {
      vi.advanceTimersByTime(2150);
    });

    await act(async () => {
      fireEvent.keyDown(window, { key: 'Enter', code: 'Enter' });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(client.recordSolve).toHaveBeenCalledWith({
      scramble: "R U R' U' F2 L D' B2 R2 U",
      durationMs: 2150,
    });
    expect(screen.getByTestId('timer-display')).toHaveTextContent('2.15');
  });

  it('applies automatic +2 penalty for 15-17s inspection overrun and DNF past 17s', async () => {
    const client = makeStubClient({
      getState: vi.fn(async () => ({
        ...(await makeStubClient().getState()),
        settings: { inspectionEnabled: true },
      })),
    });

    await renderActiveTimer(client);

    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:30:00.000Z'));

    // First inspection: overrun to 15.5s -> +2 penalty
    act(() => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
    });
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Inspecting');

    act(() => {
      vi.advanceTimersByTime(15200);
    });
    expect(screen.getByTestId('timer-display')).toHaveTextContent('+2');

    act(() => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      vi.advanceTimersByTime(300);
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
    });
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Running');

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(client.recordSolve).toHaveBeenNthCalledWith(1, {
      scramble: "R U R' U' F2 L D' B2 R2 U",
      durationMs: 3000,
      penalty: '+2',
    });
    expect(screen.getByTestId('timer-display')).toHaveTextContent('5.00+');

    // Second inspection from Post-Solve: overrun past 17s -> DNF penalty
    act(() => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
    });
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Inspecting');

    act(() => {
      vi.advanceTimersByTime(17000);
    });
    expect(screen.getByTestId('timer-display')).toHaveTextContent('DNF');

    act(() => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      vi.advanceTimersByTime(300);
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
    });
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Running');

    act(() => {
      vi.advanceTimersByTime(2500);
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Enter', code: 'Enter' });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(client.recordSolve).toHaveBeenNthCalledWith(2, {
      scramble: "L2 B2 U' R2 D F2 R' U2 L",
      durationMs: 2500,
      penalty: 'DNF',
    });
    expect(screen.getByTestId('timer-display')).toHaveTextContent('DNF');
  });

  it('keeps Panel Mode in Active Timer after Post-Solve settles when autoHideWhenIdle is false', async () => {
    let emitAgentState: ((evt: AgentStateEvent) => void) | null = null;
    const client = makeStubClient({
      getState: vi.fn(async () => ({
        ...(await makeStubClient().getState()),
        settings: { autoHideWhenIdle: false, postSolveDelayMs: 1000 },
      })),
      subscribeAgentState: vi.fn((_eventsUrl, onChange) => {
        emitAgentState = onChange;
        return () => {};
      }),
    });

    render(<VibikApp client={client} />);
    await waitFor(() => {
      expect(screen.getByTestId('standby-screen')).toBeInTheDocument();
    });

    vi.useFakeTimers();

    act(() => {
      emitAgentState?.({ agentRunState: 'Busy', trackedConversationId: 'conv-1' });
    });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');

    // Start solve, agent becomes Idle mid-solve, then stop solve -> Post-Solve
    act(() => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      vi.advanceTimersByTime(300);
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
    });
    act(() => {
      emitAgentState?.({ agentRunState: 'Idle', trackedConversationId: 'conv-1' });
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Enter', code: 'Enter' });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Post-Solve');

    // Advance past postSolveDelayMs -> settles to Idle, stays in Active Timer
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Idle');
  });

  it('keeps Panel Mode in Active Timer when deleting the latest Solve in Post-Solve while hovered, then transitions to Standby on unhover', async () => {
    let emitAgentState: ((evt: AgentStateEvent) => void) | null = null;
    const client = makeStubClient({
      subscribeAgentState: vi.fn((_eventsUrl, onChange) => {
        emitAgentState = onChange;
        return () => {};
      }),
    });

    render(<VibikApp client={client} />);
    await waitFor(() => {
      expect(screen.getByTestId('standby-screen')).toBeInTheDocument();
    });

    vi.useFakeTimers();

    act(() => {
      emitAgentState?.({ agentRunState: 'Busy', trackedConversationId: 'conv-1' });
    });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');

    // Start solve, agent becomes Idle mid-solve, stop solve -> Post-Solve
    act(() => {
      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      vi.advanceTimersByTime(300);
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
    });
    act(() => {
      emitAgentState?.({ agentRunState: 'Idle', trackedConversationId: 'conv-1' });
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Enter', code: 'Enter' });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Post-Solve');

    // Hover over panel and delete the latest Solve while hovered
    const panel = screen.getByTestId('vibik-panel');
    act(() => {
      fireEvent.mouseEnter(panel);
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('latest-delete-btn'));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(client.deleteSolve).toHaveBeenCalledWith('solve-1');
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Idle');
    expect(screen.getByTestId('timer-display')).toHaveTextContent('0.00');

    // Stays in Active Timer while still hovered
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');

    // Unhover -> now transitions to Standby
    act(() => {
      fireEvent.mouseLeave(panel);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Standby');
  });

  it('closes an open Session create/rename form when starting inspection or starting the timer', async () => {
    const client = makeStubClient({
      getState: vi.fn(async () => ({
        ...(await makeStubClient().getState()),
        settings: { inspectionEnabled: true },
      })),
    });
    await renderActiveTimer(client);

    // Open New Session form and start inspection -> form closes
    fireEvent.click(screen.getByRole('button', { name: /new session/i }));
    expect(screen.getByRole('textbox', { name: /session name/i })).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('timer-toggle-btn'));
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Inspecting');
    expect(screen.queryByRole('textbox', { name: /session name/i })).not.toBeInTheDocument();

    // Cancel inspection, open Rename Session form, and start timer directly -> form closes
    fireEvent.click(screen.getByTestId('cancel-inspection-btn'));
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Idle');

    fireEvent.click(screen.getByRole('button', { name: /rename session/i }));
    expect(screen.getByRole('textbox', { name: /rename session/i })).toBeInTheDocument();

    // Start inspection then immediately start timer
    fireEvent.click(screen.getByTestId('timer-toggle-btn'));
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Inspecting');
    fireEvent.click(screen.getByTestId('timer-toggle-btn'));
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Running');
    expect(screen.queryByRole('textbox', { name: /rename session/i })).not.toBeInTheDocument();
  });

  it('passes window.sidecar.conversationId as a query parameter when calling getState', async () => {
    const originalSidecar = window.sidecar;
    const sidecarFetch = vi.fn(async () =>
      new Response(JSON.stringify(await makeStubClient().getState()), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    window.sidecar = {
      conversationId: 'conv-pane/1',
      fetch: sidecarFetch,
    };

    try {
      const client = createVibikClient();
      await client.getState();
      expect(sidecarFetch).toHaveBeenCalledWith('/api/state?conversationId=conv-pane%2F1', undefined);
    } finally {
      window.sidecar = originalSidecar;
    }
  });
});
