// 1.47.0 faster saving: an edit of something already in the Sheet shows at once and is sent in the background, in
// order, through a queue kept on the device; unsent edits survive closing the app; a refused edit comes back as a
// "Not saved" banner that can open the editor again with the edits; new fabrics, new yarns, deletes and the Chatbot
// still wait for the Sheet (after the queue). Tested against a fake Sheet web app that behaves like backend v20.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/preact';

const URL_ = 'https://script.example/exec';
let server;

function freshServer() {
  return {
    tables: {
      Yarns: [{ id: 'y1', name: '75D Polyester FDY', kind: 'base', updated_at: 'T0' }, { id: 'y2', name: '30s Viscose', kind: 'base', updated_at: 'T0' }],
      YarnRates: [{ id: 'r1', yarn_id: 'y1', rate: 200, effective_date: '2026-11-01', reviewed_on: '', updated_at: 'T0' }],
      Units: [{ id: 'u1', name: 'Weavelon 2', cost_per_pick: 0.21, updated_at: 'T0' }],
      Fabrics: [{ id: 'f1', name: 'Gajji Silk', reed_space_in: 64, ppi: 80, price: 50, weave: 'Plain', finish: 'Greige', updated_at: 'T0' }, { id: 'f2', name: 'Natural Crape', reed_space_in: 67, ppi: 72, price: 60, weave: 'Plain', finish: 'Greige', updated_at: 'T0' }],
      FabricYarns: [{ id: 'l1', fabric_id: 'f1', side: 'warp', yarn_id: 'y1', ends: 4000, updated_at: 'T0' }, { id: 'l2', fabric_id: 'f1', side: 'weft', yarn_id: 'y2', parts: 1, updated_at: 'T0' }],
      Assignments: [],
      SaleRates: [],
    },
    backend: 20,
    offline: false,
    gate: null, // a promise the batch waits for (a slow network)
    refuse: null, // { code, error } for the next batch
    cutOff: false, // the next batch is written, but the answer never arrives
    seq: 0,
    batches: [], // every batch body, in the order it arrived
    inFlight: 0,
    maxInFlight: 0,
    saves: {}, // saveId → ops sent back (backend v20 never writes a save twice)
    version: 'v0',
  };
}

function applyServer(body) {
  const t = server.tables;
  // G1: refuse a row that moved on when this save sends other values for it
  for (const g of body.guard || []) {
    const cur = (t[g.table] || []).find((r) => r.id === g.id);
    const incoming = body.ops.filter((o) => o.table === g.table && o.op === 'upsert').flatMap((o) => o.rows).find((r) => r.id === g.id);
    if (!cur) { if (incoming) return { ok: false, code: 'stale', error: 'Deleted on another device.' }; continue; }
    if (String(cur.updated_at || '') === String(g.updated_at || '')) continue;
    const differs = incoming && Object.keys(incoming).some((k) => !['id', 'updated_at', 'updated_by', 'created_at', 'created_by', 'reviewed_by'].includes(k) && String(incoming[k] ?? '') !== String(cur[k] ?? '')); // STAMPS are never compared (as in backend v20)
    if (differs || body.ops.some((o) => o.op === 'delete' && o.table === g.table && o.ids.includes(g.id))) return { ok: false, code: 'stale', error: 'Changed on another device.' };
  }
  const stamp = `T${(server.seq += 1)}`;
  const out = [];
  for (const op of body.ops) {
    const rows = t[op.table] || (t[op.table] = []);
    if (op.op === 'upsert') {
      const sent = [];
      for (const r of op.rows) {
        const i = rows.findIndex((x) => x.id === r.id);
        const merged = { ...(i >= 0 ? rows[i] : {}), ...r, updated_at: stamp, updated_by: 'Owner' };
        if (i >= 0) rows[i] = merged; else rows.push(merged);
        sent.push(merged);
      }
      out.push({ op: 'upsert', table: op.table, rows: sent });
    } else {
      t[op.table] = rows.filter((x) => !op.ids.includes(x.id));
      out.push(op);
    }
  }
  const prev = server.version;
  server.version = `v${server.seq}`;
  return { ok: true, ops: out, version: server.version, prev };
}

