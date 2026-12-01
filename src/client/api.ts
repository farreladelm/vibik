import type {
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

export interface VibikClient {
  getState: () => Promise<VibikStateResponse>;
  switchPuzzleType: (puzzleType: PuzzleType) => Promise<VibikStateResponse>;
  requestScramble: (puzzleType?: PuzzleType) => Promise<ScrambleResponse>;
  recordSolve: (input: RecordSolveRequest) => Promise<RecordSolveResponse>;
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
 * Creates the typed Vibik client using `window.sidecar.fetch` when available, falling back to `fetch`.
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
  };
}
