// P1–P9 cards (agent B): saved plans built with planToLines in the fixture; expected values from computePlan,
// allUnitsRollup, editedSettings, reedUse and planReview on the same plans.
import { describe, it, expect } from 'vitest';
import { fmt, reviewText } from '../../calc.js';
import { allUnitsRollup, cleanPlan, computePlan, editedSettings, linesToPlan } from '../../planner.js';
import { planReview, planReviewText } from '../../rateReview.js';
import { planRef, devicePlanRef } from './slots.js';
import { BUILDERS } from './cards/p.js';
import { PLAN_A, S, TODAY, X, blocks, items, kvRow, miB } from './cards.b.fixture.js';

const mi = miB();
const x = X();
const row = (id) => mi.tables.TfoBalancePlans.find((p) => p.id === id);
const ref = (id) => planRef(row(id), mi);
const modelOf = (id) => computePlan(cleanPlan(linesToPlan(row(id).unit_id, mi.tables.TfoBalanceLines.filter((l) => l.plan_id === id)), mi), mi);

describe('P1 saved plans', () => {
  it('newest first with date, unit and who saved it', () => {
    const c = BUILDERS.P1(S(), mi, x);
    expect(items(c)).toEqual([
      { label: 'Max realisation', sub: '11 Dec 2026 · Unit 2 · saved by Divyam' },
      { label: 'Plan 10 Dec', sub: '10 Dec 2026 · Unit 2 · saved by Ishaan' },
      { label: 'Chinese plan', sub: '9 Dec 2026 · Chinese AJ · saved by Ishaan' },
    ]);
    expect(items(BUILDERS.P1(S({ unit: mi.unitsById.u_caj }), mi, x)).length).toBe(1);
    expect(blocks(BUILDERS.P1(S({ unit: mi.unitsById.u_wj }), mi, x), 'message')[0].text).toBe('No plan is saved for Waterjet yet.');
  });
  it('no plans at all', () => {
    const t = { ...mi.tables, TfoBalancePlans: [], TfoBalanceLines: [] };
    const mi2 = miB(t);
    expect(blocks(BUILDERS.P1(S(), mi2, x), 'message')[0].text).toBe('No plans are saved yet.');
    expect(blocks(BUILDERS.P2(S(), mi2, x), 'message')[0].text).toBe('No plans are saved yet.');
  });
});

describe('P2 plan totals', () => {
  it('equals computePlan totals of the latest saved plan', () => {
    const c = BUILDERS.P2(S(), mi, x);
    const t = modelOf('bp2').totals;
    expect(kvRow(c, 'Realisation per day').value).toBe(fmt.rs(t.plantRealisation, 0));
    expect(kvRow(c, 'Profit per day').value).toBe(fmt.rs(t.plantProfit, 0));
    expect(kvRow(c, 'Looms').value).toBe(`${t.looms} of ${t.capacity}`);
    expect(kvRow(c, 'Metres per day').value).toBe(`${fmt.int(t.metresPerDay)} m`);
    expect(kvRow(c, 'Yarn per day').value).toBe(`${fmt.n(t.yarnKg, 1)} kg`);
    expect(kvRow(c, 'Average realisation per pick').value).toBe(fmt.pick(t.avgPerPick));
    expect(c.notes[0]).toBe('Max realisation · 11 Dec 2026 · Unit 2');
    expect(c.notes).toContain("Worked out on today's master, as the Planner does when it opens the plan.");
    const old = planReview(modelOf('bp2'), mi, TODAY, 30);
    expect(c.notes.some((n) => n.startsWith('Uses yarn rates to review: ') && old.every((r) => n.includes(r.yarn.name)))).toBe(true);
  });
  it('rows with no loom RPM are counted in a note; the device plan is labelled', () => {
    const c = BUILDERS.P2(S({ plans: [ref('bp2')] }), mi, x);
    const n = modelOf('bp2').notes.needRpm.length;
    expect(c.notes).toContain(`${n} ${n === 1 ? 'row has' : 'rows have'} no loom RPM: left out of the totals.`);
    const dev = devicePlanRef('u_2', { unitId: 'u_2', drafts: { u_2: { plan: { ...PLAN_A, looms: [{ fabricId: 'f_crepe', groupId: 'lg2', looms: 5 }] }, planId: '', savedSig: '' } } }, mi);
    const d = BUILDERS.P2(S({ plans: [dev] }), mi, x);
    expect(d.notes[0]).toBe('unsaved plan on this device · Unit 2');
    expect(kvRow(d, 'Looms').value).toBe('5 of 64');
  });
});

