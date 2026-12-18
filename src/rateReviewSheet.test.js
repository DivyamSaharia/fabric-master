// 1.36.0 yarn rate review against a fake Sheet web app: offline (17), a check on a row that is gone (17a),
// and an older script whose meta has no "backend" field (17c).
// 1.47.0: a check is an edit of a row already in the Sheet, so it shows at once and is sent through the save queue:
// offline it waits on the device and goes when the signal is back; a refusal comes back as a "Not saved" banner.
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { canReview, confirmRate, getIndex, getState, init, refresh, retrySaves, reviewInfo, saveYarn, OLD_SCRIPT_REVIEW } from './store.js';
import { today } from './schema.js';

const server = {
  tables: {
    Yarns: [{ id: 'y1', name: '60/24 SIZED', kind: 'base' }],
    YarnRates: [{ id: 'r1', yarn_id: 'y1', rate: 742, effective_date: '2026-10-20', reviewed_on: '', reviewed_by: '' }],
    Fabrics: [{ id: 'f1', name: 'Gajji Silk', reed_space_in: 64, ppi: 80 }],
    FabricYarns: [{ id: 'l1', fabric_id: 'f1', side: 'warp', yarn_id: 'y1', ends: 4000 }],
  },
  meta: { backend: 16, reviewDays: 30, me: { name: 'Owner', role: 'owner' } },
  offline: false,
  gone: false,
};

beforeAll(async () => {
  global.fetch = vi.fn(async (_url, opts) => {
    if (server.offline) throw new TypeError('Failed to fetch');
    const body = JSON.parse(opts.body);
    if (body.action === 'bootstrap') return { json: async () => ({ ok: true, tables: JSON.parse(JSON.stringify(server.tables)), meta: server.meta }) };
    if (body.action === 'batch') {
      if (server.gone) {
        server.tables.YarnRates = [];
        return { json: async () => ({ ok: false, error: 'That rate no longer exists.' }) };
      }
      return { json: async () => ({ ok: true, ops: body.ops }) };
    }
    return { json: async () => ({ ok: true }) };
  });
  localStorage.clear();
  localStorage.setItem('fm.settings.v1', JSON.stringify({ mode: 'sheet', url: 'https://script.example/exec', key: 'test' }));
  await init();
});

describe('review against the Sheet', () => {
  it('counts from the Sheet copy and allows review on backend 16', () => {
    expect(canReview()).toBe(true);
    expect(reviewInfo().list.count).toBe(1);
  });

  it('17: offline: the check shows at once, waits on the device (Not saved yet) and goes when the signal is back', async () => {
    server.offline = true;
    await confirmRate('y1');
    expect(getState().tables.YarnRates[0].reviewed_on).toBe(today());
    expect(reviewInfo().list.count).toBe(0);
    await vi.waitFor(() => expect(getState().save.phase).toBe('waiting'));
    expect(getState().save.pending).toBe(1);
    expect(getState().save.error).toMatch(/No connection to your Google Sheet/);
    server.offline = false;
    await retrySaves();
    expect(getState().save.pending).toBe(0);
    expect(getState().save.phase).toBe('saved');
    expect(getState().tables.YarnRates[0].reviewed_on).toBe(today());
  });

  it('17a: a check on a rate deleted on another device: Not saved banner, and the app reloads the list', async () => {
    server.tables.YarnRates[0].reviewed_on = '';
    await refresh();
    server.gone = true;
    await confirmRate('y1');
    await vi.waitFor(() => expect(getState().save.refused).toHaveLength(1));
    expect(getState().save.refused[0]).toMatchObject({ label: 'Rate check of 60/24 SIZED', error: 'That rate no longer exists.' });
    expect(getState().save.refused[0].reopen.path).toBe('/yarns/review');
    await vi.waitFor(() => expect(getState().tables.YarnRates).toEqual([]));
    expect(reviewInfo().list.noRate.map((x) => x.yarn.id)).toEqual(['y1']);
    server.gone = false;
  });

  it('17c: a script whose meta has no backend field: review is off, warnings still shown; a normal rate save still works', async () => {
    server.tables.YarnRates = [{ id: 'r1', yarn_id: 'y1', rate: 742, effective_date: '2026-10-20' }];
    server.meta = { me: { name: 'Owner', role: 'owner' } };
    await refresh();
    expect(canReview()).toBe(false);
    expect(reviewInfo().list.count).toBe(1);
    await expect(confirmRate('y1')).rejects.toThrow(OLD_SCRIPT_REVIEW);
    await saveYarn(getIndex().yarnsById.y1, 750, '2026-11-30');
    expect(getIndex().ratesByYarn.y1[0]).toMatchObject({ rate: 750, effective_date: '2026-11-30' });
    await vi.waitFor(() => expect(getState().save.pending).toBe(0));
  });
});
