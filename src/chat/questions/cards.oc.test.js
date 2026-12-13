// Cards O1–O5 and C1–C7 (build spec 5.4, 8.1), through resolveQuestion on the demo master and the shared fixture.
import { describe, it, expect } from 'vitest';
import { buildIndex, fabricCalc, fmt, productionForUnit, tfoPerSide, unitProfit, yarnConsumption, spindleCompare } from '../../calc.js';
import { computePlan, cleanPlan, linesToPlan } from '../../planner.js';
import { pastRateView } from '../../saleRates.js';
import { fabricsToReview } from '../../rateReview.js';
import { computeRows } from '../../screens/fabrics.jsx';
import { tablesB } from './cards.b.fixture.js';
import { ask, cardOf, kvRow, sideRow, msg } from './cards.a.helpers.js';

const idx = () => buildIndex(tablesB(), {}, {}, {});
const calcOf = (id) => { const i = idx(); return fabricCalc(i.fabricsById[id], i); };

describe('O1–O5', () => {
  it('O1: RFD metres turned into greige metres, kg per yarn', () => {
    const c = cardOf('O1', { fabrics: ['Poly Crepe'], numbers: { metres: '50,000 m' } });
    const k = calcOf('f_crepe');
    const gm = 50000 * k.g;
    expect(kvRow(c, 'Order').sub).toBe(`= ${fmt.int(gm)} m greige`);
    const y = yarnConsumption(k, gm);
    expect(c.blocks[1].rows[0][2]).toBe(`${fmt.n(y[0].kg, 1)} kg`);
  });
  it('O2: days on N looms; both looms and days asks; neither asks', () => {
    const c = cardOf('O2', { fabrics: ['Moss Crepe'], numbers: { metres: '30000', looms: '10' } });
    const i = idx();
    const g = productionForUnit(calcOf('f_moss'), i.fabricsById.f_moss, i.unitsById.u_2, i).find((x) => x.loom && x.loom.mPerDay);
    expect(c.blocks[1].rows.find((r) => r[1] !== '—')[2]).toBe(fmt.n(30000 / (g.loom.mPerDay * 10), 1));
    expect(ask('O2', { fabrics: ['PV Plain'], numbers: { metres: '30000', looms: '10', days: '5' } })).toMatchObject({ kind: 'info', title: 'Give looms or days, not both.' });
    expect(ask('O2', { fabrics: ['PV Plain'], numbers: { metres: '30000' } })).toMatchObject({ kind: 'info' });
  });
  it('O3: metres from kg; a base yarn used through a TPM yarn says so', () => {
    const c = cardOf('O3', { fabrics: ['PV Plain'], yarn: '30s PV', numbers: { kg: '2,000 kg' } });
    const k = calcOf('f_pv');
    expect(c.blocks[0].rows[0].value).toBe(`${fmt.int((2000 * 1000) / k.warp[0].gpm)} m greige`);
    expect(msg(cardOf('O3', { fabrics: ['Poly Crepe'], yarn: '75D Polyester FDY', numbers: { kg: '100' } }))).toBe('');
    expect(msg(cardOf('O3', { fabrics: ['Georgette'], yarn: '60D Polyester FDY', numbers: { kg: '100' } }))).toBe('Georgette 60 (RFD) uses 60D Polyester FDY through 60D Polyester FDY 2400 TPM S/Z. Ask with the TPM yarn.');
  });
  it('O4: sides and spindles for metres a day', () => {
    const c = cardOf('O4', { fabrics: ['Moss Crepe'], numbers: { metres_per_day: '5000' } });
    const i = idx();
    const k = calcOf('f_moss');
    const tile = tfoPerSide(k, i.unitsById.u_2, i)[0];
    const kg = (5000 * k.tpmLines[0].gpm) / 1000;
    expect(c.blocks[1].rows[0][3]).toBe(fmt.n(kg / tile.yarns[0].kgPerSide, 1));
    expect(msg(cardOf('O4', { fabrics: ['PV Plain'], numbers: { metres_per_day: '5000' } }))).toBe('PV Plain 60 has no TPM yarn.');
  });
  it('O5: order value at a typed rate, with a Try link; at the master rate without one', () => {
    const c = cardOf('O5', { fabrics: ['Moss Crepe'], unit: 'Unit 2', numbers: { metres: '20000', rate: '40' } });
    const i = idx();
    const t = fabricCalc(i.fabricsById.f_moss, { ...i, tempPrices: { f_moss: 40 } });
    expect(kvRow(c, 'Realisation with VATAV').value).toBe(fmt.rs(t.realisationNetPerM * 20000, 0));
    expect(c.blocks[1].rows[0][1]).toBe(fmt.rs(unitProfit(t, i.unitsById.u_2).profitPerM * 20000, 0));
    expect(c.tries[0].to).toBe('/fabric/f_moss?try=sale&v=40');
    expect(cardOf('O5', { fabrics: ['Moss Crepe'], numbers: { metres: '20000' } }).tries).toEqual([]);
  });
});

