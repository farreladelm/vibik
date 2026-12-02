import * as scrambowModule from 'scrambow';
import { PUZZLE_TYPES, type PuzzleType } from '../shared/types.js';

type ScrambowModule = typeof import('scrambow') & {
  default?: typeof import('scrambow');
};

const resolvedScrambow = scrambowModule as ScrambowModule;
const Scrambow = resolvedScrambow.Scrambow ?? resolvedScrambow.default?.Scrambow;
if (!Scrambow) {
  throw new Error('Failed to resolve Scrambow constructor from scrambow package');
}

/**
 * Modular definition for a supported v1 Puzzle Type.
 */
export interface PuzzleTypeDefinition {
  id: PuzzleType;
  label: string;
  scrambowEvent: string;
  generate: () => string;
}

function createScrambowGenerator(eventId: string): () => string {
  return () => {
    const result = new Scrambow(eventId).get(1);
    const raw = result[0]?.scramble_string ?? '';
    return raw.trim().replace(/\s+/g, ' ');
  };
}

const PUZZLE_TYPE_REGISTRY: ReadonlyMap<PuzzleType, PuzzleTypeDefinition> = new Map<
  PuzzleType,
  PuzzleTypeDefinition
>([
  ['3x3', { id: '3x3', label: '3x3', scrambowEvent: '333', generate: createScrambowGenerator('333') }],
  ['2x2', { id: '2x2', label: '2x2', scrambowEvent: '222', generate: createScrambowGenerator('222') }],
  ['4x4', { id: '4x4', label: '4x4', scrambowEvent: '444', generate: createScrambowGenerator('444') }],
  [
    '3x3 OH',
    { id: '3x3 OH', label: '3x3 OH', scrambowEvent: '333', generate: createScrambowGenerator('333') },
  ],
  [
    'Pyraminx',
    { id: 'Pyraminx', label: 'Pyraminx', scrambowEvent: 'pyram', generate: createScrambowGenerator('pyram') },
  ],
  [
    'Skewb',
    { id: 'Skewb', label: 'Skewb', scrambowEvent: 'skewb', generate: createScrambowGenerator('skewb') },
  ],
]);

/**
 * Type guard checking whether an unknown value is a registered v1 Puzzle Type.
 */
export function isSupportedPuzzleType(value: unknown): value is PuzzleType {
  return typeof value === 'string' && PUZZLE_TYPE_REGISTRY.has(value as PuzzleType);
}

/**
 * Returns the ordered list of registered v1 Puzzle Types.
 */
export function getSupportedPuzzleTypes(): readonly PuzzleType[] {
  return PUZZLE_TYPES;
}

/**
 * Returns the registry definition for a Puzzle Type, throwing if unregistered.
 */
export function getPuzzleTypeDefinition(puzzleType: PuzzleType): PuzzleTypeDefinition {
  const definition = PUZZLE_TYPE_REGISTRY.get(puzzleType);
  if (!definition) {
    throw new Error(`Unsupported puzzle type: ${puzzleType}`);
  }
  return definition;
}

/**
 * Generates an offline WCA-standard Scramble for the given Puzzle Type.
 */
export function generateScramble(puzzleType: PuzzleType = '3x3'): string {
  return getPuzzleTypeDefinition(puzzleType).generate();
}
