// 1.43.0: reeds (design claude/2026-12-11_reed-stock-design.md). Reed rows per fabric, reed stock per unit × loom width ×
// reed count, the Planner's reed per row, counter, storage, Save to master, the photo import's REED column, the
// Chatbot's reed rows and the Planner PDF and Excel.
import { describe, it, expect, beforeEach, beforeAll, vi } from 'vitest';
import fs from 'node:fs';
import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/preact';
import { App } from './app.jsx';
import { sampleTables } from './sampleData.js';
import { buildIndex } from './calc.js';
import { lookAlikes, parseReed, reedListError, reedMismatch, reedsOf, snapReed, textToReeds } from './reeds.js';
import { afterNewDefault, cleanPlan, computePlan, emptyPlan, linesToPlan, planSig, planToLines, qualityIndex, qualityReeds, reedUse, rowReeds, withRowReeds } from './planner.js';
import { applyImport } from './sheetImport/match.js';
import { columnRoles, readReedCell } from './sheetImport/parse.js';
import { chatReeds, copyReeds, fabricOps, getIndex, reedMasterOps, saveReedsToMaster, saveUnit, settleReed, unitStockOps } from './store.js';
import { checkSaveV17 } from './api.js';
import { exportPlanPdf, exportPlanXlsx, planWorkbookRows, reedBlocks, reedCell } from './export/planExport.js';
import { resetListState } from './listState.js';
import { answer } from './testUtil.js';

beforeAll(() => {
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
});
beforeEach(() => {
  cleanup();
  localStorage.clear();
  resetListState();
});

// Unit 2 with a dobby and a plain 190 group and a plain 280 group; reed stock at both widths.
function tables(mod) {
  const t = sampleTables();
  t.LoomGroups = [
    { id: 'lg1', unit_id: 'u_2', make: 'Toyota', reed_width_cm: 190, shedding: 'Dobby', looms: 24 },
    { id: 'lg1b', unit_id: 'u_2', make: 'Toyota', reed_width_cm: 190, shedding: 'Plain', looms: 16 },
    { id: 'lg2', unit_id: 'u_2', make: 'Toyota', reed_width_cm: 280, shedding: 'Plain', looms: 32 },
  ];
  if (mod) mod(t);
  return t;
}
const planOf = (looms, reeds = {}) => ({ ...emptyPlan('u_2'), looms: looms.map(([fabricId, groupId, n]) => ({ fabricId, groupId, looms: String(n) })), reeds });
const lineOf = (use, width, count) => use.widths.find((w) => w.width === width).lines.find((l) => l.count === count);

describe('reed text', () => {
  it('reads the 13 live reed texts of 11 Dec as a number, then an optional "/" and the rest', () => {
    const live = [92, 80, 80, 80, 96, 54, 96, 70, 80, 120, 120, '80/2', '96/3'];
    expect(live.map((x) => { const p = parseReed(x); return p && [p.count, p.epd]; })).toEqual([[92, ''], [80, ''], [80, ''], [80, ''], [96, ''], [54, ''], [96, ''], [70, ''], [80, ''], [120, ''], [120, ''], [80, '2'], [96, '3']]);
    expect(parseReed('96/1234')).toMatchObject({ count: 96, epd: '1234' });
    expect(parseReed(' 88 / 5 ')).toMatchObject({ count: 88, epd: '5' });
    // not a reed count: decimals, out of range, words first
    expect([parseReed('76.5'), parseReed('500'), parseReed('Reed 80'), parseReed(''), parseReed(null)]).toEqual([null, null, null, null, null]);
  });

  it('refuses 76.5 and 500, a blank count and the same count twice', () => {
    expect(reedListError([{ reed_count: '76.5' }])).toMatch(/whole number/);
    expect(reedListError([{ reed_count: '500' }])).toMatch(/20 to 200/);
    expect(reedListError([{ reed_count: '' }])).toMatch(/Enter a reed count/);
    expect(reedListError([{ reed_count: '88' }, { reed_count: 88 }])).toBe('Reed 88 is already on this fabric');
    expect(reedListError([{ reed_count: '88' }, { reed_count: '96' }])).toBe('');
  });

  it('the Chatbot rules (section 9): new, same count, a new count, a count it has, no "/", not a number', () => {
    expect(textToReeds('80/3', [])).toEqual([{ id: null, reed_count: 80, ends_per_dent: '3', is_default: true }]);
    const cur = [{ id: 'a', reed_count: 96, ends_per_dent: '5', is_default: true }, { id: 'b', reed_count: 88, ends_per_dent: '5', is_default: false }];
    // same count, other ends per dent: the default's ends per dent changes
    expect(textToReeds('96/3', cur)).toEqual([{ id: 'a', reed_count: 96, ends_per_dent: '3', is_default: true }, cur[1]]);
    // a count not on the fabric: the default row changes to it (blank ends per dent with no "/"), others kept
    expect(textToReeds('84', cur)).toEqual([{ id: 'a', reed_count: 84, ends_per_dent: '', is_default: true }, cur[1]]);
    // a count it has as another reed: that one becomes the default, the old default stays
    expect(textToReeds('88/4', cur)).toEqual([{ id: 'b', reed_count: 88, ends_per_dent: '4', is_default: true }, { id: 'a', reed_count: 96, ends_per_dent: '5', is_default: false }]);
    // no "/": the ends per dent is kept for a reed already on the fabric
    expect(textToReeds('88', cur)[0]).toEqual({ id: 'b', reed_count: 88, ends_per_dent: '5', is_default: true });
    expect(textToReeds('96', cur)[0].ends_per_dent).toBe('5');
    // not a number first: rows untouched
    expect(textToReeds('reed eighty', cur)).toBeNull();
    // every case keeps every row (none removed through chat)
    for (const t of ['96/3', '84', '88/4', '88']) expect(textToReeds(t, cur)).toHaveLength(2);
  });

  it('look-alike digits: 83 snaps to 88 when 88 is known, never silently', () => {
    expect(lookAlikes(83)).toContain(88);
    expect(snapReed('83', [96, 88], 52)).toEqual({ count: 88, read: 83, amber: true, note: 'Read as 83, no such reed here: taken as 88. Check it.' });
    expect(snapReed('88', [96, 88], 52)).toMatchObject({ count: 88, amber: false });
    // two look-alikes known: taken as read, amber
    expect(snapReed('83', [88, 33], 90)).toMatchObject({ count: 83, amber: true });
    // nothing known: taken as read, amber only under 70
    expect(snapReed('83', [], 90)).toMatchObject({ count: 83, amber: false });
    expect(snapReed('83', [], 55)).toMatchObject({ count: 83, amber: true });
    expect(snapReed('', [88], 90)).toBeNull();
  });
});

