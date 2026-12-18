// @vitest-environment node
// Backend v20 (faster saves, 18 Dec 2026): a batch reads the tabs it touches with one batchGet, works everything out in
// memory and writes with one batchUpdate (all or nothing); only changed cells are written; saveId makes a resend safe;
// guard refuses an edit that would overwrite a change made on another device (G1); refusals carry a code; the tab check
// is skipped while the schema matches; the timing log waits in CacheService.
import { describe, it, expect, beforeEach } from 'vitest';
import { loadCodeGs } from './mockGas.js';
import { sampleTables } from '../src/sampleData.js';

let gas;
let key;

const fresh = (opts = {}) => {
  const g = loadCodeGs({ sheetsApi: true, ...opts });
  const k = g.ctx.setup();
  return { g, k };
};
const seed = (g, k) => {
  const t = sampleTables();
  const ops = Object.entries(t).filter(([, rows]) => rows.length).map(([table, rows]) => ({ op: 'upsert', table, rows }));
  const r = g.post({ action: 'batch', key: k, ops });
  expect(r.ok).toBe(true);
  return t;
};
const rowsOf = (g, name) => g.ss.getSheetByName(name).data.slice(1).filter((r) => r.some((v) => v !== '' && v !== undefined));
const bootstrap = (g, k) => g.post({ action: 'bootstrap', key: k });
// every tab with times blanked, so two runs made a few ms apart can be compared
const snapshot = (g) => Object.fromEntries(g.sheets.map((s) => [s.name, s.data.map((r) => r.map((v) => (typeof v === 'string' && /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(v) ? '<time>' : v)))]));

beforeEach(() => {
  ({ g: gas, k: key } = fresh());
  seed(gas, key);
  gas.calls.batchGet = 0;
  gas.calls.batchUpdate = 0;
  gas.calls.requests = [];
});

