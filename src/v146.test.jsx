// 1.46.0: Quick calculator (calcTool.js, screens/calculator.jsx) and the Target ₹ / pick box on Try a sale rate.
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/preact';
import { App } from './app.jsx';
import { sampleTables } from './sampleData.js';
import { buildIndex, fabricCalc, priceForPick } from './calc.js';
import { applyOps } from './api.js';
import { CALC_KEY, blankLine, calcResult, defaultCalcState, priceForTarget, pushChecks, pushPlan, titleCase } from './calcTool.js';
import { calcPushOps } from './store.js';
import { resetListState } from './listState.js';
import { answer } from './testUtil.js';

beforeAll(() => {
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
});
beforeEach(() => {
  cleanup();
  localStorage.clear();
  resetListState();
});
const pause = (ms = 300) => new Promise((r) => setTimeout(r, ms));
let seq = 0;
const ids = (p) => `${p}_t${++seq}`;

// A calculator state copied from a saved fabric (its master yarns).
function stateOf(f, idx) {
  const lines = (idx.linesByFabric[f.id] || []).map((l) => (l.side === 'warp'
    ? { ...blankLine('warp', l.yarn_id), ends: String(l.ends) }
    : { ...blankLine('weft', l.yarn_id), parts: String(l.parts ?? 1) }));
  return {
    ...defaultCalcState(idx), price: String(f.price ?? ''), rs: String(f.reed_space_in), pick: String(f.ppi), width: String(f.greige_width_in ?? ''),
    sw: String(f.warp_shortage_pct ?? ''), sf: String(f.weft_shortage_pct ?? ''), vatav: String(f.vatav_pct ?? ''), finish: f.finish === 'RFD' ? 'RFD' : 'Greige',
    rfdShort: String(f.rfd_shortage_pct ?? ''), processing: String(f.processing_charge ?? ''), transport: String(f.transport_charge ?? ''), brokering: String(f.brokering_pct ?? ''), lines,
  };
}

describe('calcTool: figures', () => {
  const idx = buildIndex(sampleTables());
  it('a master-yarn calculation equals the fabric page for every sample fabric (greige and RFD)', () => {
    for (const f of Object.values(idx.fabricsById)) {
      const a = calcResult(stateOf(f, idx), idx);
      const b = fabricCalc(f, idx);
      for (const k of ['totalGpm', 'rmCost', 'rfdCost', 'realisationPerPick', 'realisationNetPerPick', 'realisationNetPerM', 'gsm']) {
        if (b[k] === null) expect(a[k]).toBeNull();
        else expect(a[k]).toBeCloseTo(b[k], 9);
      }
    }
  });
  it('typed yarns: denier and Ne counts, rate per kg, by hand', () => {
    const s = { ...defaultCalcState(idx), price: '62', rs: '63', pick: '84', sw: '10', sf: '10', vatav: '3',
      lines: [{ ...blankLine('warp'), mode: 'typed', name: 'A', count: '75', unit: 'D', rate: '120', ends: '9600' }, { ...blankLine('weft'), mode: 'typed', name: 'B', count: '30', unit: 'Ne', rate: '300' }] };
    const c = calcResult(s, idx);
    const warp = (9600 * 75 / 9000) * 1.1;
    const weft = (84 * 63 * (5315 / 30) / 9000) * 1.1;
    expect(c.warpGpm).toBeCloseTo(warp, 6);
    expect(c.weftGpm).toBeCloseTo(weft, 2);
    const rm = warp * 0.12 + c.weftGpm * 0.3;
    expect(c.rmCost).toBeCloseTo(rm, 6);
    expect(c.realisationNetPerPick).toBeCloseTo((62 - 62 * 0.03 - rm) / 84, 9);
  });
  it('two wefts split by pick share', () => {
    const s = { ...defaultCalcState(idx), price: '50', rs: '60', pick: '80', sw: '0', sf: '0', vatav: '0',
      lines: [{ ...blankLine('warp'), mode: 'typed', name: 'A', count: '90', rate: '100', ends: '6000' },
        { ...blankLine('weft'), mode: 'typed', name: 'B', count: '100', rate: '200', parts: '3' }, { ...blankLine('weft'), mode: 'typed', name: 'C', count: '50', rate: '100', parts: '1' }] };
    const c = calcResult(s, idx);
    expect(c.weftGpm).toBeCloseTo(80 * 60 * (0.75 * 100 + 0.25 * 50) / 9000, 9);
  });
  it('target ₹ / pick fills a sale rate that gives it (greige and RFD with brokering)', () => {
    for (const f of Object.values(idx.fabricsById)) {
      const s = stateOf(f, idx);
      for (const t of [0, 0.25, 0.4123]) {
        const p = priceForTarget(s, idx, t);
        if (p === null) continue;
        const c = calcResult({ ...s, price: String(p) }, idx);
        // 2-decimal price: realisation within half a paisa per metre of the target
        expect(Math.abs(c.realisationNetPerPick - t) * c.picksPerSaleM).toBeLessThanOrEqual(0.006);
      }
    }
  });
  it('a target with no cost yet gives no rate; blank target gives no rate', () => {
    const s = defaultCalcState(idx);
    expect(priceForTarget(s, idx, '0.3')).toBeNull();
    expect(priceForTarget(stateOf(idx.fabricsById.f_pv, idx), idx, '')).toBeNull();
  });
  it('titleCase follows the master convention', () => {
    expect(titleCase('  natural   crape ')).toBe('Natural Crape');
  });
});