function installFetch() {
  global.fetch = vi.fn(async (_url, opts) => {
    if (server.offline) throw new TypeError('Failed to fetch');
    const body = JSON.parse(opts.body);
    const reply = (data) => ({ json: async () => JSON.parse(JSON.stringify(data)) });
    if (body.action === 'bootstrap') return reply({ ok: true, tables: server.tables, meta: { backend: server.backend, me: { name: 'Owner', role: 'owner' } }, version: server.version });
    if (body.action === 'version') return reply({ ok: true, version: server.version });
    if (body.action === 'batch') {
      server.inFlight += 1;
      server.maxInFlight = Math.max(server.maxInFlight, server.inFlight);
      try {
        server.batches.push(body);
        if (server.gate) await server.gate;
        if (server.offline) throw new TypeError('Failed to fetch');
        if (body.saveId && server.saves[body.saveId]) return reply({ ok: true, ops: server.saves[body.saveId], version: server.version, prev: '', repeated: true });
        if (server.refuse) { const r = server.refuse; server.refuse = null; return reply({ ok: false, ...r }); }
        const res = applyServer(body);
        if (res.ok && body.saveId) server.saves[body.saveId] = res.ops;
        if (server.cutOff) { server.cutOff = false; throw new TypeError('Failed to fetch'); }
        return reply(res);
      } finally {
        server.inFlight -= 1;
      }
    }
    return reply({ ok: true });
  });
}

// A fresh copy of the app each time (as if it was opened again), with the same device storage.
async function openApp() {
  vi.resetModules();
  const store = await import('./store.js');
  await store.init();
  return store;
}

beforeEach(() => {
  cleanup();
  server = freshServer();
  installFetch();
  localStorage.clear();
  localStorage.setItem('fm.settings.v1', JSON.stringify({ mode: 'sheet', url: URL_, key: 'test' }));
});

const fabric = (store, id) => store.getState().tables.Fabrics.find((f) => f.id === id);
const linesOf = (store, id) => store.getIndex().linesByFabric[id] || [];

describe('1.47.0 an edit shows at once and saves in the background', () => {
  it('the screen changes before the Sheet answers; Saving… then Saved; the Sheet ends up with it', async () => {
    const store = await openApp();
    let release;
    server.gate = new Promise((r) => { release = r; });
    const t0 = Date.now();
    await store.saveFabric({ ...fabric(store, 'f1'), price: 55 }, linesOf(store, 'f1'), []);
    expect(Date.now() - t0).toBeLessThan(500);
    expect(fabric(store, 'f1').price).toBe(55); // shown at once
    expect(store.getState().save).toMatchObject({ phase: 'saving', pending: 1 });
    expect(server.tables.Fabrics[0].price).toBe(50); // not in the Sheet yet
    release();
    server.gate = null;
    await vi.waitFor(() => expect(store.getState().save.pending).toBe(0));
    expect(store.getState().save.phase).toBe('saved');
    expect(server.tables.Fabrics.find((f) => f.id === 'f1').price).toBe(55);
    expect(fabric(store, 'f1').updated_by).toBe('Owner'); // the Sheet's own rows came back
    // a price change also writes the sale rate history row, in the same save
    expect(server.tables.SaleRates.some((r) => r.fabric_id === 'f1' && r.rate === 55)).toBe(true);
  });

  it('edits go one at a time, in the order they were made', async () => {
    const store = await openApp();
    let release;
    server.gate = new Promise((r) => { release = r; });
    await store.saveFabric({ ...fabric(store, 'f1'), price: 51 }, linesOf(store, 'f1'), []);
    await store.saveFabric({ ...fabric(store, 'f2'), price: 61 }, linesOf(store, 'f2'), []);
    await store.saveFabric({ ...fabric(store, 'f1'), price: 52 }, linesOf(store, 'f1'), []);
    expect(store.getState().save.pending).toBe(3);
    expect(fabric(store, 'f1').price).toBe(52);
    release();
    server.gate = null;
    await vi.waitFor(() => expect(store.getState().save.pending).toBe(0));
    expect(server.maxInFlight).toBe(1);
    expect(server.batches.map((b) => b.ops[0].rows[0].price)).toEqual([51, 61, 52]);
    expect(server.tables.Fabrics.find((f) => f.id === 'f1').price).toBe(52);
  });

  it('a second edit of the same fabric is not refused as "changed elsewhere" after the first one lands', async () => {
    const store = await openApp();
    let release;
    server.gate = new Promise((r) => { release = r; });
    await store.saveFabric({ ...fabric(store, 'f1'), price: 57 }, linesOf(store, 'f1'), []);
    await store.saveFabric({ ...fabric(store, 'f1'), notes: 'second' }, linesOf(store, 'f1'), []);
    release();
    server.gate = null;
    await vi.waitFor(() => expect(store.getState().save.pending).toBe(0));
    expect(store.getState().save.refused).toEqual([]);
    expect(server.batches[0].guard).toEqual(expect.arrayContaining([{ table: 'Fabrics', id: 'f1', updated_at: 'T0' }]));
    expect(server.batches[1].guard.find((g) => g.table === 'Fabrics').updated_at).toBe('T1'); // moved on with the first save
    expect(server.tables.Fabrics.find((f) => f.id === 'f1')).toMatchObject({ price: 57, notes: 'second' });
  });

  it('checks on the device still stop a bad edit at once (nothing queued)', async () => {
    const store = await openApp();
    await expect(store.saveFabric({ ...fabric(store, 'f2'), name: 'Gajji Silk', reed_space_in: 64 }, linesOf(store, 'f2'), [])).rejects.toThrow(/already in the master/);
    expect(store.getState().save.pending).toBe(0);
    expect(server.batches).toHaveLength(0);
  });
});

