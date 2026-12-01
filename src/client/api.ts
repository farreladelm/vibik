import type {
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
 * Creates the typed Vibik client using `window.sidecar.fetch` when available, falling back to `fetch`.
 */
export function createVibikClient(): VibikClient {
  return {
    getState: () => requestJson<VibikStateResponse>('/api/state'),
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
        `/api/sessions/${encodeURIComponent(id)}`,
        jsonInit('PATCH', input),
      ),
    deleteSession: (id) =>
      requestJson<DeleteSessionResponse>(`/api/sessions/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
    activateSession: (id) =>
      requestJson<VibikStateResponse>(`/api/sessions/${encodeURIComponent(id)}/activate`, {
        method: 'POST',
      }),
    updateSolvePenalty: (id, penalty) =>
      requestJson<UpdateSolvePenaltyResponse>(
        `/api/solves/${encodeURIComponent(id)}`,
        jsonInit('PATCH', { penalty }),
      ),
    deleteSolve: (id) =>
      requestJson<DeleteSolveResponse>(`/api/solves/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
  };
}