describe('1.46.1: loom realisation', () => {
  const idx = buildIndex(sampleTables());
  it('realisation × RPM × 1440 × efficiency ÷ 39.37, doubled for double panna; dash with no RPM', async () => {
    const { calcLoom } = await import('./calcTool.js');
    const s = { ...stateOf(idx.fabricsById.f_pv, idx), loomRpm: '700', panna: 1 };
    const c = calcResult(s, idx);
    const u = idx.unitsById[defaultCalcState(idx).unitId === 'auto' ? Object.values(idx.unitsById).find((x) => x.cost_per_pick !== '' && x.cost_per_pick !== undefined && x.cost_per_pick !== null).id : ''];
    const eff = Number(u.loom_eff_pct);
    const one = calcLoom(s, idx, c);
    expect(one.perDay).toBeCloseTo(c.realisationNetPerPick * 700 * 1440 * (eff / 100) / 39.37, 6);
    expect(calcLoom({ ...s, panna: 2 }, idx, c).perDay).toBeCloseTo(one.perDay * 2, 6);
    expect(calcLoom({ ...s, loomRpm: '' }, idx, c).perDay).toBeNull();
    // an old saved unit choice ('' = None, or another unit) is ignored
    expect(calcLoom({ ...s, unitId: '' }, idx, c).perDay).toBeCloseTo(one.perDay, 6);
    expect(calcLoom({ ...s, unitId: 'u_wj' }, idx, c).perDay).toBeCloseTo(one.perDay, 6);
  });
});