describe('1.47.0 no signal, closing the app, cut-off saves', () => {
  it('offline: Not saved yet, kept on the device; the app closed and opened again sends it', async () => {
    let store = await openApp();
    server.offline = true;
    await store.saveFabric({ ...fabric(store, 'f2'), price: 66 }, linesOf(store, 'f2'), []);
    await vi.waitFor(() => expect(store.getState().save.phase).toBe('waiting'));
    expect(store.getState().save.error).toMatch(/No connection/);
    expect(fabric(store, 'f2').price).toBe(66);
    // closed and opened again, still offline: the edit is still on screen and still waiting
    store = await openApp();
    expect(fabric(store, 'f2').price).toBe(66);
    expect(store.getState().save.pending).toBe(1);
    // opened again with a signal: it goes by itself
    server.offline = false;
    store = await openApp();
    await vi.waitFor(() => expect(store.getState().save.pending).toBe(0));
    expect(server.tables.Fabrics.find((f) => f.id === 'f2').price).toBe(66);
    expect(fabric(store, 'f2').price).toBe(66);
  });

  it('a cut-off save (written, answer lost) is sent again with the same saveId and written only once', async () => {
    const store = await openApp();
    server.cutOff = true;
    await store.saveFabric({ ...fabric(store, 'f1'), price: 58 }, linesOf(store, 'f1'), []);
    await vi.waitFor(() => expect(store.getState().save.phase).toBe('waiting'));
    expect(server.tables.Fabrics.find((f) => f.id === 'f1').price).toBe(58); // the Sheet has it
    const writes = server.seq;
    await store.retrySaves();
    expect(store.getState().save.pending).toBe(0);
    expect(server.batches).toHaveLength(2);
    expect(server.batches[1].saveId).toBe(server.batches[0].saveId);
    expect(server.seq).toBe(writes); // nothing written the second time
    expect(store.getState().save.refused).toEqual([]);
    expect(fabric(store, 'f1').price).toBe(58);
  });

  it('a save that waits (a new fabric) goes after the queue; with no signal it fails as before and nothing is lost', async () => {
    const store = await openApp();
    server.offline = true;
    await store.saveFabric({ ...fabric(store, 'f1'), price: 59 }, linesOf(store, 'f1'), []);
    await expect(store.saveFabric({ name: 'Tissue', reed_space_in: 50, ppi: 70, weave: 'Plain', finish: 'Greige' }, [{ side: 'warp', yarn_id: 'y1', ends: 3000 }], [])).rejects.toThrow(/No connection/);
    expect(store.getState().tables.Fabrics.some((f) => f.name === 'Tissue')).toBe(false);
    server.offline = false;
    const id = await store.saveFabric({ name: 'Tissue', reed_space_in: 50, ppi: 70, weave: 'Plain', finish: 'Greige' }, [{ side: 'warp', yarn_id: 'y1', ends: 3000 }], []);
    expect(store.getState().save.pending).toBe(0);
    expect(server.batches.map((b) => (b.ops[0].rows[0].id === 'f1' ? 'edit' : 'new'))).toEqual(['edit', 'new']); // the queued edit first (attempts with no signal never reach the Sheet)
    expect(server.tables.Fabrics.some((f) => f.id === id)).toBe(true);
  });
});

