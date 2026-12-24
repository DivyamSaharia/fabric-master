// 1.48.1: a fabric's typed name is kept as typed, and "<fabric> with <yarn> at <rate>" is a what-if, not a new fabric.
import { describe, it, expect } from 'vitest';
import { checkProposal, nameAsWritten, yarnWhatIf } from './keys.js';
import { buildIndex } from '../calc.js';
import { sampleTables } from '../sampleData.js';
import { answerDraft, newDraft, resolve } from './resolver.js';

const P = (f) => checkProposal({ action: 'fabric', fabrics: [{ warp: [], weft: [], ...f }] }).proposal;
const name = (got, rs, message) => nameAsWritten(P({ name: got, rs }), message).fabrics[0].name;

describe('nameAsWritten', () => {
  it('puts back a number dropped because it equals the reed space, and takes a label off', () => {
    expect(name('AB 64', '64', 'Qlty - AB 64 64\nR.S. - 64"\nPicks - 70')).toBe('AB 64 64');
    expect(name('Soft oxford (54)', '63', 'Qlty - Soft oxford (54) 63\nR.S. - 63"')).toBe('Soft oxford (54) 63');
    expect(name('Qlty - Soft 16kg (58)', '63', 'Qlty - Soft 16kg (58) 63\nR.S. - 63"')).toBe('Soft 16kg (58) 63');
    expect(name('AB 64', '64', 'Qlty - AB 64 64 RS')).toBe('AB 64 64');
    expect(name('AB 64', '64', 'AB 64 64"')).toBe('AB 64 64');
    expect(name('Sort-5404', '49', 'Sort-5404 49')).toBe('Sort-5404 49');
    expect(name('Moss', '60.4', 'Moss 60: warp 75D, RS 60.4')).toBe('Moss 60');
  });
  it('drops the full stop that ends the sentence, keeps dots that belong to a name', () => {
    expect(name('Moss.', '64', 'Please add Moss. RS 64, pick 72')).toBe('Moss');
    expect(name('Soft (54),', '63', 'add Soft (54), RS 63')).toBe('Soft (54)');
    expect(name('P.C.', '63', 'add P.C. RS 63')).toBe('P.C.');
    expect(name('No.5 silk', '63', 'No.5 silk, RS 63')).toBe('No.5 silk');
  });
  it('adds nothing the message does not have right after the name', () => {
    expect(name('AB 64', '64', 'Quality: AB 64\nRS: 64')).toBe('AB 64');
    expect(name('Moss', '60', 'Moss, RS 60')).toBe('Moss');
    expect(name('Moss', '60', 'Moss 60 pick 72')).toBe('Moss');
    expect(name('Moss', '60', 'Silkmoss 60')).toBe('Moss');
    expect(name('Moss', '60', 'Moss 6000')).toBe('Moss');
    expect(name('Moss', '', 'Moss 60')).toBe('Moss');
    expect(name('Sort', '60', 'Sort -')).toBe('Sort');
  });
});

describe('yarnWhatIf', () => {
  const msg = 'Moss 65 with 20/1 BRT MONO BEAM at ₹240';
  it('reads it as F8 with the fabric, yarn and rate as typed, and leaves nothing to write', () => {
    for (const f of [{ name: 'Moss 65', price: '₹240', warp: [{ yarn: '20/1 BRT MONO BEAM' }] }, { name: 'Moss', rs: '65', weft: [{ yarn: '20/1 BRT MONO BEAM', number: '240' }] }]) {
      const r = yarnWhatIf(P(f), msg);
      expect([r.action, r.question.type, r.question.fabrics, r.question.yarn, r.question.numbers.rate, r.fabrics]).toEqual(['question', 'F8', ['Moss 65'], '20/1 BRT MONO BEAM', '₹240', []]);
    }
  });
  it('leaves a construction, a wish to add, another yarn and two yarns alone', () => {
    const same = (f, m) => { const p = P(f); expect(yarnWhatIf(p, m)).toBe(p); };
    same({ name: 'Moss 65', pick: '72', warp: [{ yarn: '20/1 BRT MONO BEAM' }] }, msg);
    same({ name: 'Moss 65', warp: [{ yarn: '20/1 BRT MONO BEAM', ends: '6000' }] }, msg);
    same({ name: 'Moss 65', warp: [{ yarn: '75D FDY' }] }, msg);
    same({ name: 'Moss 65', warp: [{ yarn: '20/1 BRT MONO BEAM' }] }, `add ${msg}`);
    same({ name: 'Moss 65', warp: [{ yarn: '20/1 BRT MONO BEAM' }], weft: [{ yarn: '50 VSF' }] }, msg);
  });
});

describe('a plus, minus or per cent on a yarn number', () => {
  const idx = buildIndex(sampleTables());
  const ctx = { idx, aliases: [], owner: true, deletesOff: false, now: '2026-12-24', todayIst: () => '2026-12-24', lastUnits: [] };
  const y = Object.values(idx.yarnsById).find((x) => x.kind !== 'tpm' && Number(x.count) > 20 && (idx.tables.YarnRates || []).some((r) => r.yarn_id === x.id));
  const start = (field, how, value) => newDraft('changes', { changes: [{ item: y.name, field, how, value, side: '' }], rates: [] });
  it('asks rate or count, and never stores the plus or minus as the value', () => {
    const d = start('count', 'add', '-4');
    const r = resolve(d, ctx);
    expect([r.type, r.id]).toEqual(['question', 'relfield']);
    expect(r.options.map((o) => o.label)).toEqual(['Its rate: −4', `Its count: ${Number(y.count)} → ${Number(y.count) - 4}`]);
    const rate = resolve(answerDraft(d, 'relfield', 'rate'), ctx);
    expect(rate.card.kind).toBe('rates');
    let f = answerDraft(d, 'relfield', 'field');
    let c = resolve(f, ctx);
    if (c.type === 'question') { expect(c.id).toBe('everywhere'); f = answerDraft(f, 'everywhere', 'everywhere'); c = resolve(f, ctx); }
    expect(c.card.rows.map((x) => [x.key, x.to])).toEqual([['count', Number(y.count) - 4]]);
  });
  it('per cent is worked out; a result of zero or less is not offered; a plain new value works as before', () => {
    expect(resolve(start('count', 'percent', '10'), ctx).options[1].label).toBe(`Its count: ${Number(y.count)} → ${Math.round(Number(y.count) * 110) / 100}`);
    expect(resolve(start('count', 'add', '-5000'), ctx).options.map((o) => o.value)).toEqual(['rate']);
    expect(resolve(start('count', 'set', String(Number(y.count) + 1)), ctx).id).not.toBe('relfield');
  });
});
