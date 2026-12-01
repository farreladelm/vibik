export type PuzzleType = '3x3' | '2x2' | '4x4' | '3x3 OH' | 'Pyraminx' | 'Skewb';

export const PUZZLE_TYPES: readonly PuzzleType[] = [
  '3x3',
  '2x2',
  '4x4',
  '3x3 OH',
  'Pyraminx',
  'Skewb',
];

export type Penalty = 'none' | '+2' | 'DNF';

export type TimerState = 'Idle' | 'Inspecting' | 'Running' | 'Post-Solve';

export type PanelMode = 'Active Timer' | 'Standby';

export type AgentRunState = 'Busy' | 'Idle';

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

export interface VibikStateResponse {
  activeSession: Session;
  sessions: Session[];
  solves: Solve[];
  currentScramble: string;
  agentRunState: AgentRunState;
  eventsUrl?: string;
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