describe('v20 one read and one write per save', () => {
  it('a fabric edit reads once, writes once, and the Change log line goes in the same write', () => {
    const t = bootstrap(gas, key).tables;
    gas.calls.batchGet = 0;
    const f = t.Fabrics[0];
    const logBefore = rowsOf(gas, 'Change log').length;
    const r = gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'Fabrics', rows: [{ ...f, price: 123 }] }] });
    expect(r.ok).toBe(true);
    expect(gas.calls.batchGet).toBe(1);
    expect(gas.calls.batchUpdate).toBe(1);
    expect(rowsOf(gas, 'Change log').length).toBe(logBefore + 1);
    // only the cells that changed: price, updated_at, updated_by (one run of cells per changed stretch) + the log line
    const reqs = gas.calls.requests[0];
    const cells = reqs.filter((q) => q.updateCells).reduce((n, q) => n + q.updateCells.rows[0].values.length, 0);
    expect(cells).toBeLessThanOrEqual(3);
    expect(reqs.filter((q) => q.appendCells)).toHaveLength(1);
    expect(bootstrap(gas, key).tables.Fabrics.find((x) => x.id === f.id).price).toBe(123);
  });

  it('a save with nothing to change writes nothing at all', () => {
    const t = bootstrap(gas, key).tables;
    const r = gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'Fabrics', rows: [t.Fabrics[0]] }] });
    expect(r.ok).toBe(true);
    expect(gas.calls.batchUpdate).toBe(0);
  });

  it('writes the same rows and Change log lines as the tab-by-tab path, for a run of everyday saves', () => {
    const run = (g, k) => {
      const t = bootstrap(g, k).tables;
      const f = t.Fabrics[0];
      const lines = t.FabricYarns.filter((l) => l.fabric_id === f.id);
      const u = t.Units[0];
      const groups = t.LoomGroups.filter((x) => x.unit_id === u.id);
      const y = t.Yarns.find((x) => x.kind !== 'tpm');
      const steps = [
        // price change with a sale rate history row, a line changed, a line removed, a new line
        [{ op: 'upsert', table: 'Fabrics', rows: [{ ...f, price: 77, sale_date: '2026-12-18' }] },
          { op: 'upsert', table: 'SaleRates', rows: [{ id: 'sr_t1', fabric_id: f.id, rate: 77, effective_date: '2026-12-18' }] },
          { op: 'upsert', table: 'FabricYarns', rows: [{ ...lines[0], ends: 4321 }, { id: 'l_t1', fabric_id: f.id, side: 'weft', yarn_id: y.id, parts: 1, pattern: '2S:2Z', sort: 9 }] },
          ...(lines.length > 1 ? [{ op: 'delete', table: 'FabricYarns', ids: [lines[lines.length - 1].id] }] : [])],
        // a yarn rate, then its check (review)
        [{ op: 'upsert', table: 'YarnRates', rows: [{ id: 'r_t1', yarn_id: y.id, rate: 250, effective_date: '2026-12-01', reviewed_on: '' }] }],
        [{ op: 'upsert', table: 'YarnRates', rows: [{ id: 'r_t1', reviewed_on: '2026-12-18' }] }],
        // a unit edit: loom group changed, one removed, a new one, reed stock
        [{ op: 'upsert', table: 'Units', rows: [{ ...u, notes: 'v20 test' }] },
          { op: 'upsert', table: 'LoomGroups', rows: [{ ...groups[0], looms: 33 }, { id: 'lg_t1', unit_id: u.id, make: 'Toyota', reed_width_cm: 340, shedding: 'Cam', looms: 4 }] },
          ...(groups.length > 1 ? [{ op: 'delete', table: 'LoomGroups', ids: [groups[groups.length - 1].id] }] : []),
          { op: 'upsert', table: 'ReedStock', rows: [{ id: 'rs_t1', unit_id: u.id, width_cm: 340, reed_count: 80, qty: 6 }] }],
        // a plan saved, then saved again: its lines removed and written anew in one request (rows go and come in one tab)
        [{ op: 'upsert', table: 'TfoBalancePlans', rows: [{ id: 'bp_t1', unit_id: u.id, plan_date: '2026-12-18', name: 'P', notes: '', summary: '{}' }] },
          { op: 'upsert', table: 'TfoBalanceLines', rows: [1, 2, 3].map((i) => ({ id: `bl_a${i}`, plan_id: 'bp_t1', kind: 'loom', ref: `r${i}`, value: i, sort: i })) }],
        [{ op: 'delete', table: 'TfoBalanceLines', ids: ['bl_a1', 'bl_a2', 'bl_a3'] },
          { op: 'upsert', table: 'TfoBalancePlans', rows: [{ id: 'bp_t1', unit_id: u.id, plan_date: '2026-12-18', name: 'P2', notes: '', summary: '{}' }] },
          { op: 'upsert', table: 'TfoBalanceLines', rows: [1, 2].map((i) => ({ id: `bl_b${i}`, plan_id: 'bp_t1', kind: 'loom', ref: `s${i}`, value: i * 2, sort: i })) }],
        // reeds on a fabric, then the default moved
        [{ op: 'upsert', table: 'FabricReeds', rows: [{ id: 'fr_t1', fabric_id: f.id, reed_count: 80, ends_per_dent: '3', is_default: true, sort: 1 }, { id: 'fr_t2', fabric_id: f.id, reed_count: 88, ends_per_dent: '', is_default: false, sort: 2 }] }],
        [{ op: 'upsert', table: 'FabricReeds', rows: [{ id: 'fr_t1', is_default: false, sort: 2 }, { id: 'fr_t2', is_default: true, sort: 1 }] }],
      ];
      return steps.map((ops) => {
        const r = g.post({ action: 'batch', key: k, ops });
        return { ok: r.ok, error: r.error || '', rows: JSON.stringify(r.ops).replace(/"\d{4}-\d\d-\d\dT[^"]*"/g, '"<time>"') };
      });
    };
    const slow = fresh({ sheetsApi: false });
    seed(slow.g, slow.k);
    const a = run(gas, key);
    const b = run(slow.g, slow.k);
    expect(a.every((x) => x.ok)).toBe(true);
    expect(a).toEqual(b);
    const sa = snapshot(gas);
    const sb = snapshot(slow.g);
    expect(Object.keys(sa).sort()).toEqual(Object.keys(sb).sort());
    for (const name of Object.keys(sa)) expect([name, sa[name]]).toEqual([name, sb[name]]);
  });
});

