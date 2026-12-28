import { describe, expect, it } from 'vitest';
import { buildIndex } from '../calc.js';
import { sampleTables } from '../sampleData.js';
import { writtenRates, yarnTraits } from './defaults.js';
import { readText } from './reader.js';
import { answerDraft, newDraft, resolve, savePlan } from './resolver.js';

const tables = sampleTables();
const base = (id, name, material = '') => ({ id, name, kind: 'base', material, count: 60, count_unit: 'D' });
tables.Yarns.push(
  base('v1', '60/24 SIZED', 'Viscose'), base('v2', '60s vsf'), base('v3', '27s lenzing'), base('c1', '60s cotton', 'Cotton'),
  { id: 'vt', name: '60/24 VISCOSE 1650 TPM S/Z', kind: 'tpm', base_yarn_id: 'v1', material: '', count: 63, count_unit: 'D', tpm: 1650 },
);
const idx = buildIndex(tables);
const ctx = () => ({ idx, aliases: [], owner: true, deletesOff: false, now: '2026-12-28', todayIst: () => '2026-12-28', lastUnits: [] });
const nm = (id) => idx.yarnsById[id].name;
const TPM = 'y_tpm75';
const raw = (warp, weft, over = {}) => ({ name: 'Zebra Quilt', rs: '47', pick: '61', reed: '', weave: 'Plain', finish: '', price: '', loom_rpm: '', weight: '', border: '', warp: warp.map((y) => ({ yarn: nm(y), ends: '4321' })), weft: weft.map((y) => ({ yarn: nm(y), number: weft.length > 1 ? '1' : '' })), unplaced: [], ...over });
const saved = (warp, weft, over) => {
  const d = newDraft('fabric', raw(warp, weft, over));
  const r = resolve(d, ctx());
  expect(r.type).toBe('review');
  const f = savePlan(d, r.card, ctx()).fabric;
  expect([r.card.fields.warp_shortage, r.card.fields.weft_shortage, r.card.fields.vatav ?? '']).toEqual([f.warp_shortage_pct, f.weft_shortage_pct, f.vatav_pct]);
  return { rates: [f.warp_shortage_pct, f.weft_shortage_pct, f.vatav_pct], card: r.card };
};

