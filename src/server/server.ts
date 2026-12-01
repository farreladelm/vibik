import { existsSync, readFileSync, statSync } from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, relative, resolve } from 'node:path';
import { computeSessionStats } from '../shared/stats.js';
import {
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
  type ScrambleRequest,
  type ScrambleResponse,
  type SwitchPuzzleTypeRequest,
  type UpdateSolvePenaltyRequest,
  type UpdateSolvePenaltyResponse,
  type VibikStateResponse,
} from '../shared/types.js';
import { generateScramble, isSupportedPuzzleType } from './scramble.js';
import { VibikStore, writeJsonAtomic } from './store.js';

const MAX_BODY_BYTES = 64 * 1024;
const VALID_PENALTIES = new Set<Penalty>(['none', '+2', 'DNF']);
const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function resolveSafeStaticFile(staticDir: string, pathname: string): string | null {
  const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const root = resolve(staticDir);
  const candidate = resolve(root, relPath);
  const rel = relative(root, candidate);
  if (rel.startsWith('..') || rel.includes(':')) {
    return null;
  }
  if (!existsSync(candidate) || !statSync(candidate).isFile()) {
    return null;
  }
  return candidate;
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new Error('Payload too large');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

export interface VibikServerOptions {
  dataDir: string;
  port?: number;
  host?: string;
  staticDir?: string;
}

export interface VibikServer {
  start: () => Promise<{ url: string; port: number }>;
  close: () => Promise<void>;
  getUrl: () => string | null;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/**
 * Creates the local Node.js sidecar HTTP server for Vibik.
 */
export function createVibikServer(options: VibikServerOptions): VibikServer {
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 0;
  const store = new VibikStore(options.dataDir);
  let currentScramble = generateScramble(store.getSnapshot().activeSession.puzzleType);
  let boundUrl: string | null = null;

  const buildStateResponse = (): VibikStateResponse => {
    const snapshot = store.getSnapshot();
    return {
      activeSession: snapshot.activeSession,
      sessions: snapshot.sessions,
      solves: snapshot.solves,
      currentScramble,
      agentRunState: 'Idle',
      stats: computeSessionStats(snapshot.solves),
    };
  };

  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', boundUrl ?? 'http://127.0.0.1');

    if (method === 'GET' && url.pathname === '/api/state') {
      sendJson(res, 200, buildStateResponse());
      return;
    }

    if (method === 'POST' && url.pathname === '/api/puzzle-type') {
      let body: SwitchPuzzleTypeRequest;
      try {
        body = (await readJsonBody(req)) as SwitchPuzzleTypeRequest;
      } catch {
        sendJson(res, 400, { error: 'Invalid JSON body' });
        return;
      }

      if (!body || !isSupportedPuzzleType(body.puzzleType)) {
        sendJson(res, 400, { error: 'Unsupported puzzle type' });
        return;
      }

      const snapshot = store.switchPuzzleType(body.puzzleType);
      currentScramble = generateScramble(snapshot.activeSession.puzzleType);
      sendJson(res, 200, buildStateResponse());
      return;
    }

    if (method === 'POST' && url.pathname === '/api/sessions') {
      let body: CreateSessionRequest;
      try {
        body = (await readJsonBody(req)) as CreateSessionRequest;
      } catch {
        sendJson(res, 400, { error: 'Invalid JSON body' });
        return;
      }

      if (
        !body ||
        typeof body.name !== 'string' ||
        body.name.trim().length === 0 ||
        !isSupportedPuzzleType(body.puzzleType)
      ) {
        sendJson(res, 400, { error: 'Invalid session payload' });
        return;
      }

      const activate = body.activate === true;
      const session = store.createSession({
        name: body.name,
        puzzleType: body.puzzleType,
        activate,
      });
      if (activate) {
        currentScramble = generateScramble(session.puzzleType);
      }
      const payload: CreateSessionResponse = {
        ...buildStateResponse(),
        session,
      };
      sendJson(res, 201, payload);
      return;
    }

    const activateSessionMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/activate$/);
    if (method === 'POST' && activateSessionMatch) {
      const sessionId = decodeURIComponent(activateSessionMatch[1]);
      const session = store.activateSession(sessionId);
      if (!session) {
        sendJson(res, 404, { error: 'Session not found' });
        return;
      }
      currentScramble = generateScramble(session.puzzleType);
      sendJson(res, 200, buildStateResponse());
      return;
    }

    const sessionIdMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)$/);
    if (sessionIdMatch && method === 'PATCH') {
      const sessionId = decodeURIComponent(sessionIdMatch[1]);
      let body: RenameSessionRequest;
      try {
        body = (await readJsonBody(req)) as RenameSessionRequest;
      } catch {
        sendJson(res, 400, { error: 'Invalid JSON body' });
        return;
      }
      if (!body || typeof body.name !== 'string' || body.name.trim().length === 0) {
        sendJson(res, 400, { error: 'Session name must be non-empty' });
        return;
      }
      const session = store.renameSession(sessionId, body.name);
      if (!session) {
        sendJson(res, 404, { error: 'Session not found' });
        return;
      }
      const payload: RenameSessionResponse = {
        ...buildStateResponse(),
        session,
      };
      sendJson(res, 200, payload);
      return;
    }

    if (sessionIdMatch && method === 'DELETE') {
      const sessionId = decodeURIComponent(sessionIdMatch[1]);
      const result = store.deleteSession(sessionId);
      if (result.status === 'not_found') {
        sendJson(res, 404, { error: 'Session not found' });
        return;
      }
      if (result.status === 'last_for_puzzle_type') {
        sendJson(res, 409, { error: 'Cannot delete the last remaining Session for a Puzzle Type' });
        return;
      }
      if (result.activeSessionChanged) {
        currentScramble = generateScramble(store.getSnapshot().activeSession.puzzleType);
      }
      const payload: DeleteSessionResponse = {
        ...buildStateResponse(),
        deletedId: result.deletedId,
      };
      sendJson(res, 200, payload);
      return;
    }

    if (method === 'POST' && url.pathname === '/api/scramble') {
      let body: ScrambleRequest;
      try {
        body = (await readJsonBody(req)) as ScrambleRequest;
      } catch {
        sendJson(res, 400, { error: 'Invalid JSON body' });
        return;
      }

      const activePuzzleType = store.getSnapshot().activeSession.puzzleType;
      let targetPuzzleType: PuzzleType = activePuzzleType;
      if (body && body.puzzleType !== undefined) {
        if (!isSupportedPuzzleType(body.puzzleType)) {
          sendJson(res, 400, { error: 'Unsupported puzzle type' });
          return;
        }
        targetPuzzleType = body.puzzleType;
      }

      const scramble = generateScramble(targetPuzzleType);
      if (targetPuzzleType === activePuzzleType) {
        currentScramble = scramble;
      }
      const payload: ScrambleResponse = {
        puzzleType: targetPuzzleType,
        scramble,
      };
      sendJson(res, 200, payload);
      return;
    }

    if (method === 'POST' && url.pathname === '/api/solves') {
      let body: RecordSolveRequest;
      try {
        body = (await readJsonBody(req)) as RecordSolveRequest;
      } catch {
        sendJson(res, 400, { error: 'Invalid JSON body' });
        return;
      }

      if (
        !body ||
        typeof body.scramble !== 'string' ||
        body.scramble.trim().length === 0 ||
        typeof body.durationMs !== 'number' ||
        !Number.isFinite(body.durationMs) ||
        body.durationMs < 0
      ) {
        sendJson(res, 400, { error: 'Invalid solve payload' });
        return;
      }

      const penalty: Penalty =
        body.penalty && VALID_PENALTIES.has(body.penalty) ? body.penalty : 'none';

      const solve = store.recordSolve({
        scramble: body.scramble.trim(),
        durationMs: Math.round(body.durationMs),
        penalty,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
      });

      const snapshot = store.getSnapshot();
      currentScramble = generateScramble(snapshot.activeSession.puzzleType);
      const payload: RecordSolveResponse = {
        solve,
        nextScramble: currentScramble,
        solves: snapshot.solves,
      };
      sendJson(res, 201, payload);
      return;
    }

    const solveIdMatch = url.pathname.match(/^\/api\/solves\/([^/]+)$/);
    if (solveIdMatch && method === 'PATCH') {
      const solveId = decodeURIComponent(solveIdMatch[1]);
      let body: UpdateSolvePenaltyRequest;
      try {
        body = (await readJsonBody(req)) as UpdateSolvePenaltyRequest;
      } catch {
        sendJson(res, 400, { error: 'Invalid JSON body' });
        return;
      }
      if (!body || !VALID_PENALTIES.has(body.penalty)) {
        sendJson(res, 400, { error: 'Invalid penalty' });
        return;
      }
      const solve = store.updateSolvePenalty(solveId, body.penalty);
      if (!solve) {
        sendJson(res, 404, { error: 'Solve not found' });
        return;
      }
      const payload: UpdateSolvePenaltyResponse = {
        solve,
        solves: store.getSnapshot().solves,
      };
      sendJson(res, 200, payload);
      return;
    }

    if (solveIdMatch && method === 'DELETE') {
      const solveId = decodeURIComponent(solveIdMatch[1]);
      const deleted = store.deleteSolve(solveId);
      if (!deleted) {
        sendJson(res, 404, { error: 'Solve not found' });
        return;
      }
      const payload: DeleteSolveResponse = {
        deletedId: solveId,
        solves: store.getSnapshot().solves,
      };
      sendJson(res, 200, payload);
      return;
    }

    if (method === 'GET' && url.pathname === '/preload.js') {
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end('// Standalone Vibik fallback: no-op when hosted outside Antigravity aux_pane.\n');
      return;
    }

    if (method === 'GET' && options.staticDir) {
      const filePath = resolveSafeStaticFile(options.staticDir, url.pathname);
      if (filePath) {
        const contentType = MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': contentType });
        res.end(readFileSync(filePath));
        return;
      }
    }

    sendJson(res, 404, { error: 'Not found' });
  };

  const server = http.createServer((req, res) => {
    void handleRequest(req, res);
  });

  return {
    async start() {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(requestedPort, host, () => {
          server.off('error', reject);
          resolve();
        });
      });
      const address = server.address();
      if (!address || typeof address === 'string') {
        throw new Error('Failed to resolve bound server address');
      }
      boundUrl = `http://${host}:${address.port}`;
      writeJsonAtomic(join(options.dataDir, 'runtime.json'), {
        url: boundUrl,
        port: address.port,
        pid: process.pid,
      });
      return { url: boundUrl, port: address.port };
    },

    async close() {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      boundUrl = null;
    },

    getUrl() {
      return boundUrl;
    },
  };
}
