import { createRequire } from 'node:module';
import type { PuzzleType } from '../shared/types.js';

const require = createRequire(import.meta.url);
const { Scrambow } = require('scrambow') as typeof import('scrambow');

const SCRAMBOW_EVENT_MAP: Record<PuzzleType, string> = {
  '3x3': '333',
  '2x2': '222',
  '4x4': '444',
  '3x3 OH': '333',
  Pyraminx: 'pyram',
  Skewb: 'skewb',
};

/**
 * Generates an offline WCA-standard Scramble for the given Puzzle Type.
 */
export function generateScramble(puzzleType: PuzzleType = '3x3'): string {
  const eventId = SCRAMBOW_EVENT_MAP[puzzleType];
  if (!eventId) {
    throw new Error(`Unsupported puzzle type: ${puzzleType}`);
  }
  const result = new Scrambow(eventId).get(1);
  const raw = result[0]?.scramble_string ?? '';
  return raw.trim().replace(/\s+/g, ' ');
}
