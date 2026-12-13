// Slot resolution for questions (build spec 4.4, 8.2) on the demo master. Fixtures are added inside the tests.
import { describe, it, expect } from 'vitest';
import { sampleTables } from '../../sampleData.js';
import { checkQuestion, readQty } from '../keys.js';
import { masterIndex } from './index.js';
import { matchPlan, matchTfoType, matchUnit, planUnit, readDate, readPeriod, resolveSlots, loomUnits, tfoUnitsFor, costUnits, latestPlan, devicePlanRef, onlyOr } from './slots.js';
import { emptyPlan, planToLines } from '../../planner.js';

const NOW = '2026-12-12';
function tablesWith(extra = {}) {
  const t = sampleTables();
  for (const [k, rows] of Object.entries(extra)) t[k] = [...(t[k] || []), ...rows];
  return t;
}
function run(type, slots, { answers = {}, tables = sampleTables(), planner = null, log = null } = {}) {
  const mi = masterIndex(tables);
  const raw = checkQuestion({ ...slots, type });
  return resolveSlots({ raw, answers, extras: { log } }, type, { mi, aliases: [], now: NOW, planner, extras: { log } });
}
const planTables = () => {
  const p1 = { ...emptyPlan('u_2'), looms: [{ fabricId: 'f_crepe', groupId: 'lg2', looms: 10 }] };
  const p2 = { ...emptyPlan('u_2'), looms: [{ fabricId: 'f_moss', groupId: 'lg2', looms: 12 }] };
  const lines = (id, p) => planToLines(p).map((l, i) => ({ ...l, id: `${id}_l${i}`, plan_id: id, sort: i }));
  return tablesWith({
    TfoBalancePlans: [
      { id: 'pl1', unit_id: 'u_2', plan_date: '2026-12-01', name: 'Early December', updated_at: '2026-12-01T10:00:00Z', created_by: 'Demo' },
      { id: 'pl2', unit_id: 'u_2', plan_date: '2026-12-10', name: 'Max realisation', updated_at: '2026-12-10T10:00:00Z', created_by: 'Demo' },
    ],
    TfoBalanceLines: [...lines('pl1', p1), ...lines('pl2', p2)],
  });
};

describe('fabric slot', () => {
  it('exact label, stored name, name + RS and "(RFD)" each pick the fabric', () => {
    expect(run('F1', { fabrics: ['Poly Crepe 60 (RFD)'] }).s.fabric.id).toBe('f_crepe');
    expect(run('F1', { fabrics: ['Poly Crepe'] }).s.fabric.id).toBe('f_crepe');
    expect(run('F1', { fabrics: ['Moss Crepe 60'] }).s.fabric.id).toBe('f_moss');
    const t = tablesWith({ Fabrics: [{ id: 'f_crepe_g', name: 'Poly Crepe', weave: 'Plain', ppi: 80, reed_space_in: 60, finish: 'Greige', price: 40 }] });
    expect(run('F1', { fabrics: ['Poly Crepe 60'] }, { tables: t }).s.fabric.id).toBe('f_crepe_g');
    expect(run('F1', { fabrics: ['Poly Crepe 60 (RFD)'] }, { tables: t }).s.fabric.id).toBe('f_crepe');
  });
  it('a sound-alike asks Did you mean with None of these; nothing asks with a search box; answering resolves', () => {
    const st = run('F1', { fabrics: ['Mos Crepe 60'] });
    expect(st).toMatchObject({ type: 'question', id: 'q:fabric:0', kind: 'choice', search: true });
    expect(st.title).toBe('Which fabric do you mean by "Mos Crepe 60"?');
    expect(st.options.map((o) => o.value)).toContain('f_moss');
    expect(st.options.at(-1)).toEqual({ value: 'none', label: 'None of these: search' });
    expect(run('F1', { fabrics: ['Mos Crepe 60'] }, { answers: { 'q:fabric:0': 'none' } })).toMatchObject({ kind: 'search', kinds: ['fabric'] });
    expect(run('F1', { fabrics: ['Mos Crepe 60'] }, { answers: { 'q:fabric:0': 'f_moss' } }).s.fabric.id).toBe('f_moss');
    expect(run('F1', { fabrics: ['Zebra Satin'] })).toMatchObject({ type: 'question', kind: 'search', kinds: ['fabric'] });
  });
  it('two exact hits give a pick list', () => {
    const t = tablesWith({ Fabrics: [{ id: 'f_t1', name: 'Twin Silk', reed_space_in: 50, finish: 'Greige' }, { id: 'f_t2', name: 'Twin Silk', reed_space_in: 50, finish: 'Greige' }] });
    const st = run('F15', { fabrics: ['Twin Silk 50'] }, { tables: t });
    expect(st).toMatchObject({ kind: 'choice', id: 'q:fabric:0' });
    expect(st.options.map((o) => o.value).sort()).toEqual(['f_t1', 'f_t2']);
  });
  it('a missing fabric asks "Which fabric?" with a search box', () => {
    expect(run('F1', {})).toMatchObject({ kind: 'search', title: 'Which fabric?', kinds: ['fabric'] });
  });
});

