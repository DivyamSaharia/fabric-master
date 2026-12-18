// @vitest-environment node
// Backend v18 (reeds, 1.43.0): FabricReeds and ReedStock tabs, id prefixes, the reed checks of checkSave_ (whole counts
// 20–200, stock of 0 or more, no duplicates after the request), chat saves of reed rows, Deleted and Restore.
import { describe, it, expect, beforeEach } from 'vitest';
import { loadCodeGs } from './mockGas.js';
import { sampleTables } from '../src/sampleData.js';

let gas;
let key;

const seedAll = () => {
  const t = sampleTables();
  const ops = Object.entries(t).filter(([, rows]) => rows.length).map(([table, rows]) => ({ op: 'upsert', table, rows }));
  const r = gas.post({ action: 'batch', key, ops });
  expect(r.ok).toBe(true);
  return t;
};
const tables = () => gas.post({ action: 'bootstrap', key }).tables;
const head = (name) => gas.ss.getSheetByName(name).data[0];

beforeEach(() => {
  gas = loadCodeGs({ sheetsApi: !!globalThis.FM_SHEETS_API });
  key = gas.ctx.setup();
});

describe('v18 reeds', () => {
  it('makes both tabs with their columns and sends them on load; backend 18', () => {
    seedAll();
    expect(head('FabricReeds')).toEqual(['id', 'fabric_id', 'reed_count', 'ends_per_dent', 'is_default', 'sort', 'updated_at', 'updated_by']);
    expect(head('ReedStock')).toEqual(['id', 'unit_id', 'width_cm', 'reed_count', 'qty', 'updated_at', 'updated_by']);
    const b = gas.post({ action: 'bootstrap', key });
    expect(b.meta.backend).toBe(20);
    expect(b.tables.FabricReeds.map((r) => [r.fabric_id, Number(r.reed_count), String(r.ends_per_dent), r.is_default])).toEqual([['f_crepe', 100, '', true], ['f_vn', 88, '', true], ['f_moss', 96, '', true], ['f_moss', 88, '2', false]]);
    expect(b.tables.ReedStock).toHaveLength(5);
  });

  it('gives fr_ and rs_ ids to rows sent without one, and keeps ends per dent as text ("1234")', () => {
    seedAll();
    const r = gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'FabricReeds', rows: [{ id: 'fr_new1', fabric_id: 'f_pv', reed_count: 76, ends_per_dent: '1234', is_default: true, sort: 1 }] }] });
    expect(r.ok).toBe(true);
    const row = tables().FabricReeds.find((x) => x.id === 'fr_new1');
    expect(String(row.ends_per_dent)).toBe('1234');
    expect(gas.ctx.ID_PREFIX.FabricReeds).toBe('fr');
    expect(gas.ctx.ID_PREFIX.ReedStock).toBe('rs');
  });

  it('refuses a second reed row with the same fabric and count, and the same unit, width and count; writes nothing', () => {
    seedAll();
    const before = tables().FabricReeds.length;
    const dup = gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'FabricReeds', rows: [{ id: 'frx', fabric_id: 'f_moss', reed_count: 88, ends_per_dent: '', is_default: false, sort: 3 }] }] });
    expect(dup.error).toBe('This reed is already on the fabric: 88.');
    expect(tables().FabricReeds.length).toBe(before);
    expect(gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'ReedStock', rows: [{ id: 'rsx', unit_id: 'u_2', width_cm: 190, reed_count: 96, qty: 2 }] }] }).error).toBe('This reed is already in the stock of that loom width: 96.');
    // same count at another width: a separate stock
    expect(gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'ReedStock', rows: [{ id: 'rsx', unit_id: 'u_2', width_cm: 280, reed_count: 88, qty: 2 }] }] }).ok).toBe(true);
    // a swap of two counts in one request, and a delete + re-add, are fine
    expect(gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'FabricReeds', rows: [{ id: 'fr3', reed_count: 88, is_default: true }, { id: 'fr4', reed_count: 96, is_default: false }] }] }).ok).toBe(true);
    expect(gas.post({ action: 'batch', key, ops: [{ op: 'delete', table: 'FabricReeds', ids: ['fr4'] }, { op: 'upsert', table: 'FabricReeds', rows: [{ id: 'fr9', fabric_id: 'f_moss', reed_count: 96, ends_per_dent: '', is_default: false, sort: 2 }] }] }).ok).toBe(true);
  });

  it('refuses a reed count that is not a whole number from 20 to 200, and stock below 0 or not whole', () => {
    seedAll();
    for (const n of [76.5, 500, 10, '', 'x']) {
      const r = gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'FabricReeds', rows: [{ id: 'frn', fabric_id: 'f_pv', reed_count: n, is_default: true }] }] });
      expect(r.error).toMatch(/whole number from 20 to 200/);
    }
    for (const q of [-1, 1.5, '']) {
      const r = gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'ReedStock', rows: [{ id: 'rsn', unit_id: 'u_2', width_cm: 280, reed_count: 84, qty: q }] }] });
      expect(r.error).toMatch(/0 or more/);
    }
    expect(gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'ReedStock', rows: [{ id: 'rsn', unit_id: 'u_2', width_cm: 280, reed_count: 84, qty: 0 }] }] }).ok).toBe(true);
  });

  it('a chat save may add or change reed rows, never remove them', () => {
    seedAll();
    const add = gas.post({ action: 'batch', key, via: 'chat', ops: [
      { op: 'upsert', table: 'Fabrics', rows: [{ id: 'f_pv', reed: '80/3' }] },
      { op: 'upsert', table: 'FabricReeds', rows: [{ id: 'fr_c1', fabric_id: 'f_pv', reed_count: 80, ends_per_dent: '3', is_default: true, sort: 1 }] },
    ] });
    expect(add.ok).toBe(true);
    const gone = gas.post({ action: 'batch', key, via: 'chat', ops: [{ op: 'upsert', table: 'Fabrics', rows: [{ id: 'f_pv', reed: '' }] }, { op: 'delete', table: 'FabricReeds', ids: ['fr_c1'] }] });
    expect(gone.error).toBe('The chat can\'t remove rows from FabricReeds.');
    // reed stock is not a chat table
    expect(gas.post({ action: 'batch', key, via: 'chat', ops: [{ op: 'upsert', table: 'ReedStock', rows: [{ id: 'rsc', unit_id: 'u_2', width_cm: 280, reed_count: 84, qty: 1 }] }] }).error).toBe('The chat can\'t change ReedStock.');
  });

  it('a fabric delete copies its reed rows to Deleted; Restore puts them back', () => {
    seedAll();
    const d = gas.post({ action: 'chatDelete', key, deleteId: 'd_reed001', kind: 'fabric', id: 'f_moss', from: 'page' });
    expect(d.ok).toBe(true);
    expect(d.counts.FabricReeds).toBe(2);
    expect(tables().FabricReeds.some((r) => r.fabric_id === 'f_moss')).toBe(false);
    const back = gas.post({ action: 'chatRestore', key, deleteId: 'd_reed001' });
    expect(back.ok).toBe(true);
    expect(tables().FabricReeds.filter((r) => r.fabric_id === 'f_moss').map((r) => Number(r.reed_count)).sort()).toEqual([88, 96]);
  });

  it('logs reed and stock changes under their fabric and unit', () => {
    seedAll();
    gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'FabricReeds', rows: [{ id: 'fr_l1', fabric_id: 'f_pv', reed_count: 80, ends_per_dent: '3', is_default: true, sort: 1 }] }, { op: 'upsert', table: 'ReedStock', rows: [{ id: 'rs1', qty: 18 }] }] });
    const log = gas.ss.getSheetByName('Change log').data.slice(1).map((r) => r.join(' | ')).join('\n');
    expect(log).toMatch(/PV Plain 60 \| reed 80\/3 added as the default/);
    expect(log).toMatch(/Unit 2.*reed stock 190 cm, reed 88: Reeds 20 → 18/);
  });
});
