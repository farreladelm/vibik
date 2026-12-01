// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createVibikClient, type AgentStateEvent, type VibikClient } from '../../src/client/api.js';
import { VibikApp } from '../../src/client/VibikApp.js';
import {
  PUZZLE_TYPES,
  type PuzzleType,
  type RecordSolveRequest,
  type RecordSolveResponse,
  type ScrambleResponse,
  type VibikStateResponse,
} from '../../src/shared/types.js';

function makeStubClient(overrides?: Partial<VibikClient>): VibikClient {
  const initialState: VibikStateResponse = {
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
    solves: [],
    currentScramble: "R U R' U' F2 L D' B2 R2 U",
    agentRunState: 'Idle',
    eventsUrl: 'http://127.0.0.1:4317/api/events',
  };

  return {
    getState: vi.fn(async (): Promise<VibikStateResponse> => initialState),
    switchPuzzleType: vi.fn(async (puzzleType: PuzzleType): Promise<VibikStateResponse> => ({
      activeSession: {
        id: `session-${puzzleType}`,
        name: `${puzzleType} Default`,
        puzzleType,
        isDefault: true,
        createdAt: '2026-12-01T00:00:00.000Z',
      },
      sessions: initialState.sessions,
      solves: [],
      currentScramble: puzzleType === 'Skewb' ? "R' U B L' B R B' U'" : "F2 R' U2 F' R U'",
      agentRunState: 'Idle',
    })),
    requestScramble: vi.fn(async (puzzleType?: PuzzleType): Promise<ScrambleResponse> => ({
      puzzleType: puzzleType ?? '3x3',
      scramble: "D2 F' L2 U R2 B' D L F2",
    })),
    recordSolve: vi.fn(async (input: RecordSolveRequest): Promise<RecordSolveResponse> => ({
      solve: {
        id: 'solve-1',
        sessionId: 'session-1',
        puzzleType: '3x3',
        scramble: input.scramble,
        durationMs: input.durationMs,
        penalty: input.penalty ?? 'none',
        createdAt: '2026-12-01T00:01:00.000Z',
      },
      nextScramble: "L2 B2 U' R2 D F2 R' U2 L",
      solves: [
        {
          id: 'solve-1',
          sessionId: 'session-1',
          puzzleType: '3x3',
          scramble: input.scramble,
          durationMs: input.durationMs,
          penalty: input.penalty ?? 'none',
          createdAt: '2026-12-01T00:01:00.000Z',
        },
      ],
    })),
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

    const puzzleSelect = screen.getByTestId('puzzle-type-select');
    act(() => {
      fireEvent.focus(puzzleSelect);
    });
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByTestId('vibik-panel')).toHaveAttribute('data-panel-mode', 'Active Timer');

    act(() => {
      fireEvent.blur(puzzleSelect);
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
});
