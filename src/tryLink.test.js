// Try links from Chatbot answer cards (1.44.0, build spec 6, 8.6): readTry checks the address before the fabric page
// puts anything in its Try box.
import { describe, it, expect } from 'vitest';
import { buildIndex } from './calc.js';
import { sampleTables } from './sampleData.js';
import { readTry, tryPath } from './tryLink.js';

const idx = buildIndex(sampleTables(), {}, {}, {});

describe('readTry', () => {
  it('no try in the address → null', () => {
    expect(readTry({}, 'f_crepe', idx)).toBe(null);
  });
  it('good sale, yarn, rpm (sp and dp) and delta links', () => {
    expect(readTry({ try: 'sale', v: '61.75' }, 'f_crepe', idx)).toMatchObject({ kind: 'sale', value: 61.75 });
    expect(readTry({ try: 'yarn', v: '150', y: 'y_fdy75' }, 'f_crepe', idx)).toMatchObject({ kind: 'yarn', value: 150, yarnId: 'y_fdy75' });
    expect(readTry({ try: 'rpm', v: '650', w: 'sp' }, 'f_crepe', idx)).toMatchObject({ kind: 'rpm', value: 650, which: 'sp' });
    expect(readTry({ try: 'rpm', v: '600', w: 'dp' }, 'f_crepe', idx)).toMatchObject({ kind: 'rpm', which: 'dp' });
    expect(readTry({ try: 'delta', v: '0', y: 'y_tpm75' }, 'f_crepe', idx)).toMatchObject({ kind: 'delta', value: 0, yarnId: 'y_tpm75' });
  });
  it('bad fabric, bad number, a yarn the fabric does not use, a base yarn as a delta → bad', () => {
    expect(readTry({ try: 'sale', v: '62' }, 'f_gone', idx)).toEqual({ bad: true });
    expect(readTry({ try: 'sale', v: 'abc' }, 'f_crepe', idx)).toEqual({ bad: true });
    expect(readTry({ try: 'sale', v: '0' }, 'f_crepe', idx)).toEqual({ bad: true });
    expect(readTry({ try: 'yarn', v: '150', y: 'y_pv30' }, 'f_crepe', idx)).toEqual({ bad: true });
    expect(readTry({ try: 'yarn', v: '150', y: 'y_tpm75' }, 'f_crepe', idx)).toEqual({ bad: true });
    expect(readTry({ try: 'delta', v: '60', y: 'y_fdy75' }, 'f_crepe', idx)).toEqual({ bad: true });
    expect(readTry({ try: 'rpm', v: '650', w: 'xx' }, 'f_crepe', idx)).toEqual({ bad: true });
    expect(readTry({ try: 'other', v: '1' }, 'f_crepe', idx)).toEqual({ bad: true });
  });
  it('tryPath writes the address the page reads', () => {
    expect(tryPath('f_crepe', { kind: 'yarn', value: 150, yarnId: 'y_fdy75' })).toBe('/fabric/f_crepe?try=yarn&v=150&y=y_fdy75');
  });
});
