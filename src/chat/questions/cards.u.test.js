// U1–U7 cards (agent B): builders called directly; expected values from machines.js, reeds.js and planner.js.
import { describe, it, expect } from 'vitest';
import { fmt } from '../../calc.js';
import { typeCapacity } from '../../machines.js';
import { stockByWidth } from '../../reeds.js';
import { reedUse } from '../../planner.js';
import { speedPath } from '../../screens/fabrics.jsx';
import { planRef } from './slots.js';
import { BUILDERS } from './cards/u.js';
import { S, X, blocks, items, kvRow, miB } from './cards.b.fixture.js';

const mi = miB();
const x = X();
const U = mi.unitsById;
const Yn = mi.yarnsById;

describe('U1 unit settings', () => {
  it('cost per pick and efficiencies as the unit page', () => {
    const c = BUILDERS.U1(S({ unit: U.u_2 }), mi, x);
    expect(kvRow(c, 'Cost per pick').value).toBe(fmt.pick(U.u_2.cost_per_pick));
    expect(kvRow(c, 'Loom efficiency').value).toBe('85%');
    expect(kvRow(c, 'TFO division').value).toBe('Yes');
    expect(kvRow(c, 'TFO default efficiency').value).toBe('90%');
    expect(kvRow(BUILDERS.U1(S({ unit: U.u_wj }), mi, x), 'TFO default efficiency')).toBeUndefined();
    expect(BUILDERS.U1(S(), mi, x).ask.id).toBe('q:unit');
  });
});

describe('U2 looms', () => {
  it('every unit, with totals per width and per unit', () => {
    const c = BUILDERS.U2(S(), mi, x);
    const t = blocks(c, 'table');
    expect(t[0].rows).toContainEqual(['Unit 2', 'Toyota', '190 cm', 'Dobby', '24']);
    expect(t[0].rows).toContainEqual(['Waterjet', 'No loom groups entered yet.', '', '', '']);
    expect(t[1].total).toEqual(['Total', '64']);
    expect(t[2].rows).toEqual([['Unit 2', '64']]);
  });
  it('width and shedding filters', () => {
    const c = BUILDERS.U2(S({ unit: U.u_2, width: 280, shedding: 'plain' }), mi, x);
    expect(blocks(c, 'table')[0].rows).toEqual([['Unit 2', 'Toyota', '280 cm', 'Plain', '40']]);
    expect(blocks(BUILDERS.U2(S({ unit: U.u_2, shedding: 'dobby', width: 280 }), mi, x), 'message')[0].text).toBe('No loom group matches.');
  });
});

describe('U3 TFO types and capacity', () => {
  it('typeCapacity per type, the one TFO unit by default', () => {
    const c = BUILDERS.U3(S(), mi, x);
    const t1 = mi.tfoTypesByUnit.u_2[0];
    const cap = typeCapacity(t1);
    expect(blocks(c, 'table')[0].rows[0]).toEqual([t1.name, fmt.int(cap.machines), fmt.int(cap.sides), fmt.int(cap.perSide), fmt.int(cap.spindles), '90% (unit)']);
    expect(blocks(c, 'table')[0].total[4]).toBe(fmt.int(mi.tfoTypesByUnit.u_2.reduce((a, t) => a + typeCapacity(t).spindles, 0)));
    expect(blocks(BUILDERS.U3(S({ unit: U.u_caj }), mi, x), 'message')[0].text).toBe('Chinese AJ has no TFO division.');
  });
});

describe('U4 TFO speed', () => {
  it('stored RPM and efficiency per type, with speed links', () => {
    const c = BUILDERS.U4(S({ yarn: Yn.y_tpm60 }), mi, x);
    expect(blocks(c, 'table')[0].rows).toEqual(mi.tfoTypesByUnit.u_2.map((t) => [`Unit 2 · ${t.name}`, fmt.int(mi.speedsByUnit.u_2.find((s) => s.tfo_type_id === t.id && s.yarn_id === 'y_tpm60').rpm), '90%']));
    expect(c.links[0].to).toBe(speedPath('u_2', 'y_tpm60', mi.tfoTypesByUnit.u_2[0].id));
    expect(c.notes).toContain('RPM as stored (already × 2).');
  });
  it('no speed; a base yarn', () => {
    expect(blocks(BUILDERS.U4(S({ yarn: Yn.y_tpm50 }), mi, x), 'table')[0].rows[0]).toEqual([`Unit 2 · ${mi.tfoTypesByUnit.u_2[0].name}`, 'No speed', '—']);
    expect(blocks(BUILDERS.U4(S({ yarn: Yn.y_fdy50 }), mi, x), 'message')[0].text).toBe('50D Polyester FDY is a base yarn. Its TPM yarns: 50D TPM 2200 S/Z.');
  });
});