describe('Chatbot defaults on a new fabric (28 Dec 2026)', () => {
  it('shortage is 15% on a side with a TPM yarn, each side on its own', () => {
    expect(saved(['y_fdy75'], ['y_ny40']).rates).toEqual([10, 10, '']);
    expect(saved(['y_fdy75'], [TPM]).rates).toEqual([10, 15, '']);
    expect(saved([TPM], ['y_ny40']).rates).toEqual([15, 10, '']);
    expect(saved([TPM], [TPM]).rates).toEqual([15, 15, '']);
    expect(saved(['y_fdy75'], ['y_ny40', TPM]).rates).toEqual([10, 15, '']);
  });
  it('VATAV is 5% only when warp and weft each have viscose, also through a TPM yarn', () => {
    expect(saved(['v1'], ['v2']).rates).toEqual([10, 10, 5]);
    expect(saved(['v1'], ['vt']).rates).toEqual([10, 15, 5]);
    expect(saved(['v1'], ['v2', 'y_ny40']).rates).toEqual([10, 10, 5]);
    expect(saved(['y_fdy75'], ['v2']).rates).toEqual([10, 10, '']);
    expect(saved(['v1'], ['c1']).rates).toEqual([10, 10, '']);
    expect(saved(['v1'], ['y_pv30']).rates).toEqual([10, 10, '']); // a blend is not viscose
  });
  it('a figure written with the construction wins and is not listed as not stored', () => {
    const a = saved(['v1'], ['vt'], { unplaced: ['VATAV: 3%', 'Weft shortage 12%', 'Colour: red'] });
    expect(a.rates).toEqual([10, 12, 3]);
    expect(a.card.notStored).toEqual(['Colour: red']);
    expect(saved([TPM], [TPM], { unplaced: ['Shortage 11'] }).rates).toEqual([11, 11, '']);
    expect(writtenRates(['VATAV', 'Shortage 10/15', 'VATAV 300%'])).toEqual({ values: {}, rest: ['VATAV', 'Shortage 10/15', 'VATAV 300%'] });
  });
  it('the Still needed form shows the defaults, a box filled there wins (0 too), an emptied one is the default', () => {
    const d = newDraft('fabric', raw(['v1'], ['vt'], { weave: '' }));
    const q = resolve(d, ctx());
    expect(q.text).toContain('Shortage is 10% warp and 15% weft, VATAV 5%, finish Greige');
    expect(Object.fromEntries(q.more.map((m) => [m.key, m.value]))).toMatchObject({ warp_shortage: 10, weft_shortage: 15, vatav: 5 });
    const f = (g) => resolve(answerDraft(d, 'gaps', { weave: 'Plain', ...g }), ctx()).card.fields;
    expect(f({ weft_shortage: '18', vatav: '0' })).toMatchObject({ warp_shortage: 10, weft_shortage: 18, vatav: 0 });
    expect(f({ weft_shortage: '', vatav: '' })).toMatchObject({ weft_shortage: 15, vatav: 5 });
  });
  it('a yarn picked in the form is taken, not asked for again, and sets the defaults', () => {
    const d = newDraft('fabric', raw([], ['v2']));
    expect(resolve(d, ctx()).fields.map((x) => x.key)).toEqual(['warp']);
    const r = resolve(answerDraft(d, 'gaps', { yarn_warp: 'vt', 'ends:warp:new': '4000' }), ctx());
    expect(r.type).toBe('review');
    expect(r.card.warp).toHaveLength(1);
    expect(r.card.fields).toMatchObject({ warp_shortage: 15, weft_shortage: 10, vatav: 5 });
    const noEnds = resolve(answerDraft(d, 'gaps', { yarn_warp: 'vt' }), ctx());
    expect(noEnds.fields.map((x) => x.key)).toEqual(['ends:warp:new']);
  });
  it('a new TPM yarn on a new viscose base counts', () => {
    const newBase = { name: '70/24 VISCOSE', material: '' };
    expect(yarnTraits({ kind: 'tpm', name: '70/24 1200 TPM', base_yarn_id: 'new' }, idx, newBase)).toEqual({ tpm: true, viscose: true });
  });
  it('the same new TPM yarn in warp and weft counts its new base on both sides', () => {
    const line = '70/24 1200 TPM';
    let d = newDraft('fabric', raw([], [], { warp: [{ yarn: line, ends: '4321' }], weft: [{ yarn: line, number: '' }] }));
    let r = resolve(d, ctx());
    for (let i = 0; i < 9 && r.type === 'question'; i++) {
      const v = r.id.startsWith('tpmkind') ? 'tpm' : r.id.startsWith('yarn:') ? 'new' : r.id.startsWith('newbase') ? { ...r.prefill, name: '70/24 Lenzing' } : r.prefill;
      d = answerDraft(d, r.id, v);
      r = resolve(d, ctx());
    }
    expect(r.card.fields).toMatchObject({ warp_shortage: 15, weft_shortage: 15, vatav: 5 });
  });
  it('the basic reader keeps rate lines under Weft as rates, not yarns', () => {
    const f = readText('Quality: Zebra Quilt\nWarp: 60/24 SIZED\nEnds: 4321\nRS: 47\nPick: 61\nWeft: 60s vsf\nVATAV 3%\nWarp shortage: 12%').fabrics[0];
    expect(f.weft).toHaveLength(1);
    expect(f.warp).toHaveLength(1);
    expect(f.unplaced).toEqual(['VATAV 3%', 'Warp shortage: 12%']);
  });
  it('an edit of a fabric in the master never gains a shortage or VATAV change', () => {
    const r = resolve(newDraft('changes', { changes: [{ item: 'Moss Crepe 60', field: 'pick', how: 'set', value: '86', side: '' }], rates: [] }), ctx());
    expect(r.card.changes.map((c) => c.key)).toEqual(['pick']);
  });
  it('an RFD copy keeps the VATAV of its greige fabric', () => {
    const t = sampleTables();
    t.Yarns.push(base('v1', '60/24 SIZED', 'Viscose'), base('v2', '60s vsf'));
    t.Fabrics.push({ id: 'g1', name: 'Zebra Quilt', weave: 'Plain', ppi: 61, reed_space_in: 47, finish: 'Greige', vatav_pct: 3, warp_shortage_pct: 10, weft_shortage_pct: 10 });
    t.FabricYarns.push({ id: 'gl1', fabric_id: 'g1', side: 'warp', yarn_id: 'v1', ends: 4321 }, { id: 'gl2', fabric_id: 'g1', side: 'weft', yarn_id: 'v2', parts: 1 });
    const c = { ...ctx(), idx: buildIndex(t) };
    let d = newDraft('fabric', raw(['v1'], ['v2'], { name: 'Zebra Quilt RFD' }));
    d = answerDraft(d, 'finish:g1', 'yes');
    const r = resolve(d, c);
    expect(r.card.mode).toBe('copy-finish');
    expect(savePlan(d, r.card, c).fabric.vatav_pct).toBe(3);
  });
});