describe('calcTool: push to master', () => {
  const tables = sampleTables();
  const idx = buildIndex(tables);
  const typed = (over = {}) => ({ ...defaultCalcState(idx), price: '55', rs: '61', pick: '77', vatav: '3',
    lines: [{ ...blankLine('warp'), mode: 'typed', name: 'Calc Test Warp 83D', count: '83', rate: '131', ends: '7111' }, { ...blankLine('weft', 'y_fdy75') }], ...over });
  it('blocks without name and weave, and lists what is missing', () => {
    const ch = pushChecks(defaultCalcState(idx), idx, { name: '', weave: '' });
    expect(ch.blockers).toEqual(expect.arrayContaining(['Reed space', 'Pick', 'Warp: choose a yarn or remove it', 'Weft: choose a yarn or remove it', 'Warp: ends', 'Fabric name', 'Weave']));
  });
  it('an unfinished second weft blocks the push and is named', () => {
    const s = typed();
    s.lines.push(blankLine('weft'));
    expect(pushChecks(s, idx, { name: 'X', weave: 'Plain' }).blockers).toContain('Weft 2: choose a yarn or remove it');
    s.lines[2] = { ...blankLine('weft'), mode: 'typed', name: 'q', count: '', rate: '' };
    expect(pushChecks(s, idx, { name: 'X', weave: 'Plain' }).blockers).toContain('Weft 2: count and rate');
  });
  it('names: RS and (RFD) typed into the fabric name are left out; yarn names get capitals', () => {
    const plan = pushPlan(typed({ finish: 'RFD', lines: [{ ...blankLine('warp'), mode: 'typed', name: 'xyz warp 83d', count: '83', rate: '131', ends: '7111' }, blankLine('weft', 'y_fdy75')] }), idx, { name: 'natural crape 61 (RFD)', weave: 'Plain', today: '2026-12-15' }, ids);
    expect(plan.fabric.name).toBe('Natural Crape');
    expect(plan.yarns[0].yarn.name).toBe('Xyz Warp 83d');
  });
  it('a typed yarn with a master yarn\'s exact name is blocked; a same-count yarn is offered', () => {
    const name = idx.yarnsById.y_fdy75.name;
    const ch = pushChecks(typed({ lines: [{ ...blankLine('warp'), mode: 'typed', name: name.toUpperCase(), count: '75', rate: '1', ends: '100' }, blankLine('weft', 'y_fdy75')] }), idx, { name: 'X', weave: 'Plain' });
    expect(ch.blockers.some((b) => b.includes('already in the yarn master'))).toBe(true);
    expect(ch.exact[0].yarn.id).toBe('y_fdy75');
    const ch2 = pushChecks(typed({ lines: [{ ...blankLine('warp'), mode: 'typed', name: 'Shiny thing', count: '75', rate: '1', ends: '100' }, blankLine('weft', 'y_fdy75')] }), idx, { name: 'X', weave: 'Plain' });
    expect(ch2.yarns[0].hits.some((h) => h.yarn.id === 'y_fdy75')).toBe(true);
  });
  it('same fabric name and RS is blocked; a near name is only flagged', () => {
    const f = idx.fabricsById.f_pv;
    const s = { ...stateOf(f, idx) };
    expect(pushChecks(s, idx, { name: 'pv plain', weave: 'Plain' }).blockers.some((b) => b.includes('already in the master'))).toBe(true);
    const near = pushChecks({ ...s, rs: '70' }, idx, { name: 'Pv Plane', weave: 'Plain' });
    expect(near.names.length).toBeGreaterThan(0);
    expect(near.blockers).toEqual([]);
    // all-master construction equal to PV Plain is flagged too
    expect(near.cons.length).toBe(0); // RS 70 vs 60: not near
    expect(pushChecks({ ...s }, idx, { name: 'Something Else', weave: 'Plain' }).cons.some((h) => h.fabric.id === 'f_pv')).toBe(true);
  });
  it('one write: new yarn with rate dated today and the fabric; the saved fabric gives the calculator\'s figures', () => {
    const s = typed();
    expect(pushChecks(s, idx, { name: 'calc test fabric', weave: 'Cam' }).blockers).toEqual([]);
    const plan = pushPlan(s, idx, { name: 'calc test fabric', weave: 'Cam', unitIds: ['u_2'], savePrice: true, today: '2026-12-15' }, ids);
    const { ops, id } = calcPushOps(plan, idx);
    expect(ops.filter((o) => o.table === 'Yarns').length).toBe(1);
    const rate = ops.find((o) => o.table === 'YarnRates').rows[0];
    expect([rate.rate, rate.effective_date]).toEqual([131, '2026-12-15']);
    const t2 = applyOps(tables, ops);
    const i2 = buildIndex(t2);
    const f = i2.fabricsById[id];
    expect(f.base_name).toBe('Calc Test Fabric');
    expect([f.weave, f.sale_date, Number(f.price)]).toEqual(['Cam', '2026-12-15', 55]);
    expect((i2.assignmentsByFabric[id] || []).map((a) => a.unit_id)).toEqual(['u_2']);
    expect((t2.SaleRates || []).some((r) => r.fabric_id === id)).toBe(true);
    expect(fabricCalc(f, i2).realisationNetPerPick).toBeCloseTo(calcResult(s, idx).realisationNetPerPick, 9);
  });
  it('without "save sale rate" the fabric has no price and no sale date', () => {
    const plan = pushPlan(typed(), idx, { name: 'Calc No Price', weave: 'Plain', savePrice: false, today: '2026-12-15' }, ids);
    expect([plan.fabric.price, plan.fabric.sale_date]).toEqual(['', '']);
  });
});

