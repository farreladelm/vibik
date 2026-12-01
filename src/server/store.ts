import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Penalty, PuzzleType, Session, Solve } from '../shared/types.js';

interface PersistedData {
  version: 1;
  activeSessionId: string;
  sessions: Session[];
  solves: Solve[];
}

export interface StoreSnapshot {
  activeSession: Session;
  sessions: Session[];
  solves: Solve[];
}

/**
 * Writes UTF-8 content to disk atomically via a temporary sibling file and rename.
 */
export function writeJsonAtomic(filePath: string, value: unknown): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tempPath = join(dir, `.${randomUUID()}.tmp`);
  writeFileSync(tempPath, JSON.stringify(value, null, 2), 'utf8');
  renameSync(tempPath, filePath);
}

function createDefaultSession(puzzleType: PuzzleType = '3x3'): Session {
  return {
    id: randomUUID(),
    name: `${puzzleType} Default`,
    puzzleType,
    isDefault: true,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Local JSON-backed store for Sessions and Solves under `${PLUGIN_DATA}`.
 */
export class VibikStore {
  private readonly filePath: string;
  private data: PersistedData;

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.filePath = join(dataDir, 'store.json');
    this.data = this.loadOrInitialize();
  }

  private loadOrInitialize(): PersistedData {
    if (existsSync(this.filePath)) {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<PersistedData>;
      if (Array.isArray(parsed.sessions) && parsed.sessions.length > 0 && Array.isArray(parsed.solves)) {
        const activeSessionId =
          typeof parsed.activeSessionId === 'string' &&
          parsed.sessions.some((s) => s.id === parsed.activeSessionId)
            ? parsed.activeSessionId
            : parsed.sessions[0].id;
        return {
          version: 1,
          activeSessionId,
          sessions: parsed.sessions,
          solves: parsed.solves,
        };
      }
    }

    const defaultSession = createDefaultSession('3x3');
    const initial: PersistedData = {
      version: 1,
      activeSessionId: defaultSession.id,
      sessions: [defaultSession],
      solves: [],
    };
    writeJsonAtomic(this.filePath, initial);
    return initial;
  }

  /**
   * Returns the active Session, all Sessions, and Solves for the active Session.
   */
  getSnapshot(): StoreSnapshot {
    const activeSession =
      this.data.sessions.find((s) => s.id === this.data.activeSessionId) ?? this.data.sessions[0];
    const solves = this.data.solves.filter((s) => s.sessionId === activeSession.id);
    return {
      activeSession,
      sessions: [...this.data.sessions],
      solves,
    };
  }

  /**
   * Switches the active Session to the requested Puzzle Type, creating its default Session if needed.
   */
  switchPuzzleType(puzzleType: PuzzleType): StoreSnapshot {
    const current =
      this.data.sessions.find((s) => s.id === this.data.activeSessionId) ?? this.data.sessions[0];
    if (current.puzzleType === puzzleType) {
      return this.getSnapshot();
    }

    let target =
      this.data.sessions.find((s) => s.puzzleType === puzzleType && s.isDefault) ??
      this.data.sessions.find((s) => s.puzzleType === puzzleType);

    if (!target) {
      target = createDefaultSession(puzzleType);
      this.data.sessions.push(target);
    }

    this.data.activeSessionId = target.id;
    writeJsonAtomic(this.filePath, this.data);
    return this.getSnapshot();
  }

  /**
   * Appends a new Solve to the specified or active Session and persists atomically.
   */
  recordSolve(input: { scramble: string; durationMs: number; penalty?: Penalty; sessionId?: string }): Solve {
    const targetSession =
      (input.sessionId ? this.data.sessions.find((s) => s.id === input.sessionId) : undefined) ??
      this.data.sessions.find((s) => s.id === this.data.activeSessionId) ??
      this.data.sessions[0];

    const solve: Solve = {
      id: randomUUID(),
      sessionId: targetSession.id,
      puzzleType: targetSession.puzzleType,
      scramble: input.scramble,
      durationMs: input.durationMs,
      penalty: input.penalty ?? 'none',
      createdAt: new Date().toISOString(),
    };

    this.data.solves.push(solve);
    writeJsonAtomic(this.filePath, this.data);
    return solve;
  }
}
