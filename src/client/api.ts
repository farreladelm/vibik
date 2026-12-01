import type {
  AgentRunState,
  CreateSessionRequest,
  CreateSessionResponse,
  DeleteSessionResponse,
  DeleteSolveResponse,
  Penalty,
  PuzzleType,
  RecordSolveRequest,
  RecordSolveResponse,
  RenameSessionRequest,
  RenameSessionResponse,
  ScrambleResponse,
  UpdateSettingsRequest,
  UpdateSettingsResponse,
  UpdateSolvePenaltyResponse,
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
  createSession: (input: CreateSessionRequest) => Promise<CreateSessionResponse>;
  renameSession: (id: string, input: RenameSessionRequest) => Promise<RenameSessionResponse>;
  deleteSession: (id: string) => Promise<DeleteSessionResponse>;
  activateSession: (id: string) => Promise<VibikStateResponse>;
  updateSolvePenalty: (id: string, penalty: Penalty) => Promise<UpdateSolvePenaltyResponse>;
  deleteSolve: (id: string) => Promise<DeleteSolveResponse>;
  updateSettings: (partial: UpdateSettingsRequest) => Promise<UpdateSettingsResponse>;
  subscribeAgentState: (
    eventsUrl: string | undefined,
    onChange: (event: AgentStateEvent) => void,
  ) => () => void;
}

function isSidecarHost(): boolean {
  return typeof window !== 'undefined' && typeof window.sidecar?.fetch === 'function';
}

function getTransportFetch(): typeof fetch {
  if (isSidecarHost()) {
    return window.sidecar!.fetch!.bind(window.sidecar);
  }
  return fetch;
}

function buildResourcePath(collectionPath: string, id: string, suffix = ''): string {
  const encodedId = encodeURIComponent(id);
  if (isSidecarHost()) {
    return `${collectionPath}${suffix}?id=${encodedId}`;
  }
  return `${collectionPath}/${encodedId}${suffix}`;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const transportFetch = getTransportFetch();
  const res = await transportFetch(path, init);
  if (!res.ok) {
    let message = `Vibik API request failed (${res.status}) for ${path}`;
    try {
      const errBody = (await res.json()) as { error?: string };
      if (typeof errBody?.error === 'string' && errBody.error.length > 0) {
        message = errBody.error;
      }
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

function jsonInit(method: string, body?: unknown): RequestInit {
  return {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  };
}

/**
 * Creates the typed Vibik client using `window.sidecar.fetch` when available, falling back to `fetch`,
 * and subscribing to live Agent Run State events via EventSource.
 */
export function createVibikClient(): VibikClient {
  return {
    getState: () => {
      const conversationId =
        typeof window !== 'undefined' && typeof window.sidecar?.conversationId === 'string'
          ? window.sidecar.conversationId.trim()
          : '';
      const path = conversationId
        ? `/api/state?conversationId=${encodeURIComponent(conversationId)}`
        : '/api/state';
      return requestJson<VibikStateResponse>(path);
    },
    switchPuzzleType: (puzzleType) =>
      requestJson<VibikStateResponse>('/api/puzzle-type', jsonInit('POST', { puzzleType })),
    requestScramble: (puzzleType) =>
      requestJson<ScrambleResponse>(
        '/api/scramble',
        jsonInit('POST', puzzleType ? { puzzleType } : undefined),
      ),
    recordSolve: (input) => requestJson<RecordSolveResponse>('/api/solves', jsonInit('POST', input)),
    createSession: (input) =>
      requestJson<CreateSessionResponse>('/api/sessions', jsonInit('POST', input)),
    renameSession: (id, input) =>
      requestJson<RenameSessionResponse>(
        buildResourcePath('/api/sessions', id),
        jsonInit('PATCH', input),
      ),
    deleteSession: (id) =>
      requestJson<DeleteSessionResponse>(buildResourcePath('/api/sessions', id), {
        method: 'DELETE',
      }),
    activateSession: (id) =>
      requestJson<VibikStateResponse>(buildResourcePath('/api/sessions', id, '/activate'), {
        method: 'POST',
      }),
    updateSolvePenalty: (id, penalty) =>
      requestJson<UpdateSolvePenaltyResponse>(
        buildResourcePath('/api/solves', id),
        jsonInit('PATCH', { penalty }),
      ),
    deleteSolve: (id) =>
      requestJson<DeleteSolveResponse>(buildResourcePath('/api/solves', id), {
        method: 'DELETE',
      }),
    updateSettings: (partial) =>
      requestJson<UpdateSettingsResponse>('/api/settings', jsonInit('PATCH', partial)),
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