describe('v20 refusals and failures', () => {
  it('a refused save carries code refused and writes nothing', () => {
    const before = snapshot(gas);
    const r = gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'YarnRates', rows: [{ id: 'r_x', yarn_id: 'y_nope', rate: 10, effective_date: '2026-12-01' }] }] });
    expect(r.ok).toBe(false);
    expect(r.code).toBe('refused');
    expect(gas.calls.batchUpdate).toBe(0);
    expect(snapshot(gas)).toEqual(before);
  });

  it('a write that fails part-way (cut off) writes nothing, says busy, and the version moves on', () => {
    const t = bootstrap(gas, key).tables;
    const before = snapshot(gas);
    gas.opts.failUpdate = 'Service Spreadsheets timed out while accessing document';
    const r = gas.post({ action: 'batch', key, saveId: 'q_cut1', ops: [{ op: 'upsert', table: 'Fabrics', rows: [{ ...t.Fabrics[0], price: 999 }] }] });
    expect(r.ok).toBe(false);
    expect(r.code).toBe('busy');
    expect(snapshot(gas)).toEqual(before);
    expect(gas.props.DATA_VERSION.charAt(0)).not.toBe('w');
    // the app sends it again with the same saveId: it goes through once
    const again = gas.post({ action: 'batch', key, saveId: 'q_cut1', ops: [{ op: 'upsert', table: 'Fabrics', rows: [{ ...t.Fabrics[0], price: 999 }] }] });
    expect(again.ok).toBe(true);
    expect(again.repeated).toBeUndefined();
    expect(bootstrap(gas, key).tables.Fabrics[0].price).toBe(999);
  });

  it('a resend of a save that went through (its answer was lost) gets the first answer and writes nothing again', () => {
    const t = bootstrap(gas, key).tables;
    const ops = [{ op: 'upsert', table: 'Fabrics', rows: [{ ...t.Fabrics[0], price: 555 }] }, { op: 'upsert', table: 'SaleRates', rows: [{ id: 'sr_r1', fabric_id: t.Fabrics[0].id, rate: 555, effective_date: '2026-12-18' }] }];
    const first = gas.post({ action: 'batch', key, saveId: 'q_lost1', ops });
    expect(first.ok).toBe(true);
    const log = rowsOf(gas, 'Change log').length;
    const writes = gas.calls.batchUpdate;
    const second = gas.post({ action: 'batch', key, saveId: 'q_lost1', ops });
    expect(second.ok).toBe(true);
    expect(second.repeated).toBe(true);
    expect(second.ops).toEqual(first.ops);
    expect(second.prev).toBe('');
    expect(gas.calls.batchUpdate).toBe(writes);
    expect(rowsOf(gas, 'Change log').length).toBe(log);
    expect(rowsOf(gas, 'SaleRates').filter((r) => r[0] === 'sr_r1')).toHaveLength(1);
  });

  it('a lock that times out is busy (sent again), not refused', () => {
    gas.ctx.LockService.getScriptLock = () => ({ waitLock() { throw new Error('Lock timeout: another process was holding the lock for too long.'); }, releaseLock() {} });
    const r = gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'Units', rows: [{ id: 'u_x', name: 'X' }] }] });
    expect(r.ok).toBe(false);
    expect(r.code).toBe('busy');
  });
});