describe('C1–C7', () => {
  it('C1: figures side by side; one fabric asks', () => {
    const c = cardOf('C1', { fabrics: ['Poly Crepe', 'Moss Crepe'], unit: 'Unit 2' });
    expect(c.blocks[0].head).toEqual(['', 'Poly Crepe 60 (RFD)', 'Moss Crepe 60']);
    expect(sideRow(c, 'Realisation with VATAV / pick').values).toEqual([fmt.pick(calcOf('f_crepe').realisationNetPerPick), fmt.pick(calcOf('f_moss').realisationNetPerPick)]);
    expect(sideRow(c, 'Profit / pick at Unit 2')).toBeTruthy();
    expect(ask('C1', { fabrics: ['Poly Crepe'] })).toMatchObject({ kind: 'info', title: 'Name 2 to 5 fabrics.' });
  });
  it('C2: spindles from spindleCompare on Compare\'s defaults', () => {
    const c = cardOf('C2', { fabrics: ['Poly Crepe', 'Georgette'] });
    const i = idx();
    const r = spindleCompare(calcOf('f_geo'), i.fabricsById.f_geo, i.unitsById.u_2, i, { width: 190, make: 'Toyota', typeId: 'tt1' });
    expect(sideRow(c, 'Warp spindles').values[1]).toBe(fmt.int(Math.round(r.spindles.warp.value)));
    expect(c.links[0].label).toBe('Open Compare');
  });
  it('C3: top and bottom by realisation follow computeRows', () => {
    const i = idx();
    const rows = computeRows(i, { review: fabricsToReview(i, '2026-12-12', 30) }).filter((r) => r.calc.realisationNetPerPick !== null).sort((a, b) => b.calc.realisationNetPerPick - a.calc.realisationNetPerPick);
    const c = cardOf('C3', { numbers: { n: '3' } });
    expect(c.blocks[0].items.map((x) => x.label)).toEqual(rows.slice(0, 3).map((r, k) => `${k + 1}. ${r.fabric.name}`));
    const b = cardOf('C3', { numbers: { n: '2' }, order: 'bottom' });
    expect(b.blocks[0].items.map((x) => x.label.slice(3))).toEqual(rows.slice(-2).reverse().map((r) => r.fabric.name));
    expect(ask('C3', { figures: ['profit'] })).toMatchObject({ kind: 'choice', id: 'q:unit' });
  });
  it('C4: none losing money says so per unit', () => {
    const c = cardOf('C4', { unit: 'Unit 2' });
    expect(msg(c)).toBe('No fabric at Unit 2 has profit per pick below zero.');
    const t = tablesB();
    t.Units.find((u) => u.id === 'u_2').cost_per_pick = 0.26;
    const l = cardOf('C4', { unit: 'Unit 2' }, { tables: t });
    expect(l.blocks[0].title).toBe('Loses money at Unit 2');
  });
  it('C5: realisation moved since a date, as pastRateView works it out', () => {
    const c = cardOf('C5', { date: '1 Sep' });
    const i = idx();
    const v = pastRateView(i.tables.Fabrics.find((f) => f.id === 'f_crepe'), { rate: 45, date: '2026-09-01' }, i);
    const it_ = c.blocks[0].items.find((x) => x.label === 'Poly Crepe 60 (RFD)');
    expect(it_.value).toBe(fmt.signedPick(v.now.realisationNetPerPick - v.then.realisationNetPerPick));
  });
  it('C6: a yarn rate change on every fabric using it, biggest fall first', () => {
    const c = cardOf('C6', { yarn: '75D Polyester FDY', numbers: { change: '+10' } });
    expect(kvRow(c, 'Yarn').value).toBe('75D Polyester FDY ₹121 → ₹131');
    const vals = c.blocks[1].items.map((x) => x.label);
    expect(vals).toContain('Poly Crepe 60 (RFD)');
    expect(c.blocks[1].items.find((x) => x.label === 'Poly Crepe 60 (RFD)').sub).toMatch(/→/);
  });
  it('C7: base yarns by kg a day in the latest plan', () => {
    const c = cardOf('C7', { unit: 'Unit 2' });
    const i = idx();
    const model = computePlan(cleanPlan(linesToPlan('u_2', i.tables.TfoBalanceLines.filter((l) => l.plan_id === 'bp2')), i), i);
    const fdy75 = model.consumption.filter((x) => x.yarn.id === 'y_fdy75' || x.yarn.base_yarn_id === 'y_fdy75').reduce((a, x) => a + x.total, 0);
    expect(c.blocks[0].items.find((x) => x.label === '75D Polyester FDY').value).toBe(`${fmt.rs(fdy75, 0)} a day per ₹1/kg`);
    expect(c.notes[0]).toMatch(/^Max realisation · 11 Dec 2026/);
  });
});