describe('yarn slot', () => {
  it('exact name, yarnKey, TPM yarn; count with type words asks', () => {
    expect(run('Y1', { yarn: '75D Polyester FDY' }).s.yarn.id).toBe('y_fdy75');
    expect(run('Y1', { yarn: 'FDY polyester 75d' }).s.yarn.id).toBe('y_fdy75');
    expect(run('Y1', { yarn: '75D Polyester FDY 2000 TPM S/Z' }).s.yarn.id).toBe('y_tpm75');
    const st = run('Y1', { yarn: '75D poly' });
    expect(st.type).toBe('question');
    expect(st.options.map((o) => o.value)).toContain('y_fdy75');
  });
});

describe('unit, width, loom group, TFO type, reed', () => {
  it('units: "Unit 2", "unit2", "all units"; unknown → choice of every unit', () => {
    const mi = masterIndex(sampleTables());
    expect(matchUnit('Unit 2', mi).unit.id).toBe('u_2');
    expect(matchUnit('unit2', mi).unit.id).toBe('u_2');
    expect(matchUnit('all units', mi).all).toBe(true);
    expect(run('F2', { fabrics: ['Poly Crepe'], unit: 'sab units' }).s.allUnits).toBe(true);
    const st = run('F2', { fabrics: ['Poly Crepe'], unit: 'Factory' });
    expect(st).toMatchObject({ kind: 'choice', id: 'q:unit' });
    expect(st.options).toHaveLength(3);
  });
  it('width must be one of the unit\'s widths', () => {
    expect(run('F17', { fabrics: ['Poly Crepe'], unit: 'Unit 2', width: '280' }).s.width).toBe(280);
    const st = run('F17', { fabrics: ['Poly Crepe'], unit: 'Unit 2', width: '220' });
    expect(st).toMatchObject({ id: 'q:width', kind: 'choice', title: 'Unit 2 has looms of 190 and 280 cm.' });
  });
  it('loom group from width and shedding', () => {
    expect(run('L10', { unit: 'Unit 2', loom_group: '280 cm plain' }).s.group.id).toBe('lg2');
    expect(run('L10', { unit: 'Unit 2', width: '190', shedding: 'dobby' }).s.group.id).toBe('lg1');
    expect(run('L10', { unit: 'Unit 2', loom_group: '150 cm' })).toMatchObject({ kind: 'info', title: 'Unit 2 has no such loom group.' });
  });
  it('TFO type by name; "old" with no old machines asks', () => {
    const mi = masterIndex(sampleTables());
    expect(matchTfoType('M/C 1–12', mi.unitsById.u_2, mi).type.id).toBe('tt1');
    expect(matchTfoType('m/c 13-16', null, mi).type.id).toBe('tt2');
    expect(run('U3', { unit: 'Unit 2', tfo_type: 'old' })).toMatchObject({ kind: 'choice', id: 'q:type' });
  });
  it('reed count 20–200', () => {
    expect(run('L4', { reed: '96' }).s.reed).toBe(96);
    expect(run('L4', { reed: '500' })).toMatchObject({ kind: 'info', title: 'A reed count is a whole number from 20 to 200.' });
  });
});

describe('plans', () => {
  it('latest, a date, a name, my current plan, none saved', () => {
    const t = planTables();
    const mi = masterIndex(t);
    expect(matchPlan('latest', mi.unitsById.u_2, mi, null, NOW).ref.row.id).toBe('pl2');
    expect(matchPlan('1 Dec', mi.unitsById.u_2, mi, null, NOW).ref.row.id).toBe('pl1');
    expect(matchPlan('early december', null, mi, null, NOW).ref.row.id).toBe('pl1');
    const planner = { unitId: 'u_2', drafts: { u_2: { plan: { ...emptyPlan('u_2'), looms: [{ fabricId: 'f_geo', groupId: 'lg1', looms: 3 }] }, planId: null, savedSig: '' } } };
    const cur = matchPlan('my current plan', null, mi, planner, NOW).ref;
    expect(cur.label).toBe('unsaved plan on this device');
    expect(cur.plan.looms).toHaveLength(1);
    expect(run('P2', { plans: ['latest'] }, { tables: t }).s.plan.row.id).toBe('pl2');
    expect(run('P2', { plans: ['latest'] })).toMatchObject({ kind: 'info', title: 'No plans are saved yet.' });
    expect(latestPlan('u_2', mi).label).toBe('Max realisation · 10 Dec 2026');
    expect(planUnit({ unit: null }, mi).id).toBe('u_2');
    expect(devicePlanRef('u_2', planner, mi).saved).toBe(false);
  });
});