describe('U5 missing TFO speeds', () => {
  it('in use: none in the demo; every TPM yarn: the one with no speed, with Set speed links', () => {
    const c = BUILDERS.U5(S(), mi, x);
    expect(blocks(c, 'message').map((m) => m.text)).toEqual(mi.tfoTypesByUnit.u_2.map((t) => `Every TPM yarn in use has a speed on ${t.name}.`));
    const all = BUILDERS.U5(S({ inUseOnly: false, tfoType: mi.tfoTypesByUnit.u_2[1] }), mi, x);
    expect(items(all)).toEqual([{ label: '50D TPM 2200 S/Z', value: 'Set speed ›', to: speedPath('u_2', 'y_tpm50', mi.tfoTypesByUnit.u_2[1].id) }]);
    expect(blocks(BUILDERS.U5(S({ unit: U.u_wj }), mi, x), 'message')[0].text).toBe('Waterjet has no TFO division.');
  });
});

describe('U6 reed stock', () => {
  it('stockByWidth per width with a total', () => {
    const c = BUILDERS.U6(S({ unit: U.u_2 }), mi, x);
    const st = stockByWidth('u_2', mi);
    expect(blocks(c, 'table').map((t) => t.rows)).toEqual(Object.keys(st).map(Number).sort((a, b) => a - b).map((w) => st[w].map((r) => [String(r.reed_count), fmt.int(r.qty)])));
    expect(blocks(c, 'table')[0].total).toEqual(['Total', '30']);
    expect(blocks(BUILDERS.U6(S({ unit: U.u_2, width: 280 }), mi, x), 'table').length).toBe(1);
    expect(blocks(BUILDERS.U6(S({ unit: U.u_caj }), mi, x), 'message')[0].text).toBe('No reed stock entered for Chinese AJ.');
  });
});

describe('U7 reed use vs stock', () => {
  it('the latest saved plan by default: used, stock, left, short', () => {
    const c = BUILDERS.U7(S(), mi, x);
    const use = reedUse(planRef(mi.tables.TfoBalancePlans.find((p) => p.id === 'bp2'), mi).plan, mi);
    const w280 = use.widths.find((w) => w.width === 280);
    const t = blocks(c, 'table').find((b) => b.title === '280 cm looms');
    expect(t.rows).toEqual(w280.lines.map((l) => [String(l.count), fmt.int(l.used), l.stock === null ? '—' : fmt.int(l.stock), l.noStock ? 'not in stock' : l.short ? `short by ${fmt.int(l.used - l.stock)}` : fmt.int(l.left)]));
    expect(t.rows.find((r) => r[0] === '96')[3]).toBe('short by 6');
    expect(c.notes[0]).toBe('Max realisation · 11 Dec 2026 · Unit 2');
  });
  it('a named plan; a unit with no loom groups; no plan saved', () => {
    const ref = planRef(mi.tables.TfoBalancePlans.find((p) => p.id === 'bp1'), mi);
    expect(BUILDERS.U7(S({ plans: [ref] }), mi, x).notes[0]).toBe('Plan 10 Dec · 10 Dec 2026 · Unit 2');
    const caj = planRef(mi.tables.TfoBalancePlans.find((p) => p.id === 'bp3'), mi);
    expect(blocks(BUILDERS.U7(S({ plans: [caj] }), mi, x), 'message')[0].text).toMatch(/^No loom groups entered for Chinese AJ yet/);
    expect(blocks(BUILDERS.U7(S({ unit: U.u_wj }), mi, x), 'message')[0].text).toBe('No plan is saved for Waterjet yet.');
  });
});