describe('1.47.0 refused saves', () => {
  it('refused: taken off the screen, Not saved banner with the editor draft; later edits still go', async () => {
    const store = await openApp();
    let release;
    server.gate = new Promise((r) => { release = r; });
    server.refuse = { code: 'refused', error: 'That yarn no longer exists.' };
    const draft = { f: { ...fabric(store, 'f1'), price: 99 }, lines: linesOf(store, 'f1'), unitIds: [], beams: {}, reeds: [] };
    await store.saveFabric({ ...fabric(store, 'f1'), price: 99 }, linesOf(store, 'f1'), [], undefined, undefined, { draft });
    await store.saveFabric({ ...fabric(store, 'f2'), price: 62 }, linesOf(store, 'f2'), []);
    expect(fabric(store, 'f1').price).toBe(99);
    release();
    server.gate = null;
    await vi.waitFor(() => expect(store.getState().save.pending).toBe(0));
    expect(fabric(store, 'f1').price).toBe(50); // back to what the Sheet holds
    expect(fabric(store, 'f2').price).toBe(62);
    const r = store.getState().save.refused;
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ label: 'Changes to Gajji Silk 64', error: 'That yarn no longer exists.' });
    expect(r[0].reopen).toMatchObject({ kind: 'fabric', id: 'f1', path: '/fabric/f1/edit' });
    // Open: the editor takes the draft once
    store.setReopenDraft(r[0].reopen);
    expect(store.takeDraft('fabric', 'f1').f.price).toBe(99);
    expect(store.takeDraft('fabric', 'f1')).toBe(null);
    store.dismissRefused(r[0].id);
    expect(store.getState().save.refused).toEqual([]);
  });

  it('changed on another device in between (A): refused as stale, nothing overwritten, a full load follows', async () => {
    const store = await openApp();
    server.offline = true;
    await store.saveFabric({ ...fabric(store, 'f2'), price: 64 }, linesOf(store, 'f2'), []);
    await vi.waitFor(() => expect(store.getState().save.phase).toBe('waiting'));
    // the laptop changes the same fabric meanwhile
    Object.assign(server.tables.Fabrics.find((f) => f.id === 'f2'), { price: 70, updated_at: 'T99' });
    server.offline = false;
    const loadsBefore = global.fetch.mock.calls.filter((c) => JSON.parse(c[1].body).action === 'bootstrap').length;
    await store.retrySaves();
    expect(store.getState().save.refused[0]).toMatchObject({ label: 'Changes to Natural Crape 67', error: 'Someone changed it on another device since.' });
    expect(server.tables.Fabrics.find((f) => f.id === 'f2').price).toBe(70);
    await vi.waitFor(() => expect(fabric(store, 'f2').price).toBe(70));
    expect(global.fetch.mock.calls.filter((c) => JSON.parse(c[1].body).action === 'bootstrap').length).toBeGreaterThan(loadsBefore);
  });

  it('an older script (backend 19) gets no guard; the refusal without a code still counts as refused', async () => {
    server.backend = 19;
    const store = await openApp();
    server.refuse = { error: 'A yarn rate can\'t be dated after today (2026-12-30).' };
    await store.saveFabric({ ...fabric(store, 'f1'), price: 53 }, linesOf(store, 'f1'), []);
    await vi.waitFor(() => expect(store.getState().save.refused).toHaveLength(1));
    expect(server.batches[0].guard).toBeUndefined();
    expect(server.batches[0].saveId).toMatch(/^q_/);
  });

  it('a key that stops working pauses the queue (nothing thrown away)', async () => {
    const store = await openApp();
    server.refuse = { code: 'auth', error: 'Wrong API key, or this key no longer has access.' };
    await store.saveFabric({ ...fabric(store, 'f1'), price: 54 }, linesOf(store, 'f1'), []);
    await vi.waitFor(() => expect(store.getState().save.phase).toBe('paused'));
    expect(store.getState().save.pending).toBe(1);
    expect(fabric(store, 'f1').price).toBe(54);
    await store.refresh(); // the key works again (a load goes through): what waited is sent
    await vi.waitFor(() => expect(store.getState().save.pending).toBe(0));
    expect(server.tables.Fabrics.find((f) => f.id === 'f1').price).toBe(54);
  });

  it('switching to another Sheet drops edits waiting for this one', async () => {
    const store = await openApp();
    server.offline = true;
    await store.saveFabric({ ...fabric(store, 'f1'), price: 56 }, linesOf(store, 'f1'), []);
    await vi.waitFor(() => expect(store.getState().save.phase).toBe('waiting'));
    expect(store.unsentEdits()).toBe(1);
    server.offline = false;
    await store.saveSettings({ mode: 'sheet', url: 'https://script.example/other', key: 'k2' });
    expect(store.unsentEdits()).toBe(0);
    expect(server.batches.every((b) => b.ops[0].rows[0].price !== 56 || server.tables.Fabrics[0].price !== 56)).toBe(true);
  });
});

