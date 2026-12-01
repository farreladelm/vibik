export type PuzzleType = '3x3' | '2x2' | '4x4' | '3x3 OH' | 'Pyraminx' | 'Skewb';

export const PUZZLE_TYPES: readonly PuzzleType[] = [
  '3x3',
  '2x2',
  '4x4',
  '3x3 OH',
  'Pyraminx',
  'Skewb',
] as const;

export type Penalty = 'none' | '+2' | 'DNF';

export type TimerState = 'Idle' | 'Inspecting' | 'Running' | 'Post-Solve';

export type PanelMode = 'Active Timer' | 'Standby';

export type AgentRunState = 'Busy' | 'Idle';

export type ShowMode = 'auto' | 'manual';

export interface VibikSettings {
  showMode: ShowMode;
  autoShowDelayMs: number;
  postSolveDelayMs: number;
  autoHideWhenIdle: boolean;
  inspectionEnabled: boolean;
}

export const DEFAULT_VIBIK_SETTINGS: VibikSettings = {
  showMode: 'auto',
  autoShowDelayMs: 2000,
  postSolveDelayMs: 2500,
  autoHideWhenIdle: true,
  inspectionEnabled: false,
};

export interface Solve {
  id: string;
  sessionId: string;
  puzzleType: PuzzleType;
  scramble: string;
  durationMs: number;
  penalty: Penalty;
  createdAt: string;
}

export interface Session {
  id: string;
  name: string;
  puzzleType: PuzzleType;
  isDefault: boolean;
  createdAt: string;
}

export type StatValue =
  | { kind: 'empty' }
  | { kind: 'dnf' }
  | { kind: 'time'; ms: number };

export interface SessionStats {
  count: number;
  best: StatValue;
  ao5: StatValue;
  ao12: StatValue;
}

export interface VibikStateResponse {
  activeSession: Session;
  sessions: Session[];
  solves: Solve[];
  currentScramble: string;
  agentRunState: AgentRunState;
  eventsUrl?: string;
  settings?: Partial<VibikSettings>;
  stats?: SessionStats;
}

export interface ScrambleRequest {
  puzzleType?: PuzzleType;
}

export interface ScrambleResponse {
  puzzleType: PuzzleType;
  scramble: string;
}

export interface SwitchPuzzleTypeRequest {
  puzzleType: PuzzleType;
}

export interface RecordSolveRequest {
  scramble: string;
  durationMs: number;
  penalty?: Penalty;
  sessionId?: string;
}

export interface RecordSolveResponse {
  solve: Solve;
  nextScramble: string;
  solves: Solve[];
}

export interface CreateSessionRequest {
  name: string;
  puzzleType: PuzzleType;
  activate?: boolean;
}

export interface CreateSessionResponse extends VibikStateResponse {
  session: Session;
}

export interface RenameSessionRequest {
  name: string;
}

export interface RenameSessionResponse extends VibikStateResponse {
  session: Session;
}

export interface DeleteSessionResponse extends VibikStateResponse {
  deletedId: string;
}

export interface UpdateSolvePenaltyRequest {
  penalty: Penalty;
}

export interface UpdateSolvePenaltyResponse {
  solve: Solve;
  solves: Solve[];
}

export interface DeleteSolveResponse {
  deletedId: string;
  solves: Solve[];
}

export type UpdateSettingsRequest = Partial<VibikSettings>;

export interface UpdateSettingsResponse {
  settings: VibikSettings;
}