describe('v20 guard (G1): an edit made before a change on another device', () => {
  const setup = () => {
    const t = bootstrap(gas, key).tables;
    const f = t.Fabrics[0];
    return { t, f, seen: f.updated_at };
  };

  it('passes when the row has not moved since the device saw it', () => {
    const { f, seen } = setup();
    const r = gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'Fabrics', rows: [{ ...f, price: 61 }] }], guard: [{ table: 'Fabrics', id: f.id, updated_at: seen }] });
    expect(r.ok).toBe(true);
  });

  it('refuses (stale) when someone changed it since and this save sends other values; nothing written', () => {
    const { f, seen } = setup();
    expect(gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'Fabrics', rows: [{ id: f.id, price: 70 }] }] }).ok).toBe(true); // the laptop
    const before = snapshot(gas);
    const r = gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'Fabrics', rows: [{ ...f, notes: 'phone' }] }], guard: [{ table: 'Fabrics', id: f.id, updated_at: seen }] });
    expect(r.ok).toBe(false);
    expect(r.code).toBe('stale');
    expect(r.error).toBe('Changed on another device.');
    expect(snapshot(gas)).toEqual(before);
  });

  it('lets through a row sent exactly as it now is (a resend after the first one landed)', () => {
    const { f, seen } = setup();
    const row = { ...f, price: 88 };
    expect(gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'Fabrics', rows: [row] }] }).ok).toBe(true);
    const r = gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'Fabrics', rows: [row] }], guard: [{ table: 'Fabrics', id: f.id, updated_at: seen }] });
    expect(r.ok).toBe(true);
  });

  it('refuses an edit of a row deleted meanwhile (it would come back half empty) and a delete of a changed row', () => {
    const { t } = setup();
    const line = t.FabricYarns[0];
    expect(gas.post({ action: 'batch', key, ops: [{ op: 'delete', table: 'FabricYarns', ids: [line.id] }] }).ok).toBe(true);
    const r = gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'FabricYarns', rows: [{ id: line.id, ends: 10 }] }], guard: [{ table: 'FabricYarns', id: line.id, updated_at: line.updated_at }] });
    expect(r.code).toBe('stale');
    expect(r.error).toBe('Deleted on another device.');
    expect(rowsOf(gas, 'FabricYarns').some((x) => x[0] === line.id)).toBe(false);
    // removing a row that is already gone is fine
    expect(gas.post({ action: 'batch', key, ops: [{ op: 'delete', table: 'FabricYarns', ids: [line.id] }], guard: [{ table: 'FabricYarns', id: line.id, updated_at: line.updated_at }] }).ok).toBe(true);
    const rate = t.YarnRates[0];
    expect(gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'YarnRates', rows: [{ id: rate.id, rate: 1 + Number(rate.rate) }] }] }).ok).toBe(true);
    const del = gas.post({ action: 'batch', key, ops: [{ op: 'delete', table: 'YarnRates', ids: [rate.id] }], guard: [{ table: 'YarnRates', id: rate.id, updated_at: rate.updated_at }] });
    expect(del.code).toBe('stale');
  });

  it('works on the tab-by-tab path too', () => {
    const slow = fresh({ sheetsApi: false });
    seed(slow.g, slow.k);
    const f = bootstrap(slow.g, slow.k).tables.Fabrics[0];
    expect(slow.g.post({ action: 'batch', key: slow.k, ops: [{ op: 'upsert', table: 'Fabrics', rows: [{ id: f.id, price: 71 }] }] }).ok).toBe(true);
    const r = slow.g.post({ action: 'batch', key: slow.k, ops: [{ op: 'upsert', table: 'Fabrics', rows: [{ ...f, notes: 'phone' }] }], guard: [{ table: 'Fabrics', id: f.id, updated_at: f.updated_at }] });
    expect(r.code).toBe('stale');
  });
});

