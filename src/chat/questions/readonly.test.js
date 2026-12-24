// I10 / I3 for questions (build spec 8.5): every one of the 86 types, run through resolveQuestion with a sample slot set,
// writes nothing: no backend write, no store save or setter, no learned name, no device setting, tables unchanged.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const calls = [];
vi.mock('../../api.js', async (orig) => {
  const m = await orig();
  const WRITES = ['batch', 'chatDelete', 'chatRestore', 'saveChatNames', 'saveSheetNames', 'uploadPhoto', 'deletePhoto', 'setAi', 'setReviewDays'];
  return { ...m, demoBackend: () => { const b = m.demoBackend(); for (const k of WRITES) { const f = b[k]; b[k] = async (...a) => { calls.push(`backend.${k}`); return f.apply(b, a); }; } return b; } };
});
vi.mock('../../store.js', async (orig) => {
  const m = await orig();
  const out = { ...m };
  for (const k of ['commit', 'chatCommit', 'chatDeleteItem', 'chatRestoreItem', 'saveChatNames', 'setTempPrice', 'setTempRate', 'setTempDelta', 'setTempRpm', 'saveFabric', 'saveYarn', 'savePlan', 'setReviewDays']) {
    out[k] = (...a) => { calls.push(`store.${k}`); return m[k](...a); };
  }
  return out;
});

import { getState, resetDemo } from '../../store.js';
import { local } from '../../storage.js';
import { checkQuestion } from '../keys.js';
import { ORDER, QTYPES } from './types.js';
import { masterIndex } from './index.js';
import { newQDraft, resolveQuestion } from './answer.js';
import { tablesB, LOG, TODAY } from './cards.b.fixture.js';

const F = (n) => ({ fabrics: [n] });
const SLOTS = {
  F1: F('Poly Crepe'), F2: F('Poly Crepe'), F3: F('Poly Crepe'), F4: F('Poly Crepe'), F5: { ...F('Poly Crepe'), date: '1 Sep' }, F6: { ...F('Poly Crepe'), date: '1 Sep' },
  F7: { ...F('Poly Crepe'), numbers: { rate: '50' } }, F8: { ...F('Poly Crepe'), yarn: '75D Polyester FDY', numbers: { change: '+10' } }, F9: { ...F('Poly Crepe'), numbers: { rpm: '650' } },
  F10: { ...F('Poly Crepe'), field: 'tpm_delta', numbers: { value: '60' } }, F11: { ...F('Poly Crepe'), unit: 'Unit 2' }, F12: F('Poly Crepe'), F13: F('Poly Crepe'), F14: F('Poly Crepe'),
  F15: F('Moss Crepe'), F16: F('PV Plain'), F17: F('Poly Crepe'), F18: F('Poly Crepe'), F19: { ...F('Poly Crepe'), numbers: { looms: '20' } }, F20: F('Poly Crepe'), F21: F('Georgette'),
  F22: F('Poly Crepe'), F23: F('Viscose Nylon Dobby'), F24: F('Georgette'), F25: F('Poly Crepe'), F26: F('PV Plain'), F27: F('Poly Crepe'), F28: F('Poly Crepe'),
  O1: { ...F('Poly Crepe'), numbers: { metres: '50000' } }, O2: { ...F('Moss Crepe'), numbers: { metres: '30000', looms: '10' } }, O3: { ...F('PV Plain'), yarn: '30s PV', numbers: { kg: '2000' } },
  O4: { ...F('Georgette'), numbers: { metres_per_day: '5000' } }, O5: { ...F('Poly Crepe'), numbers: { metres: '20000', rate: '50' } },
  C1: { fabrics: ['Poly Crepe', 'Moss Crepe'], unit: 'Unit 2' }, C2: { fabrics: ['Poly Crepe', 'Georgette'] }, C3: { numbers: { n: '5' } }, C4: {}, C5: { date: '1 Sep' },
  C6: { yarn: '75D Polyester FDY', numbers: { change: '+10' } }, C7: { unit: 'Unit 2' },
  L1: { yarn: '75D Polyester FDY' }, L2: { filters: { weave: 'dobby' } }, L3: { ranges: [{ field: 'pick', min: '60', max: '90' }] }, L4: { reed: '96' }, L5: { words: 'crepe' },
  L6: { field: 'rpm_280' }, L7: { numbers: { days: '30' } }, L8: {}, L9: {}, L10: { unit: 'Unit 2', width: '190' }, L11: {},
  Y1: { yarn: '75D Polyester FDY' }, Y2: { yarn: '75D Polyester FDY', date: '1 Aug' }, Y3: { yarn: '75D Polyester FDY', date: '1 Sep' }, Y4: { period: 'this month' }, Y5: {}, Y6: { which: 'both' },
  Y7: { yarn: '30s Viscose' }, Y8: { yarn: '75D Polyester FDY' }, Y9: { yarn: '75D Polyester FDY 2000 TPM S/Z' }, Y10: { words: '75D' },
  U1: { unit: 'Unit 2' }, U2: {}, U3: { unit: 'Unit 2' }, U4: { yarn: '75D Polyester FDY 2000 TPM S/Z' }, U5: {}, U6: { unit: 'Unit 2' }, U7: { unit: 'Unit 2' },
  P1: {}, P2: { plans: ['latest'], unit: 'Unit 2' }, P3: { unit: 'Unit 2' }, P4: { unit: 'Unit 2', which: 'consumption' }, P5: { plans: ['Plan 10 Dec', 'Max realisation'] }, P6: {},
  P7: { unit: 'Unit 2' }, P8: F('Poly Crepe'), P9: { unit: 'Unit 2' },
  H1: F('Poly Crepe'), H2: { period: 'this week' }, H3: { yarn: '20D Nylon' }, H4: {}, H5: { which: 'all' }, H6: {},
  A1: { words: 'reed stock' }, A2: { words: 'VATAV' }, A3: {}, A4: {},
};

