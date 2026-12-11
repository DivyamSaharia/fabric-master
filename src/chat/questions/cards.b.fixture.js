// Test fixtures for the L, Y, U, P, H and A card tests (agent B): the demo master plus dated rates, sale rates,
// saved plans, a change log and a deleted list, added here (never in sampleData.js). Demo names only.
import { sampleTables } from '../../sampleData.js';
import { planToLines } from '../../planner.js';
import { masterIndex } from './index.js';

export const TODAY = '2026-12-12';

export const PLAN_A = { unitId: 'u_2', looms: [{ fabricId: 'f_crepe', groupId: 'lg2', looms: 20 }, { fabricId: 'f_vn', groupId: 'lg1', looms: 10 }], sides: [{ yarnId: 'y_tpm75', typeId: 'tt1', sides: 4 }], receipts: [], settings: { 'rpm:f_crepe:lg2': 700 }, soldAs: {}, reeds: {} };
export const PLAN_B = { unitId: 'u_2', looms: [{ fabricId: 'f_crepe', groupId: 'lg2', looms: 30 }, { fabricId: 'f_vn', groupId: 'lg1', looms: 14 }, { fabricId: 'f_moss', groupId: 'lg2', looms: 6 }], sides: [{ yarnId: 'y_tpm75', typeId: 'tt1', sides: 10 }], receipts: [{ yarnId: 'y_tpm100', kg: 20 }], settings: { 'rpm:f_crepe:lg2': 720, 'rpm:f_moss:lg2': 650, 'eff:f_vn:lg1': 80 }, soldAs: {}, reeds: { 'f_crepe:lg2': { 96: 'all' }, 'f_vn:lg1': { 88: 'all', 96: '4' } } };
export const PLAN_C = { unitId: 'u_caj', looms: [], sides: [], receipts: [], settings: {}, soldAs: {}, reeds: {} };

const lines = (planId, plan) => planToLines(plan).map((l, i) => ({ ...l, id: `${planId}_${i}`, plan_id: planId, sort: i + 1 }));

export function tablesB() {
  const t = sampleTables();
  t.Yarns.push(
    { id: 'y_ny20', name: '20D Nylon', kind: 'base', material: 'Nylon', form: 'FDY', count: 20, count_unit: 'D', filaments: 7 },
    { id: 'y_tpm50', name: '50D TPM 2200 S/Z', kind: 'tpm', base_yarn_id: 'y_fdy50', tpm: 2200, twist: 'S/Z', tpm_delta: 55 },
  );
  t.YarnRates.push(
    { id: 'r1a', yarn_id: 'y_fdy75', rate: 110, effective_date: '2026-08-01' },
    { id: 'r1b', yarn_id: 'y_fdy75', rate: 121, effective_date: '2026-12-05', reviewed_on: '' },
    { id: 'r2a', yarn_id: 'y_fdy60', rate: 120, effective_date: '2026-07-15' },
  );
  t.TfoBalancePlans = [
    { id: 'bp1', unit_id: 'u_2', plan_date: '2026-12-10', name: 'Plan 10 Dec', created_by: 'Ishaan', updated_at: '2026-12-10T10:00:00Z' },
    { id: 'bp2', unit_id: 'u_2', plan_date: '2026-12-11', name: 'Max realisation', created_by: 'Divyam', updated_at: '2026-12-11T10:00:00Z' },
    { id: 'bp3', unit_id: 'u_caj', plan_date: '2026-12-09', name: 'Chinese plan', created_by: 'Ishaan', updated_at: '2026-12-09T10:00:00Z' },
  ];
  t.TfoBalanceLines = [...lines('bp1', PLAN_A), ...lines('bp2', PLAN_B), ...lines('bp3', PLAN_C)];
  return t;
}

export const miB = (t = tablesB()) => masterIndex(t);

// A resolved slot set as resolveSlots returns it, with the given slots filled.
export function S(over = {}) {
  const s = {
    fabrics: [], fabric: null, yarn: null, unit: null, allUnits: false, group: null, width: null, shedding: '', panna: 0, tfoType: null,
    reed: null, plans: [], plan: null, date: null, period: null, person: null, words: '', field: '', figures: [], order: '', side: '',
    which: '', kind: '', target: '', defaultOnly: null, inUseOnly: null, filters: {}, ranges: [], raw: {}, notes: [], text: {},
    ...over,
  };
  s.num = { rate: null, change: null, rpm: null, metres: null, metres_per_day: null, kg: null, looms: null, days: null, n: null, value: null, ...(over.num || {}) };
  if (s.fabrics.length && !over.fabric) s.fabric = s.fabrics[0];
  if (s.plans.length && !over.plan) s.plan = s.plans[0];
  return s;
}

export const LOG = [
  { when: '2026-12-12 10:05:00', who: 'Ishaan', action: 'changed', type: 'Fabric', item: 'Poly Crepe 60 (RFD)', details: 'Price 44 → 45; via chat', ref: 'f_crepe' },
  { when: '2026-12-12 09:00:00', who: 'Divyam', action: 'gave access', type: 'Access', item: 'Kamlesh', details: 'key made', ref: 'f_crepe' },
  { when: '2026-12-12 09:30:00', who: 'Divyam', action: 'changed', type: 'Settings', item: 'Chatbot', details: 'Review days 30 → 45', ref: 'f_crepe' },
  { when: '2026-12-11 18:00:00', who: 'Divyam', action: 'changed', type: 'Fabric', item: 'Poly Crepe 60 (RFD)', details: 'Loom RPM double panna blank → 700', ref: 'f_crepe' },
  { when: '2026-12-10 12:00:00', who: 'Kamlesh', action: 'changed', type: 'Yarn', item: '75D Polyester FDY', details: 'new rate ₹121 from 2026-12-05', ref: 'y_fdy75' },
  { when: '2026-12-08 11:00:00', who: 'Kamlesh', action: 'added', type: 'Yarn', item: '20D Nylon', details: '', ref: 'y_ny20' },
  { when: '2026-12-01 08:00:00', who: 'Ishaan', action: 'removed access', type: 'Access', item: 'Vinod', details: '', ref: '' },
];

export const DELETED = [
  { deleteId: 'd1', when: '2026-12-05T10:00:00.000Z', who: 'Divyam', state: 'done', kind: 'fabric', name: 'Old Chiffon 44', from: 'chat', counts: { Fabrics: 1 } },
  { deleteId: 'd2', when: '2026-11-25T10:00:00.000Z', who: 'Divyam', state: 'restored', kind: 'yarn', name: '90D Old', from: 'yarn page', counts: { Yarns: 1 } },
  { deleteId: 'd3', when: '2026-10-01T10:00:00.000Z', who: 'Divyam', state: 'done', kind: 'fabric', name: 'Too Old 50', from: 'chat', counts: { Fabrics: 1 } },
];

export const X = (over = {}) => ({ now: TODAY, reviewDays: 30, lastSync: '2026-12-12T04:11:00.000Z', copyAt: '2026-12-12T04:10:00.000Z', statusError: '', backend: 19, appVersion: '1.44.0', owner: true, planner: null, log: LOG, deleted: DELETED, answers: {}, aliases: [], ...over });

// Block helpers for the tests.
export const blocks = (c, kind) => c.blocks.filter((b) => b.kind === kind);
export const kvRow = (c, label) => blocks(c, 'kv').flatMap((b) => b.rows).find((r) => r.label === label);
export const items = (c, i = 0) => blocks(c, 'list')[i].items;
export const texts = (c) => JSON.stringify(c);
