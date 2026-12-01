import type {
  AgentRunState,
  PuzzleType,
  RecordSolveRequest,
  RecordSolveResponse,
  ScrambleResponse,
  VibikStateResponse,
} from '../shared/types.js';

declare global {
  interface Window {
    sidecar?: {
      conversationId?: string;
      fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
    };
  }
}

export interface AgentStateEvent {
  agentRunState: AgentRunState;
  trackedConversationId?: string | null;
}

export interface VibikClient {
  getState: () => Promise<VibikStateResponse>;
  switchPuzzleType: (puzzleType: PuzzleType) => Promise<VibikStateResponse>;
  requestScramble: (puzzleType?: PuzzleType) => Promise<ScrambleResponse>;
  recordSolve: (input: RecordSolveRequest) => Promise<RecordSolveResponse>;
  subscribeAgentState: (
    eventsUrl: string | undefined,
    onChange: (event: AgentStateEvent) => void,
  ) => () => void;
}

function getTransportFetch(): typeof fetch {
  if (typeof window !== 'undefined' && typeof window.sidecar?.fetch === 'function') {
    return window.sidecar.fetch.bind(window.sidecar);
  }
  return fetch;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const transportFetch = getTransportFetch();
  const res = await transportFetch(path, init);
  if (!res.ok) {
    throw new Error(`Vibik API request failed (${res.status}) for ${path}`);
  }
  return (await res.json()) as T;
}

/**
 * Creates the typed Vibik client using `window.sidecar.fetch` when available, falling back to `fetch`,
 * and subscribing to live Agent Run State events via EventSource.
 */
export function createVibikClient(): VibikClient {
  return {
    getState: () => requestJson<VibikStateResponse>('/api/state'),
    switchPuzzleType: (puzzleType) =>
      requestJson<VibikStateResponse>('/api/puzzle-type', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ puzzleType }),
      }),
    requestScramble: (puzzleType) =>
      requestJson<ScrambleResponse>('/api/scramble', {
        method: 'POST',
        ...(puzzleType
          ? {
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ puzzleType }),
            }
          : {}),
      }),
    recordSolve: (input) =>
      requestJson<RecordSolveResponse>('/api/solves', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      }),
    subscribeAgentState: (eventsUrl, onChange) => {
      if (typeof EventSource === 'undefined') {
        return () => {};
      }
      const source = new EventSource(eventsUrl ?? '/api/events');
      const handler = (event: MessageEvent) => {
        try {
          const parsed = JSON.parse(String(event.data)) as Partial<AgentStateEvent>;
          if (parsed.agentRunState === 'Busy' || parsed.agentRunState === 'Idle') {
            onChange({
              agentRunState: parsed.agentRunState,
              trackedConversationId: parsed.trackedConversationId ?? null,
            });
          }
        } catch {
          // Ignore malformed SSE payloads.
        }
      };
      source.addEventListener('agent-state', handler as EventListener);
      return () => {
        source.close();
      };
    },
  };
}
