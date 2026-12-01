// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createVibikClient, type AgentStateEvent, type VibikClient } from '../../src/client/api.js';
import { VibikApp } from '../../src/client/VibikApp.js';
import {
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
  type UpdateSolvePenaltyResponse,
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
    subscribeAgentState: vi.fn(() => () => {}),
    ...overrides,
  };
}

describe('Panel UI seam', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('displays the initial 3x3 Scramble and Idle timer without stealing focus', async () => {
    const client = makeStubClient();
    render(<VibikApp client={client} />);

    await waitFor(() => {
      expect(screen.getByTestId('scramble-text')).toHaveTextContent("R U R' U' F2 L D' B2 R2 U");
    });

    expect(screen.getByTestId('session-badge')).toHaveTextContent('3x3 Default');
    expect(screen.getByTestId('timer-display')).toHaveTextContent('0.00');
    expect(screen.getByTestId('timer-state')).toHaveTextContent('Idle');
    expect(document.activeElement).toBe(document.body);
  });

  it('requires holding Spacebar >= 300ms to become ready, starts on release, stops on any key, and records the Solve', async () => {
    const client = makeStubClient();
    render(<VibikApp client={client} />);

    await waitFor(() => {
      expect(screen.getByTestId('scramble-text')).toHaveTextContent("R U R' U' F2 L D' B2 R2 U");
    });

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
    render(<VibikApp client={client} />);

    await waitFor(() => {
      expect(screen.getByTestId('scramble-text')).toHaveTextContent("R U R' U' F2 L D' B2 R2 U");
    });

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
    render(<VibikApp client={client} />);

    await waitFor(() => {
      expect(screen.getByTestId('scramble-text')).toHaveTextContent("R U R' U' F2 L D' B2 R2 U");
    });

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
    render(<VibikApp client={client} />);

    await waitFor(() => {
      expect(screen.getByTestId('scramble-text')).toHaveTextContent("R U R' U' F2 L D' B2 R2 U");
    });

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
    render(<VibikApp client={client} />);

    await waitFor(() => {
      expect(screen.getByTestId('scramble-text')).toHaveTextContent("R U R' U' F2 L D' B2 R2 U");
    });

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
    render(<VibikApp client={client} />);

    await waitFor(() => {
      expect(screen.getByTestId('scramble-text')).toHaveTextContent("R U R' U' F2 L D' B2 R2 U");
    });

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
    render(<VibikApp client={client} />);

    await waitFor(() => {
      expect(screen.getByTestId('scramble-text')).toHaveTextContent("R U R' U' F2 L D' B2 R2 U");
    });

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
    render(<VibikApp client={client} />);

    await waitFor(() => {
      expect(screen.getByTestId('scramble-text')).toHaveTextContent("R U R' U' F2 L D' B2 R2 U");
    });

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

    render(<VibikApp client={client} />);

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

    render(<VibikApp client={client} />);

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
});