beforeEach(async () => {
  localStorage.clear();
  await resetDemo();
  calls.length = 0;
});

describe('questions write nothing (I3, I10)', () => {
  it('every type has a sample slot set here', () => {
    expect(ORDER.filter((id) => !SLOTS[id])).toEqual([]);
  });
  it('all 87 types answer or ask without one write', () => {
    const set = vi.spyOn(local, 'set');
    const tables = tablesB();
    const before = JSON.stringify(tables);
    const stBefore = JSON.stringify(getState().tables);
    const mi = masterIndex(tables);
    const kinds = {};
    for (const type of ORDER) {
      const qd = newQDraft(checkQuestion({ ...SLOTS[type], type }), '', QTYPES[type].needs.length ? { log: LOG, deleted: [{ deleteId: 'd1', kind: 'fabric', name: 'Old Satin 50', who: 'Demo', when: '2026-12-11T10:00:00Z', state: 'done' }] } : {});
      const r = resolveQuestion(qd, { mi, aliases: [], now: TODAY, reviewDays: 30, lastSync: '2026-12-12T04:11:00Z', owner: true, planner: null });
      kinds[type] = r.type;
      expect(r.broken, type).toBeFalsy();
      if (r.type === 'answer') expect(r.card.blocks.length, type).toBeGreaterThan(0);
    }
    expect(Object.values(kinds).filter((k) => k === 'offmenu')).toEqual([]);
    expect(calls).toEqual([]);
    expect(set.mock.calls.filter(([k]) => k !== 'chat-state' && k !== 'fm.chat.draft.v1')).toEqual([]);
    expect(JSON.stringify(tables)).toBe(before);
    expect(JSON.stringify(getState().tables)).toBe(stBefore);
    const st = getState();
    expect([st.tempPrices, st.tempRates, st.tempDeltas, st.tempRpms]).toEqual([{}, {}, {}, {}]);
    set.mockRestore();
  });
  it('a non-owner gets the info step for H4', () => {
    const mi = masterIndex(tablesB());
    const r = resolveQuestion(newQDraft(checkQuestion({ type: 'H4' }), '', { deleted: [] }), { mi, now: TODAY, reviewDays: 30, owner: false });
    expect(r).toMatchObject({ type: 'question', kind: 'info', title: 'Only the owner can see Recently deleted.' });
  });
  it('a type that needs the change log, with none fetched, says it needs a connection', () => {
    const mi = masterIndex(tablesB());
    const r = resolveQuestion(newQDraft(checkQuestion({ type: 'H1', fabrics: ['Poly Crepe'] }), ''), { mi, now: TODAY, reviewDays: 30, owner: true });
    expect(r).toMatchObject({ type: 'question', kind: 'info', title: 'This needs a connection to the Sheet. Try again when the signal is back.' });
  });
});