describe('v20 tabs, dates and ids', () => {
  it('skips the tab list while the schema matches, and still puts back a tab deleted by hand', () => {
    let lists = 0;
    const real = gas.ss.getSheets;
    gas.ss.getSheets = () => { lists += 1; return real(); };
    bootstrap(gas, key);
    gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'Units', rows: [{ id: 'u_y', name: 'Y' }] }] });
    expect(lists).toBe(0);
    gas.ss.getSheets = real;
    // ReedStock deleted by hand: the next save that needs it makes it again
    const sheets = gas.ss.getSheets();
    sheets.splice(sheets.findIndex((s) => s.name === 'ReedStock'), 1);
    const r = gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'ReedStock', rows: [{ id: 'rs_y', unit_id: 'u_y', width_cm: 190, reed_count: 80, qty: 2 }] }] });
    expect(r.ok).toBe(true);
    expect(rowsOf(gas, 'ReedStock')).toHaveLength(1);
  });

  it('a tab made again by hand (new sheet id) after the ids were kept: the write is sent again with the new id', () => {
    gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'Units', rows: [{ id: 'u_z', name: 'Z' }] }] }); // ids cached
    const sh = gas.ss.getSheetByName('Units');
    sh.sheetId = 987654; // same tab, new id
    const r = gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'Units', rows: [{ id: 'u_z', name: 'Z2' }] }] });
    expect(r.ok).toBe(true);
    expect(rowsOf(gas, 'Units').find((x) => x[0] === 'u_z')[1]).toBe('Z2');
  });

  it('a date cell stored as a real date is left as it is when another cell of its row changes', () => {
    const t = bootstrap(gas, key).tables;
    const sh = gas.ss.getSheetByName('SaleRates');
    const head = sh.data[0];
    const sr = t.SaleRates[0];
    const r = sh.data.findIndex((x) => x[0] === sr.id);
    const dc = head.indexOf('effective_date');
    const real = new Date(Date.UTC(2026, 10, 26, 18, 30)); // 27 Nov 2026, midnight in India
    sh.data[r][dc] = real;
    const got = gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'SaleRates', rows: [{ id: sr.id, rate: 4242 }] }] });
    expect(got.ok).toBe(true);
    expect(sh.data[r][dc]).toBe(real); // never written
    expect(got.ops[0].rows[0].effective_date).toBe('2026-11-27');
    expect(sh.data[r][head.indexOf('rate')]).toBe(4242);
  });

  it('text stays text: a value that looks like a date, a number or a formula is written as plain text', () => {
    const f = bootstrap(gas, key).tables.Fabrics[0];
    gas.post({ action: 'batch', key, ops: [{ op: 'upsert', table: 'Fabrics', rows: [{ id: f.id, notes: '=1+1', design_note: '12/5' }] }] });
    const cells = gas.calls.requests.flat().filter((q) => q.updateCells).flatMap((q) => q.updateCells.rows[0].values);
    expect(cells.some((c) => c.userEnteredValue && c.userEnteredValue.stringValue === '=1+1')).toBe(true);
    expect(cells.some((c) => c.userEnteredValue && c.userEnteredValue.stringValue === '12/5')).toBe(true);
  });
});

describe('v20 timing log in CacheService', () => {
  it('keeps lines in the cache and writes the property every 20 calls; perfReport sees both', () => {
    delete gas.props.PERF_LOG;
    gas.cache.delete('PERF_BUF');
    for (let i = 0; i < 5; i++) gas.post({ action: 'version', key });
    expect(gas.props.PERF_LOG).toBeUndefined();
    expect(gas.cache.get('PERF_BUF').split('\n')).toHaveLength(5);
    expect(gas.ctx.perfReport().join('\n')).toMatch(/version: 5 calls/);
    for (let i = 0; i < 15; i++) gas.post({ action: 'version', key });
    expect(gas.props.PERF_LOG.split('\n')).toHaveLength(20);
    expect(gas.cache.has('PERF_BUF')).toBe(false);
    expect(gas.ctx.perfReport().join('\n')).toMatch(/version: 20 calls/);
  });
});