describe('P3 plan TPM balance', () => {
  it('per TPM yarn, short first', () => {
    const c = BUILDERS.P3(S(), mi, x);
    const bal = modelOf('bp2').balance;
    expect(blocks(c, 'table')[0].rows.map((r) => r[0])).toEqual(bal.map((b) => b.yarn.name));
    expect(blocks(c, 'table')[0].rows[0].slice(1, 4)).toEqual([fmt.n(bal[0].consumption, 1), fmt.n(bal[0].output, 1), fmt.n(bal[0].received, 1)]);
    expect(blocks(c, 'table')[0].rows[0][4]).toBe(`−${fmt.n(Math.abs(bal[0].balance), 1)}`);
  });
  it('a unit with no TFO', () => {
    const t = { ...mi.tables, Units: mi.tables.Units.map((u) => (u.id === 'u_2' ? { ...u, has_tfo: false } : u)) };
    const mi2 = miB(t);
    expect(blocks(BUILDERS.P3(S(), mi2, x), 'message')[0].text).toBe('No TFO at Unit 2, so no TPM balance.');
  });
});

describe('P4 plan production and consumption', () => {
  it('production by quality', () => {
    const c = BUILDERS.P4(S(), mi, x);
    const m = modelOf('bp2');
    expect(blocks(c, 'table')[0].rows.map((r) => r.slice(0, 2))).toEqual(m.production.map((p) => [p.q.label, fmt.int(p.looms)]));
    expect(blocks(c, 'table')[0].total).toEqual(['Total', fmt.int(m.totals.looms), fmt.int(m.totals.metresPerDay)]);
  });
  it('consumption, base or TPM', () => {
    const m = modelOf('bp2');
    const all = BUILDERS.P4(S({ which: 'consumption' }), mi, x);
    expect(blocks(all, 'table')[0].rows).toEqual(m.consumption.map((c) => [c.yarn.name, fmt.n(c.warp, 1), fmt.n(c.weft, 1), fmt.n(c.total, 1)]));
    const tpm = BUILDERS.P4(S({ which: 'consumption', kind: 'tpm' }), mi, x);
    expect(blocks(tpm, 'table')[0].rows.map((r) => r[0])).toEqual(m.consumption.filter((c) => c.tpm).map((c) => c.yarn.name));
  });
});

describe('P5 two plans compared', () => {
  it('totals side by side and what changed', () => {
    const c = BUILDERS.P5(S({ plans: [ref('bp1'), ref('bp2')] }), mi, x);
    const a = modelOf('bp1').totals, b = modelOf('bp2').totals;
    const sd = blocks(c, 'side')[0];
    expect(sd.head).toEqual(['', 'Plan 10 Dec · 10 Dec 2026', 'Max realisation · 11 Dec 2026']);
    expect(sd.rows[0].values).toEqual([fmt.rs(a.plantRealisation, 0), fmt.rs(b.plantRealisation, 0)]);
    expect(sd.rows.find((r) => r.label === 'TPM yarns short').values).toEqual([String(a.short), String(b.short)]);
    const t = blocks(c, 'table').find((x2) => x2.title === 'Looms and metres changed');
    expect(t.rows.find((r) => r[0] === 'Moss Crepe 60')[1]).toBe('0 → 6');
  });
  it('one plan only; different units', () => {
    expect(BUILDERS.P5(S({ plans: [ref('bp1')] }), mi, x).ask.title).toBe('Name two plans to compare.');
    expect(BUILDERS.P5(S({ plans: [ref('bp1'), ref('bp3')] }), mi, x).notes).toContain('The plans are for different units.');
  });
});