describe('1.47.0 what stays as before', () => {
  it('demo mode saves at once and keeps its toasts', async () => {
    localStorage.setItem('fm.settings.v1', JSON.stringify({ mode: 'demo' }));
    const store = await openApp();
    const f = store.getState().tables.Fabrics[0];
    await store.saveFabric({ ...f, notes: 'demo' }, store.getIndex().linesByFabric[f.id] || [], []);
    expect(store.getState().save.pending).toBe(0);
    expect(store.getState().toast.message).toBe('Fabric saved');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('a yarn edit, a unit edit and a rate check are queued; a new yarn waits', async () => {
    const store = await openApp();
    let release;
    server.gate = new Promise((r) => { release = r; });
    const y = store.getIndex().yarnsById.y1;
    await store.saveYarn({ ...y, notes: 'x' }, null, null);
    await store.saveUnit({ ...store.getIndex().unitsById.u1, notes: 'y' }, [], [], undefined);
    expect(store.getState().save.pending).toBe(2);
    release();
    server.gate = null;
    await vi.waitFor(() => expect(store.getState().save.pending).toBe(0));
    const id = await store.saveYarn({ name: '40s Lenzing', kind: 'base' }, 300, '2026-12-01');
    expect(server.tables.Yarns.some((x) => x.id === id)).toBe(true);
    expect(store.getState().save.pending).toBe(0);
  });
});

describe('1.47.0 review fixes', () => {
  it('a load that lands while an edit is on its way is not applied, so the next edit of that row is not refused', async () => {
    const store = await openApp();
    let release;
    server.gate = new Promise((r) => { release = r; });
    await store.saveFabric({ ...fabric(store, 'f1'), price: 57 }, linesOf(store, 'f1'), []);
    await store.saveFabric({ ...fabric(store, 'f1'), notes: 'second' }, linesOf(store, 'f1'), []);
    await vi.waitFor(() => expect(server.batches).toHaveLength(1)); // the first edit is with the Sheet
    // the Sheet has written it (answer not back yet) and a full load reads it meanwhile
    Object.assign(server.tables.Fabrics.find((f) => f.id === 'f1'), { price: 57, updated_at: 'T50' });
    server.version = 'v50';
    await store.refresh();
    release();
    server.gate = null;
    await vi.waitFor(() => expect(store.getState().save.pending).toBe(0));
    expect(store.getState().save.refused).toEqual([]);
    expect(server.batches[1].guard.find((g) => g.table === 'Fabrics').updated_at).toBe('T1'); // moved on with the first save's answer
    expect(server.tables.Fabrics.find((f) => f.id === 'f1')).toMatchObject({ price: 57, notes: 'second' });
  });

  it('wording: two waiting edits "go by themselves"; an edit screen shows only its own refusal', async () => {
    const store = await openApp();
    const { SaveStrip } = await import('./saveStatus.jsx');
    render(<SaveStrip />);
    server.offline = true;
    await store.saveFabric({ ...fabric(store, 'f1'), price: 51 }, linesOf(store, 'f1'), []);
    await store.saveFabric({ ...fabric(store, 'f2'), price: 61 }, linesOf(store, 'f2'), []);
    expect(await screen.findByText(/2 changes wait on this device and go by themselves/)).toBeTruthy();
    server.offline = false;
    await store.retrySaves();
    // two refusals, one per fabric
    for (const [id, price] of [['f1', 52], ['f2', 62]]) {
      server.refuse = { code: 'stale', error: 'Changed on another device.' };
      await store.saveFabric({ ...fabric(store, id), price }, linesOf(store, id), [], undefined, undefined, { draft: { f: { ...fabric(store, id), price }, lines: linesOf(store, id), unitIds: [], beams: {}, reeds: [] } });
      await vi.waitFor(() => expect(store.getState().save.pending).toBe(0));
    }
    expect(await screen.findByText(/Not saved: Changes to Natural Crape 67\./)).toBeTruthy();
    expect(screen.getByText(/1 more not saved, shown next/)).toBeTruthy();
    location.hash = '#/fabric/f1/edit';
    expect(await screen.findByText(/Not saved: Changes to Gajji Silk 64\./)).toBeTruthy();
    expect(screen.queryByText(/Natural Crape/)).toBe(null);
    location.hash = '#/fabric/f2';
    expect(await screen.findByText(/Not saved: Changes to Natural Crape 67\./)).toBeTruthy();
    location.hash = '#/fabrics';
  });
});

describe('1.47.0 the indicator', () => {
  it('shows Saving…, then Saved; Not saved yet with Retry; a refused save with Open edits', async () => {
    const store = await openApp();
    const { SaveChip, SaveStrip } = await import('./saveStatus.jsx');
    const Both = () => (<div><SaveStrip /><SaveChip /></div>);
    let release;
    server.gate = new Promise((r) => { release = r; });
    render(<Both />);
    await store.saveFabric({ ...fabric(store, 'f1'), price: 52 }, linesOf(store, 'f1'), []);
    expect(await screen.findByText('Saving…')).toBeTruthy();
    release();
    server.gate = null;
    expect(await screen.findByText('Saved')).toBeTruthy();
    server.offline = true;
    await store.saveFabric({ ...fabric(store, 'f2'), price: 63 }, linesOf(store, 'f2'), []);
    expect(await screen.findByText(/Not saved yet:/)).toBeTruthy();
    server.offline = false;
    fireEvent.click(screen.getByText('Retry'));
    await vi.waitFor(() => expect(store.getState().save.pending).toBe(0));
    server.refuse = { code: 'refused', error: 'This fabric is already in the master: Natural Crape 67' };
    const draft = { f: { ...fabric(store, 'f1'), notes: 'z' }, lines: linesOf(store, 'f1'), unitIds: [], beams: {}, reeds: [] };
    await store.saveFabric({ ...fabric(store, 'f1'), notes: 'z' }, linesOf(store, 'f1'), [], undefined, undefined, { draft });
    expect(await screen.findByText(/Not saved: Changes to Gajji Silk 64\./)).toBeTruthy();
    expect(screen.getByText(/already in the master/)).toBeTruthy();
    fireEvent.click(screen.getByText('Open edits'));
    expect(location.hash).toBe('#/fabric/f1/edit');
    expect(store.takeDraft('fabric', 'f1').f.notes).toBe('z');
    expect(screen.queryByText(/Not saved:/)).toBe(null);
  });
});