describe('the index: rows win, the Sheet text is kept', () => {
  it('a fabric with rows shows its default row; one with text and no rows has that reed; a number stays a number when they agree', () => {
    const idx = buildIndex(tables((t) => { t.FabricReeds.push({ id: 'fr9', fabric_id: 'f_geo', reed_count: 112, ends_per_dent: '4', is_default: true, sort: 1 }); }));
    expect(idx.fabricsById.f_geo.reed).toBe('112/4');
    expect(idx.fabricsById.f_geo.reed_sheet).toBe(120);
    expect(idx.fabricsById.f_crepe.reed).toBe(100); // row 100 agrees with the cell 100
    expect(reedsOf('f_pv', idx)).toEqual([{ id: null, reed_count: 76, ends_per_dent: '', is_default: true, fromText: true }]);
    expect(reedsOf('f_moss', idx).map((r) => [r.reed_count, r.ends_per_dent, r.is_default])).toEqual([[96, '', true], [88, '2', false]]);
    expect(reedMismatch('f_geo', idx)).toEqual({ sheet: '120', rows: '112/4' });
    expect(reedMismatch('f_crepe', idx)).toBeNull();
  });
});

describe('fabricOps and the master writes', () => {
  it('a save with reeds writes the rows and the default text; a save without (RPM) leaves rows and the Sheet text alone', () => {
    const idx = buildIndex(tables((t) => { t.Fabrics.find((f) => f.id === 'f_moss').reed = '88/2'; })); // the Sheet disagrees
    const f = idx.fabricsById.f_moss;
    expect(f.reed).toBe('96');
    // an RPM save: no FabricReeds op, the Sheet's text goes back as it is (the disagreement stays visible)
    const rpm = fabricOps({ ...f, loom_rpm: 777 }, idx.linesByFabric.f_moss, ['u_2', 'u_wj'], undefined, idx);
    expect(rpm.ops.some((o) => o.table === 'FabricReeds')).toBe(false);
    expect(rpm.ops[0].rows[0].reed).toBe('88/2');
    expect(rpm.ops[0].rows[0]).not.toHaveProperty('reed_sheet');
    // a save with reeds: rows written (ids kept by count), text from the default
    const r = fabricOps(f, idx.linesByFabric.f_moss, ['u_2'], undefined, idx, [{ id: null, reed_count: '88', ends_per_dent: '3', is_default: true }, { id: 'fr3', reed_count: '96', ends_per_dent: '', is_default: false }]);
    const up = r.ops.find((o) => o.table === 'FabricReeds' && o.op === 'upsert').rows;
    expect(up.map((x) => [x.id, x.reed_count, x.ends_per_dent, x.is_default, x.sort])).toEqual([['fr4', 88, '3', true, 1], ['fr3', 96, '', false, 2]]);
    expect(r.ops[0].rows[0].reed).toBe('88/3');
    // removing a reed deletes its row; an empty list clears the text
    const none = fabricOps(f, idx.linesByFabric.f_moss, ['u_2'], undefined, idx, []);
    expect(none.ops.find((o) => o.table === 'FabricReeds' && o.op === 'delete').ids.sort()).toEqual(['fr3', 'fr4']);
    expect(none.ops[0].rows[0].reed).toBe('');
    expect(() => fabricOps(f, [], [], undefined, idx, [{ reed_count: '76.5' }])).toThrow(/whole number/);
  });

  it('Duplicate and Copy at a new RS take the source rows; a text-only source gives text and no rows', () => {
    const idx = buildIndex(tables());
    expect(copyReeds('f_moss', idx)).toEqual([{ reed_count: 96, ends_per_dent: '', is_default: true }, { reed_count: 88, ends_per_dent: '2', is_default: false }]);
    expect(copyReeds('f_pv', idx)).toBeUndefined();
    const copy = fabricOps({ ...idx.fabricsById.f_moss, id: undefined, name: 'Moss Crepe (copy)', base_name: undefined }, [], [], undefined, idx, copyReeds('f_moss', idx));
    expect(copy.ops.find((o) => o.table === 'FabricReeds').rows.map((x) => x.reed_count)).toEqual([96, 88]);
    const pv = fabricOps({ ...idx.fabricsById.f_pv, id: undefined, name: 'PV Plain (copy)', base_name: undefined }, [], [], undefined, idx, copyReeds('f_pv', idx));
    expect(pv.ops.some((o) => o.table === 'FabricReeds')).toBe(false);
    expect(pv.ops[0].rows[0].reed).toBe(76);
  });

  it('the Chatbot: a reed text makes rows by fixed code; the fabric\'s own text or a non-number makes none; the demo check accepts it', () => {
    const t = tables();
    const idx = buildIndex(t);
    expect(chatReeds({ ...idx.fabricsById.f_moss }, idx)).toBeUndefined();
    expect(chatReeds({ ...idx.fabricsById.f_moss, reed: 'eighty' }, idx)).toBeUndefined();
    const list = chatReeds({ ...idx.fabricsById.f_moss, reed: '88/4' }, idx);
    expect(list.map((r) => [r.reed_count, r.ends_per_dent, r.is_default])).toEqual([[88, '4', true], [96, '', false]]);
    const ops = fabricOps({ ...idx.fabricsById.f_moss, reed: '88/4' }, idx.linesByFabric.f_moss, ['u_2', 'u_wj'], undefined, idx, list).ops;
    expect(() => checkSaveV17(t, ops, { via: 'chat' })).not.toThrow();
    expect(ops.some((o) => o.table === 'FabricReeds' && o.op === 'delete')).toBe(false);
    // a non-number keeps the caller's text, rows untouched
    const odd = fabricOps({ ...idx.fabricsById.f_moss, reed: 'eighty' }, idx.linesByFabric.f_moss, ['u_2'], undefined, idx, undefined).ops;
    expect(odd[0].rows[0].reed).toBe('eighty');
    // the chat may never remove reed rows
    expect(() => checkSaveV17(t, [{ op: 'delete', table: 'FabricReeds', ids: ['fr4'] }], { via: 'chat' })).toThrow(/can't remove rows from FabricReeds/);
  });

  it('the demo check: duplicate reed rows and stock rows, bad counts and stock are refused', () => {
    const t = tables();
    expect(() => checkSaveV17(t, [{ op: 'upsert', table: 'FabricReeds', rows: [{ id: 'frx', fabric_id: 'f_moss', reed_count: 88, ends_per_dent: '', is_default: false }] }])).toThrow(/already on the fabric: 88/);
    expect(() => checkSaveV17(t, [{ op: 'upsert', table: 'ReedStock', rows: [{ id: 'rsx', unit_id: 'u_2', width_cm: 190, reed_count: 88, qty: 1 }] }])).toThrow(/already in the stock/);
    // same count at another width is a separate stock
    expect(() => checkSaveV17(t, [{ op: 'upsert', table: 'ReedStock', rows: [{ id: 'rsx', unit_id: 'u_2', width_cm: 280, reed_count: 88, qty: 1 }] }])).not.toThrow();
    expect(() => checkSaveV17(t, [{ op: 'upsert', table: 'FabricReeds', rows: [{ id: 'frx', fabric_id: 'f_pv', reed_count: 76.5 }] }])).toThrow(/whole number from 20 to 200/);
    expect(() => checkSaveV17(t, [{ op: 'upsert', table: 'ReedStock', rows: [{ id: 'rsx', unit_id: 'u_2', width_cm: 280, reed_count: 84, qty: -1 }] }])).toThrow(/0 or more/);
    // a swap of two rows in one request is fine
    expect(() => checkSaveV17(t, [{ op: 'upsert', table: 'FabricReeds', rows: [{ id: 'fr3', reed_count: 88 }, { id: 'fr4', reed_count: 96 }] }])).not.toThrow();
  });

  it('unit stock: rows per width, the same reed twice refused, a removed width drops its stock', () => {
    const idx = buildIndex(tables());
    const groups = idx.loomGroupsByUnit.u_2;
    const ops = unitStockOps('u_2', groups, [{ width_cm: 190, reed_count: '88', qty: '18' }, { width_cm: 280, reed_count: '96', qty: '30' }], idx);
    expect(ops.find((o) => o.op === 'upsert').rows).toEqual([{ id: 'rs1', unit_id: 'u_2', width_cm: 190, reed_count: 88, qty: 18 }]);
    expect(ops.find((o) => o.op === 'delete').ids.sort()).toEqual(['rs2', 'rs3', 'rs5']);
    expect(() => unitStockOps('u_2', groups, [{ width_cm: 190, reed_count: '88', qty: '1' }, { width_cm: 190, reed_count: '88', qty: '2' }], idx)).toThrow(/twice/);
    expect(() => unitStockOps('u_2', groups, [{ width_cm: 190, reed_count: '88', qty: '1.5' }], idx)).toThrow(/whole number of 0 or more/);
    // no stock given, the 280 group gone: its stock goes
    const gone = unitStockOps('u_2', groups.filter((g) => g.id !== 'lg2'), undefined, idx);
    expect(gone).toEqual([{ op: 'delete', table: 'ReedStock', ids: ['rs4', 'rs5'] }]);
  });

  it('Save to master ops: another reed, default, a fabric with no reed, greige and RFD together', () => {
    const t = tables((x) => {
      // an RFD copy of PV Plain: the same quality in the Planner
      x.Fabrics.push({ ...x.Fabrics.find((f) => f.id === 'f_pv'), id: 'f_pvr', finish: 'RFD', reed: '', price: 50 });
      x.FabricYarns.push({ id: 'l5r', fabric_id: 'f_pvr', side: 'warp', yarn_id: 'y_pv30', ends: 4560, sort: 1 }, { id: 'l6r', fabric_id: 'f_pvr', side: 'weft', yarn_id: 'y_fdy75', parts: 1, sort: 2 });
    });
    const idx = buildIndex(t);
    const q = qualityIndex(idx).byMember.f_pv;
    expect(q.members.map((m) => m.id).sort()).toEqual(['f_pv', 'f_pvr']);
    const another = reedMasterOps([{ fabricIds: ['f_pv', 'f_pvr'], count: 80, asDefault: false }], idx);
    const rows = another.filter((o) => o.table === 'FabricReeds').flatMap((o) => o.rows);
    // f_pv (text 76) keeps 76 as default and gets 80; f_pvr (no reed) gets 80 as its default
    expect(rows.filter((r) => r.fabric_id === 'f_pv').map((r) => [r.reed_count, r.is_default])).toEqual([[76, true], [80, false]]);
    expect(rows.filter((r) => r.fabric_id === 'f_pvr').map((r) => [r.reed_count, r.is_default, r.ends_per_dent])).toEqual([[80, true, '']]);
    const def = reedMasterOps([{ fabricIds: ['f_pv'], count: 80, asDefault: true }], idx);
    expect(def.find((o) => o.table === 'FabricReeds').rows.map((r) => [r.reed_count, r.is_default])).toEqual([[80, true], [76, false]]);
    expect(def.find((o) => o.table === 'Fabrics').rows[0].reed).toBe('80');
  });
});

describe('Planner reeds', () => {
  it('reedUse: default, all, split, under and over the row, stock, no stock row, no reed, two groups of one width, 280 double panna, order', () => {
    const t = tables((x) => {
      x.Fabrics.push({ id: 'f_nr', name: 'No Reed', weave: 'Plain', reed: '', ppi: 60, reed_space_in: 48, warp_shortage_pct: 2, weft_shortage_pct: 2, price: 30, finish: 'Greige', loom_rpm: 700, loom_rpm_dp: 600 });
      x.FabricYarns.push({ id: 'lnr', fabric_id: 'f_nr', side: 'warp', yarn_id: 'y_pv30', ends: 3000, sort: 1 });
    });
    const idx = buildIndex(t);
    // f_moss default 96 (+88), f_vn 88, f_pv text 76, f_crepe 100, f_nr none (RS 48 → double panna at 280)
    const plan = planOf([['f_moss', 'lg1', 10], ['f_vn', 'lg1', 8], ['f_pv', 'lg1b', 6], ['f_moss', 'lg1b', 4], ['f_crepe', 'lg2', 12], ['f_nr', 'lg2', 5]], {
      'f_vn:lg1': { 96: 'all' },
      'f_moss:lg1b': { 96: '1', 88: '1' },
      'f_crepe:lg2': { 100: '8', 96: '6' },
    });
    const u = reedUse(plan, idx);
    expect(u.widths.map((w) => w.width)).toEqual([190, 280]);
    // 190: 96 = 10 (moss default) + 8 (vn all) + 1 = 19 of stock 4; 88 = 1 of 20; 76 = 6, no stock row; 100 stock 6 unused
    expect(u.widths[0].lines.map((l) => [l.count, l.used, l.stock, l.left, l.short, l.noStock])).toEqual([[76, 6, null, null, false, true], [88, 1, 20, 19, false, false], [96, 19, 4, -15, true, false], [100, 0, 6, 6, false, false]]);
    expect(u.widths[0].worst.count).toBe(96);
    // the split row of 4 with 1 + 1: 2 looms without a reed under "No reed set"
    expect(u.widths[0].noReed).toEqual({ looms: 2, qualities: ['Moss Crepe 60'] });
    expect(u.rows['f_moss:lg1b']).toMatchObject({ mode: 'split', missing: 2, over: 0 });
    // 280: 100 = 8 of 8, 96 = 6 of 30; a split over the row counts as typed and says so; f_nr has no reed: 5 looms (double panna = one reed per loom)
    expect(u.widths[1].lines.map((l) => [l.count, l.used, l.left])).toEqual([[96, 6, 24], [100, 8, 0]]);
    expect(u.rows['f_crepe:lg2']).toMatchObject({ mode: 'split', missing: 0 });
    expect(u.widths[1].noReed).toEqual({ looms: 5, qualities: ['No Reed 48'] });
    expect(computePlan(plan, idx).groups.find((g) => g.group.id === 'lg2').rows.find((r) => r.fabricId === 'f_nr').panna).toBe(2);
    expect(u.rows['f_nr:lg2']).toMatchObject({ mode: 'none', parts: [], missing: 5 });
    // over: 7 + 7 typed on a row of 12
    const over = reedUse({ ...plan, reeds: { ...plan.reeds, 'f_crepe:lg2': { 100: '7', 96: '7' } } }, idx);
    expect(over.rows['f_crepe:lg2']).toMatchObject({ over: 2, missing: 0 });
    expect(lineOf(over, 280, 96).used).toBe(7);
    // the row's looms changed after a split: the split stays and shows the mismatch
    const fewer = reedUse({ ...plan, looms: plan.looms.map((r) => (r.fabricId === 'f_crepe' ? { ...r, looms: '10' } : r)) }, idx);
    expect(fewer.rows['f_crepe:lg2']).toMatchObject({ over: 4 });
    // not in master: vn on 96 (8 looms), crepe on 96 (6)
    expect(u.notInMaster.map((x) => [x.q.label, x.count, x.looms])).toEqual([['Viscose Nylon Dobby 60', 96, 8], ['Poly Crepe 60 (RFD)', 96, 6]]);
    expect(u.rows['f_vn:lg1'].parts).toEqual([{ count: 96, looms: 8, inMaster: false, isDefault: false, short: true }]);
    // a zero-loom plan uses nothing
    const zero = reedUse(planOf([['f_moss', 'lg1', 0]]), idx);
    expect(zero.widths[0].lines.every((l) => l.used === 0)).toBe(true);
    expect(zero.widths[0].noReed).toBeNull();
  });

  // 1.43.1: a split now stores its main reed as 'all' (takes the rest) and a figure for each other reed
  it('a stored choice: one reed = nothing (default) or all; two = main all + a figure for the other', () => {
    const idx = buildIndex(tables());
    const q = qualityIndex(idx).byMember.f_moss;
    const qr = qualityReeds(q, idx);
    expect([qr.def, qr.others]).toEqual([96, [88]]);
    let p = planOf([['f_moss', 'lg1', 14]]);
    p = withRowReeds(p, 'f_moss', 'lg1', [{ count: 88 }], qr);
    expect(p.reeds).toEqual({ 'f_moss:lg1': { 88: 'all' } });
    p = withRowReeds(p, 'f_moss', 'lg1', [{ count: 96, looms: '7' }, { count: 88, looms: '7' }], qr);
    expect(p.reeds).toEqual({ 'f_moss:lg1': { 96: 'all', 88: '7' } });
    expect(rowReeds(p, 'f_moss', 'lg1', 14, qr).parts.map((x) => [x.count, x.looms])).toEqual([[96, 7], [88, 7]]);
    p = withRowReeds(p, 'f_moss', 'lg1', [{ count: 96 }], qr);
    expect(p.reeds).toEqual({});
  });

  it('plan lines there and back; old plans without reed lines; cleanPlan moves and drops lines with their rows; the unsaved marker sees them', () => {
    const t = tables((x) => {
      x.Fabrics.push({ ...x.Fabrics.find((f) => f.id === 'f_pv'), id: 'f_pvr', finish: 'RFD', reed: '', price: 50 });
      x.FabricYarns.push({ id: 'l5r', fabric_id: 'f_pvr', side: 'warp', yarn_id: 'y_pv30', ends: 4560, sort: 1 }, { id: 'l6r', fabric_id: 'f_pvr', side: 'weft', yarn_id: 'y_fdy75', parts: 1, sort: 2 });
    });
    const idx = buildIndex(t);
    const plan = planOf([['f_moss', 'lg1', 14], ['f_vn', 'lg1', 8]], { 'f_moss:lg1': { 96: '7', 88: '7' }, 'f_vn:lg1': { 96: 'all' } });
    const lines = planToLines(plan);
    expect(lines.filter((l) => l.kind === 'reed')).toEqual([{ kind: 'reed', ref: 'f_moss:lg1:88', value: '7' }, { kind: 'reed', ref: 'f_moss:lg1:96', value: '7' }, { kind: 'reed', ref: 'f_vn:lg1:96', value: 'all' }]);
    const back = linesToPlan('u_2', lines.map((l, i) => ({ ...l, sort: i + 1 })));
    expect(back.reeds).toEqual(plan.reeds);
    expect(linesToPlan('u_2', planToLines(planOf([['f_moss', 'lg1', 3]])))).toMatchObject({ reeds: {} });
    // the marker
    expect(planSig(plan)).not.toBe(planSig({ ...plan, reeds: {} }));
    // cleanPlan: an RFD row moves to its greige quality with its lines; a gone group and a second row drop theirs
    const raw = planOf([['f_pvr', 'lg1b', 5], ['f_pv', 'lg1b', 2], ['f_moss', 'lg_gone', 3]], { 'f_pvr:lg1b': { 80: 'all' }, 'f_pv:lg1b': { 84: 'all' }, 'f_moss:lg_gone': { 88: 'all' } });
    const clean = cleanPlan(raw, idx);
    expect(clean.looms).toEqual([{ fabricId: 'f_pv', groupId: 'lg1b', looms: '5' }]);
    expect(clean.reeds).toEqual({ 'f_pv:lg1b': { 80: 'all' } });
  });

  it('a greige fabric with no reed takes its RFD copy\'s reed: they run on the same reed', () => {
    const idx = buildIndex(tables((x) => {
      x.Fabrics.find((f) => f.id === 'f_pv').reed = '';
      x.Fabrics.push({ ...x.Fabrics.find((f) => f.id === 'f_pv'), id: 'f_pvr', finish: 'RFD', reed: '84/3', price: 50 });
      x.FabricYarns.push({ id: 'l5r', fabric_id: 'f_pvr', side: 'warp', yarn_id: 'y_pv30', ends: 4560, sort: 1 }, { id: 'l6r', fabric_id: 'f_pvr', side: 'weft', yarn_id: 'y_fdy75', parts: 1, sort: 2 });
    }));
    const q = qualityIndex(idx).byMember.f_pv;
    expect(q.fabric.id).toBe('f_pv');
    expect(qualityReeds(q, idx)).toMatchObject({ def: 84, others: [] });
    const u = reedUse(planOf([['f_pv', 'lg1b', 6]]), idx);
    expect(lineOf(u, 190, 84).used).toBe(6);
    expect(u.widths[0].noReed).toBeNull();
    expect(u.rows['f_pv:lg1b'].parts[0]).toMatchObject({ count: 84, inMaster: true, isDefault: true });
  });

  it('a new default in master: no loom changes reed (7.4)', () => {
    const idx = buildIndex(tables());
    const plan = planOf([['f_moss', 'lg1', 10], ['f_moss', 'lg1b', 4], ['f_vn', 'lg1', 3]], { 'f_moss:lg1b': { 84: 'all' } });
    // 84 becomes Moss Crepe's default: the plain row on 96 (stored nothing) gets all on 96; the row all on 84 drops it
    const next = afterNewDefault(plan, 'f_moss', 96, 84);
    expect(next.reeds).toEqual({ 'f_moss:lg1': { 96: 'all' } });
    // a split stays as it is
    const split = afterNewDefault({ ...plan, reeds: { 'f_moss:lg1': { 96: '5', 84: '5' } } }, 'f_moss', 96, 84);
    expect(split.reeds['f_moss:lg1']).toEqual({ 96: '5', 84: '5' });
    // a quality with no reed before: rows that stored nothing follow the new default
    expect(afterNewDefault(planOf([['f_vn', 'lg1', 3]], { 'f_vn:lg1': { 80: 'all' } }), 'f_vn', null, 80).reeds).toEqual({});
  });
});

describe('photo import', () => {
  it('reads the REED header and the fixed column, "88/3", no slash, look-alike letters', () => {
    expect(columnRoles(['RUNNING', 'QUALITY', 'DATE-/\nREED', 'PLANNING', 'PRIPOSE PLANNING']).reed).toBe(2);
    expect(columnRoles(['QUALITY', 'X', 'Y', 'PLANNING']).reed).toBeNull();
    expect(readReedCell('88/3')).toEqual({ count: 88, epd: '3', raw: '88/3' });
    expect(readReedCell('96')).toMatchObject({ count: 96, epd: '' });
    expect(readReedCell('8O/3')).toMatchObject({ count: 80 });
    expect(readReedCell('')).toBeNull();
    expect(readReedCell('/3')).toBeNull();
  });

  it('applyImport: clears old reed lines; default = nothing, one other = all, two reeds on one row = a split (Ciramic Satin 96/5 and 88/5 → 7 and 7)', () => {
    const t = tables();
    const idx = buildIndex(t);
    const list = qualityIndex(idx).list;
    const groups = idx.loomGroupsByUnit.u_2;
    const old = planOf([['f_crepe', 'lg2', 3]], { 'f_crepe:lg2': { 96: 'all' } });
    const next = applyImport(old, [
      { fabricId: 'f_moss', groupId: 'lg1', looms: 7, rpm: null, reed: 96 },
      { fabricId: 'f_moss', groupId: 'lg1', looms: 7, rpm: null, reed: 88 },
      { fabricId: 'f_vn', groupId: 'lg1', looms: 8, rpm: null, reed: 88 }, // its default
      { fabricId: 'f_pv', groupId: 'lg1b', looms: 6, rpm: null, reed: 80 }, // another reed
      { fabricId: 'f_crepe', groupId: 'lg2', looms: 5, rpm: null, reed: null }, // unread: the default
      // one sheet row placed on two groups of a width: each part carries the row's reed
      { fabricId: 'f_geo', groupId: 'lg1', looms: 2, rpm: null, reed: 84 },
      { fabricId: 'f_geo', groupId: 'lg1b', looms: 3, rpm: null, reed: 84 },
    ], list, groups, idx);
    // 1.43.1: the split's main reed (the default, 96) is stored as 'all'
    expect(next.reeds).toEqual({ 'f_moss:lg1': { 96: 'all', 88: '7' }, 'f_pv:lg1b': { 80: 'all' }, 'f_geo:lg1': { 84: 'all' }, 'f_geo:lg1b': { 84: 'all' } });
    expect(next.looms.find((r) => r.fabricId === 'f_moss')).toEqual({ fabricId: 'f_moss', groupId: 'lg1', looms: '14' });
    // a quality with no reed and an unread part: those looms have no reed
    const t2 = tables((x) => { x.Fabrics.find((f) => f.id === 'f_pv').reed = ''; });
    const idx2 = buildIndex(t2);
    const n2 = applyImport(emptyPlan('u_2'), [{ fabricId: 'f_pv', groupId: 'lg1b', looms: 4, rpm: null, reed: 80 }, { fabricId: 'f_pv', groupId: 'lg1b', looms: 2, rpm: null, reed: null }], qualityIndex(idx2).list, groups, idx2);
    expect(n2.reeds).toEqual({ 'f_pv:lg1b': { 80: '4' } });
    expect(reedUse(n2, idx2).widths[0].noReed).toEqual({ looms: 2, qualities: ['PV Plain 60'] });
    // without idx (older callers): no reed lines
    expect(applyImport(old, [{ fabricId: 'f_moss', groupId: 'lg1', looms: 7, rpm: null, reed: 88 }], list, groups).reeds).toEqual({});
  });
});

describe('Planner PDF and Excel', () => {
  const plan = planOf([['f_moss', 'lg1', 14], ['f_vn', 'lg1', 8], ['f_crepe', 'lg2', 12], ['f_pv', 'lg2', 3]], { 'f_moss:lg1': { 96: '7', 88: '7' }, 'f_crepe:lg2': { 84: 'all' } });
  it('a Reed column after Looms and a Reeds block per width, in both versions, with no markers', () => {
    const idx = buildIndex(tables());
    const model = computePlan(plan, idx);
    const reeds = reedUse(plan, idx);
    expect(reedCell(reeds.rows['f_moss:lg1'])).toBe('96 × 7, 88 × 7');
    expect(reedCell(reeds.rows['f_vn:lg1'])).toBe('88');
    expect(reedCell(null)).toBe('—');
    // a reed ticked with 0 looms is left out of the cell
    expect(reedCell({ mode: 'split', parts: [{ count: 96, looms: 14 }, { count: 84, looms: 0 }] })).toBe('96 × 14');
    for (const money of [true, false]) {
      const rows = planWorkbookRows(model, { name: 'x', date: '2026-12-11' }, { money, reeds });
      expect(Object.keys(rows).slice(0, 3)).toEqual(['Summary', 'Looms', 'Reeds']);
      expect(Object.keys(rows.Looms[0]).slice(3, 5)).toEqual(['Looms', 'Reed']);
      expect(rows.Looms.map((r) => r.Reed)).toEqual(['96 × 7, 88 × 7', 88, 84, 76]);
      expect(rows.Reeds).toEqual([
        { 'Loom width cm': 190, 'Reed count': 88, Used: 15, Stock: 20, Left: 5, Note: '' },
        { 'Loom width cm': 190, 'Reed count': 96, Used: 7, Stock: 4, Left: -3, Note: 'short' },
        { 'Loom width cm': 190, 'Reed count': 100, Used: 0, Stock: 6, Left: 6, Note: '' },
        { 'Loom width cm': 280, 'Reed count': 76, Used: 3, Stock: '—', Left: '—', Note: 'no stock entered' },
        { 'Loom width cm': 280, 'Reed count': 84, Used: 12, Stock: '—', Left: '—', Note: 'no stock entered' },
        { 'Loom width cm': 280, 'Reed count': 96, Used: 0, Stock: 30, Left: 30, Note: '' },
        { 'Loom width cm': 280, 'Reed count': 100, Used: 0, Stock: 8, Left: 8, Note: '' },
      ]);
      // no "not in master" or "edited" marker anywhere
      expect(JSON.stringify(rows)).not.toMatch(/not in master|edited/i);
    }
    // every other figure unchanged: the workbook without the Reed column and Reeds sheet equals the one made without reeds
    const plain = planWorkbookRows(model, { name: 'x', date: '2026-12-11' });
    const withR = planWorkbookRows(model, { name: 'x', date: '2026-12-11' }, { reeds });
    const { Reeds, ...rest } = withR;
    expect({ ...rest, Looms: rest.Looms.map(({ Reed, ...r }) => r) }).toEqual(plain);
    expect(reedBlocks(null)).toEqual([]);
  });

  it('a no-reed row prints "—" and a No reed set line', () => {
    const t = tables((x) => { x.Fabrics.find((f) => f.id === 'f_pv').reed = ''; });
    const idx = buildIndex(t);
    const p = planOf([['f_pv', 'lg2', 3]]);
    const reeds = reedUse(p, idx);
    const rows = planWorkbookRows(computePlan(p, idx), { name: 'x', date: '2026-12-11' }, { money: false, reeds });
    expect(rows.Looms[0].Reed).toBe('—');
    expect(rows.Reeds.at(-1)).toEqual({ 'Loom width cm': 280, 'Reed count': 'No reed set', Used: 3, Stock: '—', Left: '—', Note: 'PV Plain 60' });
  });

  it('writes the PDF and the Excel file with reeds, full and without revenue', async () => {
    const saved = [];
    URL.createObjectURL = (b) => { saved.push(b); return 'blob:x'; };
    URL.revokeObjectURL = () => {};
    const names = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { names.push(this.download); });
    const idx = buildIndex(tables());
    const model = computePlan(plan, idx);
    const reeds = reedUse(plan, idx);
    const meta = { name: 'Reed plan', date: '2026-12-11' };
    await exportPlanPdf(model, meta, { reeds });
    await exportPlanPdf(model, meta, { money: false, reeds });
    await exportPlanXlsx(model, meta, { reeds });
    await exportPlanXlsx(model, meta, { money: false, reeds });
    expect(names).toHaveLength(4);
    expect(saved[0].size).toBeGreaterThan(5000);
    const out = process.env.EXPORT_OUT;
    if (out) for (let i = 0; i < saved.length; i++) fs.writeFileSync(`${out}/${names[i]}`, Buffer.from(await saved[i].arrayBuffer()));
  }, 90000);
});

