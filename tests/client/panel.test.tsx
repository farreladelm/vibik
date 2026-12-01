// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createVibikClient, type AgentStateEvent, type VibikClient } from '../../src/client/api.js';
import { VibikApp } from '../../src/client/VibikApp.js';
import type {
  RecordSolveRequest,
  RecordSolveResponse,
  ScrambleResponse,
  VibikStateResponse,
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
    requestScramble: vi.fn(async (): Promise<ScrambleResponse> => ({
      puzzleType: '3x3',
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