describe('screens', () => {
  async function open(hash) {
    window.location.hash = hash;
    await pause(20); // jsdom fires hashchange a moment later
    render(<App />);
    await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
    await pause();
  }
  it('the calculator button sits beside the search on Fabrics; it opens the calculator', async () => {
    await open('#/fabrics');
    fireEvent.click(await screen.findByRole('button', { name: 'Quick calculator' }));
    await waitFor(() => expect(screen.getByLabelText('Target ₹ / pick')).toBeTruthy());
  });
  it('typing a target fills the sale rate; typing the sale rate clears the target; state is kept on the device', async () => {
    const idx = buildIndex(sampleTables());
    localStorage.setItem(CALC_KEY, JSON.stringify(stateOf(idx.fabricsById.f_pv, idx)));
    await open('#/calc');
    const target = await screen.findByLabelText('Target ₹ / pick');
    fireEvent.input(target, { target: { value: '0.3' } });
    const want = priceForTarget(stateOf(idx.fabricsById.f_pv, idx), idx, 0.3).toFixed(2);
    await waitFor(() => expect(screen.getByLabelText('Sale rate').value).toBe(want));
    expect(JSON.parse(localStorage.getItem(CALC_KEY)).price).toBe(want);
    fireEvent.input(screen.getByLabelText('Sale rate'), { target: { value: '40' } });
    await waitFor(() => expect(screen.getByLabelText('Target ₹ / pick').value).toBe(''));
    // any other input clears a target too
    fireEvent.input(screen.getByLabelText('Target ₹ / pick'), { target: { value: '0.3' } });
    fireEvent.input(screen.getByLabelText('Reed space'), { target: { value: '61' } });
    await waitFor(() => expect(screen.getByLabelText('Target ₹ / pick').value).toBe(''));
  });
  it('Push: a tick for similar names has to be given again when the list changes', async () => {
    const idx = buildIndex(sampleTables());
    localStorage.setItem(CALC_KEY, JSON.stringify({ ...stateOf(idx.fabricsById.f_pv, idx), rs: '71' }));
    await open('#/calc');
    fireEvent.click(await screen.findByText('Push to master…'));
    fireEvent.input(await screen.findByLabelText('Fabric name'), { target: { value: 'pv plane' } });
    fireEvent.click(screen.getByText('Plain', { selector: 'button' }));
    const tg = await screen.findByLabelText('Mine is a different fabric');
    fireEvent.click(tg);
    await waitFor(() => expect(screen.getByText('Add to master').closest('button').disabled).toBe(false));
    fireEvent.input(screen.getByLabelText('Fabric name'), { target: { value: 'moss crepe' } });
    await waitFor(() => expect(screen.getByText('Add to master').closest('button').disabled).toBe(true));
  });
  it('Push to master: Add stays off until name and weave are given', async () => {
    const idx = buildIndex(sampleTables());
    localStorage.setItem(CALC_KEY, JSON.stringify({ ...stateOf(idx.fabricsById.f_pv, idx), rs: '71' }));
    await open('#/calc');
    fireEvent.click(await screen.findByText('Push to master…'));
    const add = await screen.findByText('Add to master');
    expect(add.closest('button').disabled).toBe(true);
    fireEvent.input(screen.getByLabelText('Fabric name'), { target: { value: 'brand new quality' } });
    fireEvent.click(screen.getByText('Dobby'));
    await waitFor(() => expect(screen.getByText('Add to master').closest('button').disabled).toBe(false));
    fireEvent.click(screen.getByText('Add to master'));
    expect(await answer(true)).toContain('Brand New Quality 71');
    await waitFor(() => expect(window.location.hash).toMatch(/^#\/fabric\/f_/));
    expect(localStorage.getItem(CALC_KEY)).toBeNull();
  });
  it('Try a sale rate: a target fills the try rate exactly (2 decimals)', async () => {
    await open('#/fabric/f_pv/costing');
    const box = await screen.findByLabelText('Target realisation per pick');
    fireEvent.input(box, { target: { value: '0.2' } });
    fireEvent.blur(box);
    const idx = buildIndex(sampleTables());
    const f = idx.fabricsById.f_pv;
    const want = Math.round(priceForPick(fabricCalc(f, idx), f, 0.2) * 100) / 100;
    await waitFor(() => expect(Number(screen.getByLabelText(/Temporary sale rate for/).value)).toBe(want));
  });
});