async function open(hash, t) {
  if (t) localStorage.setItem('fm.demo.v1', JSON.stringify(t));
  window.location.hash = hash;
  await new Promise((r) => setTimeout(r, 20)); // jsdom fires hashchange a moment later
  render(<App />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
}

describe('the screens', () => {
  it('fabric editor: the reed opens from the text; a second reed under More details can be made the default; both rows and the text are saved', async () => {
    await open('#/fabric/f_pv/edit', tables());
    expect((await screen.findByLabelText('Reed count')).value).toBe('76');
    fireEvent.click(within(document.querySelector('#s-size')).getByText('More details'));
    fireEvent.click(screen.getByRole('button', { name: 'Add another reed' }));
    fireEvent.input(screen.getByLabelText('Other reed count'), { target: { value: '80' } });
    fireEvent.input(screen.getByLabelText('Ends per dent of reed 80'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Make reed 80 the default' }));
    expect(screen.getByLabelText('Reed count').value).toBe('80');
    expect(screen.getByLabelText('Ends per dent').value).toBe('2');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(getIndex().fabricsById.f_pv.reed).toBe('80/2'));
    expect(getIndex().reedsByFabric.f_pv.map((r) => [r.reed_count, r.ends_per_dent, r.is_default])).toEqual([[80, '2', true], [76, '', false]]);
    // the fabric page lists both, the default first
    cleanup();
    await open('#/fabric/f_pv/construction');
    const sec = await waitFor(() => { const h = screen.getByRole('heading', { name: 'Reeds' }); return h.closest('section'); });
    expect([...sec.querySelectorAll('.row')].map((r) => r.textContent)).toEqual(['Reed 80used by default2 ends per dent', 'Reed 76also runs on this']);
  });

  it('an editor save that leaves the reeds as they opened keeps a Sheet disagreement for the fabric page to settle', async () => {
    await open('#/fabric/f_moss/edit', tables((x) => { x.Fabrics.find((f) => f.id === 'f_moss').reed = '88/3'; }));
    await screen.findByText(/The Sheet says 88\/3/);
    fireEvent.click(within(document.querySelector('#s-name')).getByText('More details'));
    fireEvent.input(screen.getByLabelText('Design note'), { target: { value: 'Crepe weave, 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(getIndex().fabricsById.f_moss.design_note).toBe('Crepe weave, 2'));
    expect(getIndex().fabricsById.f_moss.reed_sheet).toBe('88/3');
    expect(getIndex().reedsByFabric.f_moss.map((r) => r.reed_count)).toEqual([96, 88]);
  });

  it('the same reed twice is refused on save', async () => {
    await open('#/fabric/f_moss/edit', tables());
    await screen.findByLabelText('Reed count');
    fireEvent.click(within(document.querySelector('#s-size')).getByText('More details'));
    fireEvent.input(screen.getByLabelText('Other reed count'), { target: { value: '96' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Reed 96 is already on this fabric');
  });

  it('the fabric page shows the amber line when the Sheet disagrees; Use it and Keep settle it', async () => {
    await open('#/fabric/f_moss', tables((x) => { x.Fabrics.find((f) => f.id === 'f_moss').reed = '88/3'; }));
    await screen.findByText(/The Sheet says/);
    fireEvent.click(screen.getByRole('button', { name: 'Use it' }));
    await waitFor(() => expect(getIndex().fabricsById.f_moss.reed).toBe('88/3'));
    expect(getIndex().reedsByFabric.f_moss.map((r) => [r.reed_count, r.ends_per_dent, r.is_default])).toEqual([[88, '3', true], [96, '', false]]);
    expect(screen.queryByText(/The Sheet says/)).toBeNull();
  });

  it('delete and restore bring the reed rows back', async () => {
    await open('#/fabric/f_moss', tables());
    fireEvent.click(await screen.findByRole('button', { name: /Delete fabric/ }));
    await answer(true);
    await waitFor(() => expect(getIndex().fabricsById.f_moss).toBeUndefined());
    expect(getIndex().reedsByFabric.f_moss).toBeUndefined();
    await waitFor(() => expect(window.location.hash).toBe('#/fabrics')); // the page of the deleted fabric closes by itself
    cleanup();
    await open('#/settings');
    await waitFor(() => expect(screen.getAllByText('Moss Crepe 60').length).toBeGreaterThan(0), { timeout: 3000 });
    fireEvent.click(screen.getAllByText('Moss Crepe 60')[0]);
    await answer(true);
    await waitFor(() => expect(getIndex().fabricsById.f_moss).toBeTruthy());
    expect(getIndex().reedsByFabric.f_moss.map((r) => r.reed_count)).toEqual([96, 88]);
  });

  it('unit edit: reed stock per width; removing the last 280 group asks, then drops that stock; unit delete drops all stock', async () => {
    await open('#/unit/u_2/edit', tables());
    await screen.findByText('Reed stock');
    fireEvent.input(screen.getByLabelText('Reeds of 88 at 190 cm'), { target: { value: '18' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(getIndex().reedStockByUnit.u_2.find((r) => r.id === 'rs1').qty).toBe(18));
    cleanup();
    await open('#/unit/u_2');
    expect(await screen.findByText(/88 × 18.*96 × 4.*100 × 6/)).toBeTruthy();
    // removing the 280 group: its stock goes after the confirm
    const idx = getIndex();
    await saveUnit(idx.unitsById.u_2, idx.loomGroupsByUnit.u_2.filter((g) => g.id !== 'lg2'), idx.tfoTypesByUnit.u_2);
    expect(getIndex().reedStockByUnit.u_2.map((r) => r.width_cm)).toEqual([190, 190, 190]);
  });

  it('Planner: the Reeds part, the reeds of a row and the pop-up split; Save to master as another reed', async () => {
    const draft = planOf([['f_moss', 'lg1', 14], ['f_vn', 'lg1', 8]]);
    localStorage.setItem('fm.planner.v1', JSON.stringify({ unitId: 'u_2', drafts: { u_2: { plan: draft, planId: null, name: '', date: '', savedSig: '' } }, assignedOnly: false, showMoney: true, allFigures: false }));
    await open('#/planner', tables());
    const part = async (n) => { fireEvent.click(within(await waitFor(() => { const e = document.querySelector('.ptabs'); expect(e).toBeTruthy(); return e; })).getByRole('button', { name: n })); };
    const openRow = async (n) => { fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${n}`) })); };
    await part('Reeds');
    const card = await screen.findByLabelText('Reeds 190 cm');
    // 96: 14 of 4, so 10 short; 88: 8 of 20
    expect(within(card).getByLabelText('Reed 96: 14 of 4, 10 short')).toBeTruthy();
    expect(within(card).getByLabelText('Reed 88: 8 of 20, 12 left')).toBeTruthy();
    await part('Looms');
    await openRow('Moss Crepe 60');
    fireEvent.click(await screen.findByRole('button', { name: 'Change reed Moss Crepe 60' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Reed 88' }));
    // 1.43.1: the main reed (96) takes the rest, shown as text; only 88 gets a box
    await waitFor(() => expect(screen.getByLabelText('Reed 96 takes the rest').textContent).toContain('14 looms'));
    expect(screen.queryByLabelText('Looms on reed 96')).toBeNull();
    fireEvent.input(screen.getByLabelText('Looms on reed 88'), { target: { value: '10' } });
    await waitFor(() => expect(JSON.parse(localStorage.getItem('fm.planner.v1')).drafts.u_2.plan.reeds).toEqual({ 'f_moss:lg1': { 96: 'all', 88: '10' } }));
    await waitFor(() => expect(screen.getByLabelText('Reed 96 takes the rest').textContent).toContain('4 looms'));
    // a reed not on the fabric, typed
    fireEvent.input(screen.getByLabelText('Other reed count'), { target: { value: '84' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(JSON.parse(localStorage.getItem('fm.planner.v1')).drafts.u_2.plan.reeds['f_moss:lg1']).toEqual({ 96: 'all', 88: '10', 84: '0' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Reed 84' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Reed 96' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    // one reed left (88, not the default): stored as all
    await waitFor(() => expect(JSON.parse(localStorage.getItem('fm.planner.v1')).drafts.u_2.plan.reeds).toEqual({ 'f_moss:lg1': { 88: 'all' } }));
    // Viscose Nylon onto 96: amber, Save to master as another reed
    await openRow('Viscose Nylon Dobby 60');
    fireEvent.click(await screen.findByRole('button', { name: 'Change reed Viscose Nylon Dobby 60' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Reed 96' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Reed 88' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save reed 96 of Viscose Nylon Dobby 60 to master' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add as another reed' }));
    await waitFor(() => expect((getIndex().reedsByFabric.f_vn || []).map((r) => [r.reed_count, r.is_default])).toEqual([[88, true], [96, false]]));
    expect(JSON.parse(localStorage.getItem('fm.planner.v1')).drafts.u_2.plan.reeds['f_vn:lg1']).toEqual({ 96: 'all' });
  });

  it('Planner: Make it the default keeps every loom on its reed; Save all saves the rest', async () => {
    // let the last test's closing pop-ups finish their history steps first (jsdom shares one history)
    await new Promise((r) => setTimeout(r, 300));
    const draft = planOf([['f_moss', 'lg1', 10], ['f_moss', 'lg1b', 4], ['f_vn', 'lg1', 8], ['f_geo', 'lg1b', 2]], { 'f_moss:lg1b': { 84: 'all' }, 'f_vn:lg1': { 96: 'all' }, 'f_geo:lg1b': { 80: 'all' } });
    localStorage.setItem('fm.planner.v1', JSON.stringify({ unitId: 'u_2', drafts: { u_2: { plan: draft, planId: null, name: '', date: '', savedSig: '' } }, assignedOnly: false, showMoney: true, allFigures: false }));
    await open('#/planner', tables());
    // the row on the 190 cm Plain looms (lg1b) is the one on reed 84
    fireEvent.click((await screen.findAllByRole('button', { name: /^Moss Crepe 60/ }))[1]);
    fireEvent.click(await screen.findByRole('button', { name: 'Save reed 84 of Moss Crepe 60 to master' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Make it the default' }));
    await waitFor(() => expect(getIndex().reedsByFabric.f_moss.map((r) => [r.reed_count, r.is_default])).toEqual([[84, true], [96, false], [88, false]]));
    await waitFor(() => expect(JSON.parse(localStorage.getItem('fm.planner.v1')).drafts.u_2.plan.reeds['f_moss:lg1']).toEqual({ 96: 'all' }));
    expect(JSON.parse(localStorage.getItem('fm.planner.v1')).drafts.u_2.plan.reeds['f_moss:lg1b']).toBeUndefined();
    // Save all: Viscose Nylon 96 and Georgette 80 (Georgette's text 120 stays its default)
    fireEvent.click(within(document.querySelector('.ptabs')).getByRole('button', { name: 'Reeds' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save all' }));
    const t = await answer(true);
    expect(t).toBe('Save 2 reeds to master?');
    await waitFor(() => expect((getIndex().reedsByFabric.f_geo || []).map((r) => [r.reed_count, r.is_default])).toEqual([[120, true], [80, false]]));
    expect(getIndex().reedsByFabric.f_vn.map((r) => r.reed_count)).toEqual([88, 96]);
    expect(screen.queryByRole('button', { name: 'Save all' })).toBeNull();
  });
});
