// Question types (build spec 5.3, 8.1): the app's list equals the AI form's list; every type has a title and a builder.
// "every type has a builder" needs agent B's card files too: the coordinator runs this file after merging.
import { describe, it, expect } from 'vitest';
import { QUESTION_TYPES } from '../keys.js';
import { ORDER, QTYPES, TITLE } from './types.js';
import { BUILDERS } from './answer.js';

describe('question types', () => {
  it('ORDER equals ChatKeys.QUESTION_TYPES (86 ids)', () => {
    expect(ORDER).toEqual(QUESTION_TYPES);
    expect(ORDER).toHaveLength(86);
  });
  it('every type has a title and flags; only H4 is owner only', () => {
    for (const id of ORDER) {
      expect(TITLE[id]).toBeTruthy();
      expect(QTYPES[id].owner).toBe(id === 'H4');
    }
    expect(QTYPES.H1.needs).toEqual(['log']);
    expect(QTYPES.H4.needs).toEqual(['deleted']);
  });
  it('every type has a builder', () => {
    expect(ORDER.filter((id) => typeof BUILDERS[id] !== 'function')).toEqual([]);
  });
});
