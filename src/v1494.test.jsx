// 1.49.4: the Quick calculator's shortage and VATAV start from the yarns, as in the Chatbot.
import { describe, expect, it } from 'vitest';
import { buildIndex } from './calc.js';
import { blankLine, calcDefaults, defaultCalcState, followYarns, setBox } from './calcTool.js';
import { sampleTables } from './sampleData.js';

const t = sampleTables();
t.Yarns.push(
  { id: 'v', name: '60s vsf', kind: 'base', material: '', count: 60, count_unit: 'Ne' },
  { id: 'vt', name: '60s vsf 1200 TPM S/Z', kind: 'tpm', base_yarn_id: 'v', count: 63, count_unit: 'D', tpm: 1200 },
);
const idx = buildIndex(t);
const pick = (s, i, patch) => followYarns(s, { ...s, lines: s.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }, idx);
const rates = (s) => [s.sw, s.sf, s.vatav];

describe('Quick calculator defaults', () => {
  it('follow the yarns chosen, and go back when a yarn is changed', () => {
    let s = defaultCalcState(idx);
    expect(rates(s)).toEqual(['10', '10', '3']);
    s = pick(s, 0, { yarnId: 'v' });
    expect(rates(s)).toEqual(['10', '10', '3']);
    s = pick(s, 1, { yarnId: 'vt' });
    expect(rates(s)).toEqual(['10', '15', '5']);
    s = pick(s, 1, { yarnId: 'y_ny40' });
    expect(rates(s)).toEqual(['10', '10', '3']);
  });
  it('a typed figure stays, even one equal to the default, and so does a cleared box', () => {
    let s = pick(defaultCalcState(idx), 0, { yarnId: 'v' });
    s = setBox(setBox(s, 'sf', '10'), 'vatav', '');
    s = pick(s, 1, { yarnId: 'vt' });
    expect(rates(s)).toEqual(['10', '10', '']);
  });
  it('figures of a calculation kept from before the update stay unless they were the default', () => {
    const old = { ...defaultCalcState(idx), sw: '12', lines: [blankLine('warp'), blankLine('weft')] };
    expect(rates(pick(old, 0, { yarnId: 'vt' }))).toEqual(['12', '10', '3']);
  });
  it('a typed yarn counts by its name', () => {
    const s = defaultCalcState(idx);
    const lines = [{ ...blankLine('warp'), mode: 'typed', name: '30s Viscose' }, { ...blankLine('weft'), yarnId: 'vt' }];
    expect(calcDefaults({ ...s, lines }, idx)).toEqual({ sw: '10', sf: '15', vatav: '5' });
  });
});