describe('P6 all units', () => {
  it('allUnitsRollup with its totals', () => {
    const c = BUILDERS.P6(S(), mi, x);
    const r = allUnitsRollup(mi);
    const t = blocks(c, 'table')[0];
    expect(t.rows.length).toBe(r.units.length);
    expect(t.rows[0][1]).toBe('Max realisation · 11 Dec 2026');
    expect(t.total[4]).toBe(fmt.rs(r.totals.plantRealisation, 0));
    expect(t.total[5]).toBe(fmt.rs(r.totals.plantProfit, 0));
  });
});

describe('P7 plan settings off master', () => {
  it('edited settings and reeds off the default', () => {
    const c = BUILDERS.P7(S(), mi, x);
    const e = editedSettings(ref('bp2').plan, mi);
    expect(blocks(c, 'table')[0].rows.map((r) => [r[0], r[1]])).toEqual(e.map((s) => [s.what, s.item]));
    expect(blocks(c, 'table')[0].rows.find((r) => r[0] === 'Loom efficiency %').slice(2)).toEqual(['80%', '85%']);
    const reeds = items(c);
    expect(reeds.map((i) => i.label).sort()).toEqual(['Poly Crepe 60 (RFD) · 280 cm Plain', 'Viscose Nylon Dobby 60 · 190 cm Dobby']);
    expect(reeds.find((i) => i.label.startsWith('Viscose')).sub).toBe('reed 88: 10 looms, reed 96: 4 looms (default 88)');
    expect(reeds.find((i) => i.label.startsWith('Poly')).sub).toBe('reed 96 (default 100)');
  });
  it('a plan with master values throughout', () => {
    const t = { ...mi.tables, TfoBalanceLines: mi.tables.TfoBalanceLines.filter((l) => !(l.plan_id === 'bp2' && (l.kind === 'setting' || l.kind === 'reed'))) };
    const mi2 = miB(t);
    expect(blocks(BUILDERS.P7(S(), mi2, x), 'message')[0].text).toBe('This plan uses the master values throughout.');
  });
});

describe('P8 plans using a fabric', () => {
  it('plans and the looms given to it, per group', () => {
    const c = BUILDERS.P8(S({ fabrics: [mi.fabricsById.f_moss] }), mi, x);
    expect(items(c)).toEqual([{ label: 'Max realisation', value: '6 looms', sub: '11 Dec 2026 · Unit 2 · 280 cm Plain: 6' }]);
    expect(blocks(BUILDERS.P8(S({ fabrics: [mi.fabricsById.f_pv] }), mi, x), 'message')[0].text).toBe('No saved plan uses PV Plain 60.');
  });
});

describe('P9 old rates in a plan', () => {
  it('planReview of the plan', () => {
    const c = BUILDERS.P9(S(), mi, x);
    const L = planReview(modelOf('bp2'), mi, TODAY, 30);
    expect(items(c).map((i) => [i.label, i.value])).toEqual(L.map((r) => [r.yarn.name, reviewText(r)]));
    expect(c.notes).toContain(planReviewText(L, 30));
  });
  it('none to review', () => {
    const t = { ...mi.tables, YarnRates: mi.tables.YarnRates.map((r) => ({ ...r, reviewed_on: TODAY })) };
    const mi2 = miB(t);
    expect(blocks(BUILDERS.P9(S(), mi2, x), 'message')[0].text).toBe('No yarn rate to review in this plan.');
  });
});