describe('dates, periods and numbers', () => {
  it('readDate', () => {
    expect(readDate('1 Oct', NOW)).toBe('2026-10-01');
    expect(readDate('since August', NOW)).toBe('2026-08-01');
    expect(readDate('aaj', NOW)).toBe(NOW);
    expect(readDate('31 Nov', NOW)).toBe(null);
    expect(readDate('banana', NOW)).toBe(null);
    expect(readDate('12 Dec', NOW)).toBe(NOW);
  });
  it('readPeriod', () => {
    expect(readPeriod('today', NOW)).toMatchObject({ from: NOW, to: NOW });
    expect(readPeriod('this week', NOW)).toMatchObject({ from: '2026-12-07', to: NOW });
    expect(readPeriod('last month', NOW)).toMatchObject({ from: '2026-11-01', to: '2026-11-30' });
    expect(readPeriod('last 30 days', NOW)).toMatchObject({ from: '2026-11-13', to: NOW });
    expect(readPeriod('is mahine', NOW)).toMatchObject({ from: '2026-12-01', to: NOW });
  });
  it('numbers go through ChatKeys.readQty; unreadable asks; n is capped at 50', () => {
    expect(run('F7', { fabrics: ['Poly Crepe'], numbers: { rate: '₹61.75' } }).s.num.rate).toBe(readQty('₹61.75').value);
    expect(run('O1', { fabrics: ['Poly Crepe'], numbers: { metres: '50,000 m' } }).s.num.metres).toBe(50000);
    expect(run('O1', { fabrics: ['Poly Crepe'], numbers: { metres: '2 lakh' } }).s.num.metres).toBe(200000);
    expect(run('F8', { fabrics: ['Poly Crepe'], yarn: '75D Polyester FDY', numbers: { change: '-4' } }).s.num.change).toBe(-4);
    expect(run('F7', { fabrics: ['Poly Crepe'], numbers: { rate: '62 something 5' } })).toMatchObject({ kind: 'info', id: 'q:num:rate' });
    const top = run('C3', { numbers: { n: '80' } });
    expect(top.s.num.n).toBe(50);
    expect(top.s.notes).toContain('Showing 50, the most a card lists.');
    expect(run('F7', { fabrics: ['Poly Crepe'] })).toMatchObject({ kind: 'info', id: 'q:num:rate' });
  });
  it('a date after today is refused', () => {
    expect(run('F6', { fabrics: ['Poly Crepe'], date: '2027-01-05' })).toMatchObject({ kind: 'info', title: 'That date is after today.' });
  });
  it('a single RS is within 0.5; an unreadable bound is dropped with a note', () => {
    const r = run('L3', { ranges: [{ field: 'rs', min: '60', max: '' }, { field: 'pick', min: '6x0', max: '70' }] });
    expect(r.s.ranges).toEqual([{ field: 'rs', min: 59.5, max: 60.5, single: true, value: 60 }, { field: 'pick', min: null, max: 70 }]);
    expect(r.s.notes.join(' ')).toMatch(/6x0/);
  });
  it('the person slot is matched only against names in the fetched log', () => {
    const log = [{ who: 'Ishaan Shah', type: 'Fabric', action: 'changed', item: 'x', when: '2026-12-12T10:00:00Z' }];
    expect(run('H2', { person: 'ishaan' }, { log }).s.person).toBe('Ishaan Shah');
    expect(run('H2', { person: 'Ramesh' }, { log })).toMatchObject({ kind: 'info', title: 'No changes by "Ramesh" in the last 500 changes.' });
  });
});

describe('defaults for optional slots', () => {
  it('loomUnits, tfoUnitsFor, costUnits, onlyOr', () => {
    const mi = masterIndex(sampleTables());
    expect(loomUnits(mi.fabricsById.f_crepe, mi).map((u) => u.id)).toEqual(['u_2']);
    const pv = loomUnits(mi.fabricsById.f_pv, mi);
    expect(pv.map((u) => [u.id, u.assumed])).toEqual([['u_2', true]]);
    expect(tfoUnitsFor(mi.fabricsById.f_crepe, null, mi).map((u) => u.id)).toEqual(['u_2']);
    expect(tfoUnitsFor(mi.fabricsById.f_pv, null, mi)).toEqual([]);
    expect(costUnits(mi.fabricsById.f_crepe, mi).map((u) => u.id).sort()).toEqual(['u_2', 'u_caj', 'u_wj']);
    expect(onlyOr([1], () => 'x')).toBe(1);
    expect(onlyOr([1, 2], (l) => ({ n: l.length }))).toEqual({ ask: { n: 2 } });
  });
});
