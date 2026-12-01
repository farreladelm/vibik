import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  DEFAULT_VIBIK_SETTINGS,
  PUZZLE_TYPES,
  type Penalty,
  type PuzzleType,
  type Session,
  type Solve,
  type VibikSettings,
} from '../shared/types.js';

export const MAX_SETTING_DELAY_MS = 60_000;

interface PersistedData {
  version: 1;
  activeSessionId: string;
  sessions: Session[];
  solves: Solve[];
  settings: VibikSettings;
}

export interface StoreSnapshot {
  activeSession: Session;
  sessions: Session[];
  solves: Solve[];
  settings: VibikSettings;
}

export type DeleteSessionResult =
  | { status: 'not_found' }
  | { status: 'last_for_puzzle_type' }
  | { status: 'deleted'; deletedId: string; activeSessionChanged: boolean };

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

function isValidDelayMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_SETTING_DELAY_MS;
}

function normalizeStoredSettings(raw: unknown): { settings: VibikSettings; modified: boolean } {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Partial<Record<keyof VibikSettings, unknown>>)
    : null;
  let modified = input === null;

  const showMode =
    input?.showMode === 'auto' || input?.showMode === 'manual'
      ? input.showMode
      : ((modified = true), DEFAULT_VIBIK_SETTINGS.showMode);
  const autoShowDelayMs = isValidDelayMs(input?.autoShowDelayMs)
    ? Math.round(input.autoShowDelayMs)
    : ((modified = true), DEFAULT_VIBIK_SETTINGS.autoShowDelayMs);
  const postSolveDelayMs = isValidDelayMs(input?.postSolveDelayMs)
    ? Math.round(input.postSolveDelayMs)
    : ((modified = true), DEFAULT_VIBIK_SETTINGS.postSolveDelayMs);
  const autoHideWhenIdle =
    typeof input?.autoHideWhenIdle === 'boolean'
      ? input.autoHideWhenIdle
      : ((modified = true), DEFAULT_VIBIK_SETTINGS.autoHideWhenIdle);
  const inspectionEnabled =
    typeof input?.inspectionEnabled === 'boolean'
      ? input.inspectionEnabled
      : ((modified = true), DEFAULT_VIBIK_SETTINGS.inspectionEnabled);

  return {
    settings: {
      showMode,
      autoShowDelayMs,
      postSolveDelayMs,
      autoHideWhenIdle,
      inspectionEnabled,
    },
    modified,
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
        const sessions = [...parsed.sessions];
        let modified = false;

        for (const puzzleType of PUZZLE_TYPES) {
          if (!sessions.some((s) => s.puzzleType === puzzleType)) {
            sessions.push(createDefaultSession(puzzleType));
            modified = true;
          }
        }

        const activeSessionId =
          typeof parsed.activeSessionId === 'string' &&
          sessions.some((s) => s.id === parsed.activeSessionId)
            ? parsed.activeSessionId
            : sessions[0].id;

        if (activeSessionId !== parsed.activeSessionId) {
          modified = true;
        }

        const { settings, modified: settingsModified } = normalizeStoredSettings(parsed.settings);
        if (settingsModified) {
          modified = true;
        }

        const normalized: PersistedData = {
          version: 1,
          activeSessionId,
          sessions,
          solves: parsed.solves,
          settings,
        };
        if (modified) {
          writeJsonAtomic(this.filePath, normalized);
        }
        return normalized;
      }
    }

    const sessions = PUZZLE_TYPES.map((puzzleType) => createDefaultSession(puzzleType));
    const initial: PersistedData = {
      version: 1,
      activeSessionId: sessions[0].id,
      sessions,
      solves: [],
      settings: { ...DEFAULT_VIBIK_SETTINGS },
    };
    writeJsonAtomic(this.filePath, initial);
    return initial;
  }

  /**
   * Returns the active Session, all Sessions, Solves for the active Session, and persisted settings.
   */
  getSnapshot(): StoreSnapshot {
    const activeSession =
      this.data.sessions.find((s) => s.id === this.data.activeSessionId) ?? this.data.sessions[0];
    const solves = this.data.solves.filter((s) => s.sessionId === activeSession.id);
    return {
      activeSession,
      sessions: [...this.data.sessions],
      solves,
      settings: { ...this.data.settings },
    };
  }

  /**
   * Merges validated partial settings and persists atomically to store.json.
   */
  updateSettings(partial: Partial<VibikSettings>): VibikSettings {
    this.data.settings = {
      ...this.data.settings,
      ...partial,
    };
    writeJsonAtomic(this.filePath, this.data);
    return { ...this.data.settings };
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

  /**
   * Creates a new named Session for a Puzzle Type and optionally activates it.
   */
  createSession(input: { name: string; puzzleType: PuzzleType; activate?: boolean }): Session {
    const session: Session = {
      id: randomUUID(),
      name: input.name.trim(),
      puzzleType: input.puzzleType,
      isDefault: false,
      createdAt: new Date().toISOString(),
    };
    this.data.sessions.push(session);
    if (input.activate) {
      this.data.activeSessionId = session.id;
    }
    writeJsonAtomic(this.filePath, this.data);
    return session;
  }

  /**
   * Renames an existing Session by id, or returns null if not found.
   */
  renameSession(id: string, name: string): Session | null {
    const session = this.data.sessions.find((s) => s.id === id);
    if (!session) return null;
    session.name = name.trim();
    writeJsonAtomic(this.filePath, this.data);
    return session;
  }

  /**
   * Switches the active Session by id, or returns null if not found.
   */
  activateSession(id: string): Session | null {
    const session = this.data.sessions.find((s) => s.id === id);
    if (!session) return null;
    this.data.activeSessionId = session.id;
    writeJsonAtomic(this.filePath, this.data);
    return session;
  }

  /**
   * Deletes a Session and its Solves unless it is the last Session for its Puzzle Type.
   */
  deleteSession(id: string): DeleteSessionResult {
    const target = this.data.sessions.find((s) => s.id === id);
    if (!target) {
      return { status: 'not_found' };
    }

    const samePuzzleRemaining = this.data.sessions.filter(
      (s) => s.puzzleType === target.puzzleType && s.id !== id,
    );
    if (samePuzzleRemaining.length === 0) {
      return { status: 'last_for_puzzle_type' };
    }

    this.data.sessions = this.data.sessions.filter((s) => s.id !== id);
    this.data.solves = this.data.solves.filter((s) => s.sessionId !== id);

    let activeSessionChanged = false;
    if (this.data.activeSessionId === id) {
      const replacement =
        samePuzzleRemaining.find((s) => s.isDefault) ?? samePuzzleRemaining[0];
      this.data.activeSessionId = replacement.id;
      activeSessionChanged = true;
    }

    writeJsonAtomic(this.filePath, this.data);
    return { status: 'deleted', deletedId: id, activeSessionChanged };
  }

  /**
   * Updates the Penalty on an existing Solve by id, or returns null if not found.
   */
  updateSolvePenalty(id: string, penalty: Penalty): Solve | null {
    const solve = this.data.solves.find((s) => s.id === id);
    if (!solve) return null;
    solve.penalty = penalty;
    writeJsonAtomic(this.filePath, this.data);
    return solve;
  }

  /**
   * Deletes an existing Solve by id, returning true if deleted or false if not found.
   */
  deleteSolve(id: string): boolean {
    const idx = this.data.solves.findIndex((s) => s.id === id);
    if (idx === -1) return false;
    this.data.solves.splice(idx, 1);
    writeJsonAtomic(this.filePath, this.data);
    return true;
  }
}