describe('review fixes (12 Dec)', () => {
  it('negative ₹ figures use the signed form; amber values get a legend', () => {
    const t = tablesB();
    t.Units.find((u) => u.id === 'u_2').cost_per_pick = 0.5;
    const c = cardOf('O5', { fabrics: ['Moss Crepe'], unit: 'Unit 2', numbers: { metres: '20000' } }, { tables: t });
    expect(c.blocks[1].rows[0][1]).toMatch(/^−₹[\d,]+$/);
    const old = tablesB();
    old.YarnRates = old.YarnRates.filter((r) => r.yarn_id !== 'y_fdy75' || r.effective_date < '2026-11-01');
    expect(cardOf('C1', { fabrics: ['Poly Crepe', 'Moss Crepe'] }, { tables: old }).legend).toBe('Amber: uses a yarn rate to review');
    expect(cardOf('F1', { fabrics: ['Poly Crepe'] }).legend).toBe('');
  });
  it('F19, F21 and C2 with zero looms ask for the looms', () => {
    expect(ask('F19', { fabrics: ['Poly Crepe'], numbers: { looms: '0' } })).toMatchObject({ kind: 'info', title: 'The looms must be above zero.' });
    expect(ask('F21', { fabrics: ['Georgette'], numbers: { looms: '0' } })).toMatchObject({ kind: 'info', title: 'The looms must be above zero.' });
    expect(ask('C2', { fabrics: ['Poly Crepe', 'Georgette'], numbers: { looms: '0' } })).toMatchObject({ kind: 'info' });
  });
  it('F7 and F10 work on the value as the Try box keeps it (2 decimals)', () => {
    const c = cardOf('F7', { fabrics: ['Poly Crepe'], numbers: { rate: '61.756' } });
    expect(c.tries[0].to).toBe('/fabric/f_crepe?try=sale&v=61.76');
    expect(c.blocks[0].head[2]).toBe('At ₹61.76');
    expect(cardOf('F10', { fabrics: ['Poly Crepe'], field: 'tpm_delta', numbers: { value: '60.004' } }).tries[0].to).toBe('/fabric/f_crepe?try=delta&y=y_tpm75&v=60');
  });
  it('F13 with no RFD shortage shows Not set and no gain', () => {
    const t = tablesB();
    t.Fabrics.find((f) => f.id === 'f_crepe').rfd_shortage_pct = '';
    const c = cardOf('F13', { fabrics: ['Poly Crepe'] }, { tables: t });
    expect(kvRow(c, 'RFD shortage').value).toBe('Not set');
    expect(kvRow(c, 'Gain (greige m per RFD m)').value).toBe('—');
    expect(kvRow(c, 'RFD cost').value).toBe('—');
    expect(c.notes[0]).toMatch(/Set the RFD shortage/);
  });
});
