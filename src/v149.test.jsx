// 1.49.0: the new screens. The figures themselves are tested in calc.test.js and the versions' own files; these tests
// cover what is new: the ready warp rate, the pop-ups that fix something on the spot, the Rank view, the tabs' addresses
// and the bar while typing.
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/preact';
import { App } from './app.jsx';
import { sampleTables } from './sampleData.js';
import { buildIndex, fabricCalc, fmt, unitProfit } from './calc.js';
import { fabricView } from './screens/fabricPage.jsx';
import { fabricFigures, rateParts, readyCharge, shortUnit, warpYarnRate } from './figures.js';
import { calcResult, defaultCalcState, blankLine } from './calcTool.js';
import { withReadyWarp } from './screens/calculator.jsx';
import { openFix } from './screens/fixSheets.jsx';
import { readyJob } from './screens/warpJob.jsx';
import { getIndex, getState, resetDemo } from './store.js';
import { resetListState } from './listState.js';

beforeAll(() => {
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
});
beforeEach(async () => {
  cleanup();
  openFix(null);
  localStorage.clear();
  resetListState();
  await resetDemo();
});
async function open(hash) {
  window.location.hash = hash;
  await new Promise((r) => setTimeout(r, 20)); // jsdom fires hashchange a moment later
  render(<App />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
}

describe('figures', () => {
  it('short unit names keep their number', () => {
    expect(['Unit 2', 'Chinese AJ', 'Waterjet', 'Unit 12', ''].map(shortUnit)).toEqual(['U2', 'CA', 'Waterjet', 'U12', '']);
  });

  it('the money bar adds up to the sale rate; it is left out while a figure is missing', () => {
    const idx = buildIndex(sampleTables());
    for (const f of Object.values(idx.fabricsById)) {
      const c = fabricCalc(f, idx), parts = rateParts(c);
      expect(parts.reduce((a, [, v]) => a + v, 0)).toBeCloseTo(c.price, 6);
    }
    const t = sampleTables();
    t.Fabrics.find((f) => f.id === 'f_moss').price = '';
    const i2 = buildIndex(t);
    expect(rateParts(fabricCalc(i2.fabricsById.f_moss, i2))).toBeNull();
  });

  it('the main unit is one the fabric runs in; a fabric in no unit gets one marked as assumed', () => {
    const idx = buildIndex(sampleTables()), f = idx.fabricsById.f_moss, c = fabricCalc(f, idx);
    const x = fabricFigures(c, f, idx);
    expect(x.assumed).toBe(false);
    expect(x.units.map((u) => u.unit.id)).toContain(x.main.unit.id);
    expect(x.main.profit.profitPerPick).toBe(unitProfit(c, x.main.unit).profitPerPick);
    const none = buildIndex({ ...sampleTables(), Assignments: [] });
    expect(fabricFigures(fabricCalc(none.fabricsById.f_moss, none), none.fabricsById.f_moss, none)).toMatchObject({ units: [], assumed: true });
  });
});

// found by the independent review of 1.49.0
describe('review of 1.49.0', () => {
  it('trying an RPM never moves to another unit, so a change is measured on one unit', () => {
    const t = sampleTables();
    const f = t.Fabrics.find((x) => x.id === 'f_moss');
    f.loom_rpm = '';
    f.loom_rpm_dp = 640;
    t.LoomGroups.push({ id: 'lg_wj', unit_id: 'u_wj', make: 'Waterjet', reed_width_cm: 190, shedding: 'Plain', looms: 48 });
    t.Assignments = [{ id: 'a1', fabric_id: 'f_moss', unit_id: 'u_wj' }, { id: 'a2', fabric_id: 'f_moss', unit_id: 'u_2' }];
    const idx = buildIndex(t);
    const before = fabricView(idx.fabricsById.f_moss, idx);
    expect(before.main.unit.id).toBe('u_2'); // the only one with a loom figure
    const x = fabricView(idx.fabricsById.f_moss, { ...idx, tempRpms: { f_moss: { sp: 600 } } });
    expect(x.tried).toBe(true);
    expect(x.main.unit.id).toBe('u_2');
    expect(x.profit).toBe(before.profit); // an RPM does not change profit per pick
    expect(x.profitMaster).toBe(before.profit);
  });

  it('a fabric in no unit shows no profit, as in 1.48.1', () => {
    const idx = buildIndex({ ...sampleTables(), Assignments: [] });
    const x = fabricView(idx.fabricsById.f_moss, idx);
    expect([x.assumed, x.profit, x.profitMaster]).toEqual([true, null, null]);
    expect(x.loom.value).toBeGreaterThan(0);
  });

  it('a refused ready warp rate leaves the charge as saved, per metre included', () => {
    const start = { basis: 'metre', rate: '1.75', date: '' };
    expect(readyJob({ ...start, way: 'ready', ready: '100' }, start, 132)).toMatchObject({ basis: 'metre', rate: '1.75' });
    expect(readyJob({ ...start, way: 'ready', ready: '100' }, start, 132).refused).toBeTruthy();
  });

  it('the calculator refuses a ready warp rate when the warp yarn has no rate, instead of leaving it out', () => {
    const t = sampleTables();
    t.YarnRates = t.YarnRates.filter((r) => r.yarn_id !== 'y_fdy50');
    const idx = buildIndex(t);
    const s = { ...defaultCalcState(idx), warpWay: 'ready', warpReady: '200', lines: [{ ...blankLine('warp', 'y_fdy50'), ends: '8000' }, blankLine('weft', 'y_tpm100')] };
    expect(withReadyWarp(s, idx).warpBad).toMatch(/has no rate/);
    expect(withReadyWarp({ ...s, warpReady: '' }, idx).warpBad).toBe('');
    // nothing typed yet: the ready warp rate is offered first; a state saved with a job charge keeps it
    expect(withReadyWarp({ ...s, warpWay: undefined, warpReady: '' }, idx).warpWay).toBe('ready');
    expect(withReadyWarp({ ...s, warpWay: undefined, warpJob: '2', warpJobBasis: 'metre' }, idx)).toMatchObject({ warpJob: '2', warpJobBasis: 'metre' });
  });
});

describe('ready warp rate', () => {
  const two = () => {
    const t = sampleTables();
    const line = t.FabricYarns.find((l) => l.fabric_id === 'f_moss' && l.side === 'warp');
    line.ends = 4000;
    t.FabricYarns.push({ ...line, id: 'extra', yarn_id: 'y_vis30', ends: 2000, sort: 9 });
    return t;
  };
  it('several warp yarns are weighted by their weight in the warp, shortage included', () => {
    const idx = buildIndex(two()), c = fabricCalc(idx.fabricsById.f_moss, idx);
    expect(c.warp.length).toBe(2);
    const g = c.warp.reduce((a, l) => a + l.gpm, 0);
    const want = c.warp.reduce((a, l) => a + l.rate * l.gpm, 0) / g;
    expect(warpYarnRate(c)).toBeCloseTo(want, 9);
    expect(want).toBeGreaterThan(Math.min(...c.warp.map((l) => l.rate)));
    expect(want).toBeLessThan(Math.max(...c.warp.map((l) => l.rate)));
  });
  it('no figure when a warp yarn has no rate', () => {
    const t = two();
    t.YarnRates = t.YarnRates.filter((r) => r.yarn_id !== 'y_vis30');
    const idx = buildIndex(t);
    expect(warpYarnRate(fabricCalc(idx.fabricsById.f_moss, idx))).toBeNull();
    expect(readyCharge(200, null)).toBeNull();
  });
  it('the editor: a ready rate becomes a per kg charge; blank leaves the charge as it was; at or below the yarn it is refused', () => {
    const start = { basis: 'metre', rate: '2.5', date: '' };
    const s = (ready) => ({ ...start, way: 'ready', ready });
    expect(readyJob(s('158'), start, 132)).toMatchObject({ basis: 'kg', rate: '26', refused: '' });
    expect(readyJob(s(''), start, 132)).toMatchObject({ basis: 'metre', rate: '2.5' });
    expect(readyJob(s('132'), start, 132).refused).toMatch(/no warping charge in it/);
    expect(readyJob(s('158'), start, null).refused).toMatch(/no rate/);
    expect(readyJob(s('15,8'), start, 132).refused).toMatch(/dot/);
  });
  it('the calculator: the same result as typing the charge itself', () => {
    const idx = buildIndex(sampleTables());
    const base = { ...defaultCalcState(idx), price: '36', rs: '60', pick: '84', lines: [{ ...blankLine('warp', 'y_fdy50'), ends: '8000' }, { ...blankLine('weft', 'y_tpm100'), parts: '1' }] };
    const ready = withReadyWarp({ ...base, warpWay: 'ready', warpReady: '158' }, idx);
    expect(ready.warpYarn).toBeCloseTo(132, 9);
    expect(calcResult(ready, idx).realisationNetPerPick).toBeCloseTo(calcResult({ ...base, warpJob: '26', warpJobBasis: 'kg' }, idx).realisationNetPerPick, 12);
    const low = withReadyWarp({ ...base, warpWay: 'ready', warpReady: '120' }, idx);
    expect([low.warpJob, !!low.warpBad]).toEqual(['', true]);
  });
});

describe('Fabrics: List and Rank', () => {
  it('Rank orders by ₹ per pick, or by profit at the chosen unit, and an old Ranking link opens it', async () => {
    await open('#/ranking');
    await screen.findByText(/best first/);
    expect(window.location.hash).toBe('#/fabrics');
    const idx = getIndex();
    const want = Object.values(idx.fabricsById).map((f) => [f.name, fabricCalc(f, idx).realisationNetPerPick]).filter((x) => x[1] !== null).sort((a, b) => b[1] - a[1]);
    const names = () => [...document.querySelectorAll('.rank .f-name')].map((x) => x.textContent);
    expect(names()).toEqual(want.map((x) => x[0]));
    fireEvent.change(screen.getByLabelText('Rank by'), { target: { value: 'u_wj' } });
    await screen.findByText('Profit/pick, sale rate');
    const u = idx.unitsById.u_wj;
    const at = Object.values(idx.fabricsById).filter((f) => (idx.assignmentsByFabric[f.id] || []).some((a) => a.unit_id === 'u_wj'))
      .map((f) => [f.name, unitProfit(fabricCalc(f, idx), u).profitPerPick]).sort((a, b) => b[1] - a[1]);
    expect(names()).toEqual(at.map((x) => x[0]));
    expect(document.querySelector('.rank').textContent).toContain(fmt.signedPick(at[0][1]));
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    await waitFor(() => expect(document.querySelector('.rank')).toBeNull());
  });
});

describe('fixing something on the spot', () => {
  it('units: the fabric page offers it, and profit shows once a unit is chosen', async () => {
    await open('#/fabric/f_pv');
    fireEvent.click(await screen.findByText('Change units'));
    const pop = await screen.findByRole('dialog', { name: /Units running PV Plain/ });
    fireEvent.click(within(pop).getByRole('checkbox', { name: /Waterjet/ }));
    fireEvent.click(within(pop).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(document.querySelector('#sec-units').textContent).toContain('Waterjet'));
    expect((getIndex().assignmentsByFabric.f_pv || []).map((a) => a.unit_id).sort()).toEqual(['u_caj', 'u_wj']);
  });

  it('a yarn rate: New rate is dated and kept in the history; Same rate only marks it checked', async () => {
    await open('#/yarn/y_fdy75');
    fireEvent.click(await screen.findByRole('button', { name: 'New rate' }));
    const pop = await screen.findByRole('dialog', { name: '75D Polyester FDY' });
    fireEvent.input(within(pop).getByLabelText('New rate'), { target: { value: '121' } });
    fireEvent.click(within(pop).getByRole('button', { name: 'Save new rate' }));
    await waitFor(() => expect(getIndex().ratesByYarn.y_fdy75.map((r) => Number(r.rate))).toEqual([121, 118]));
    await waitFor(() => expect(document.querySelector('.answer').textContent).toContain('₹121'));
  });

  it('reed stock: the pop-up the Planner opens saves with the unit and leaves the loom groups alone', async () => {
    await open('#/planner');
    openFix({ kind: 'stock', unitId: 'u_2', width: 190, count: 104 });
    const pop = await screen.findByRole('dialog', { name: 'Reeds at Unit 2' });
    const before = getIndex().loomGroupsByUnit.u_2.map((g) => [g.id, g.looms]);
    // a reed the plan uses that has no stock yet is listed, ready to type
    fireEvent.input(within(pop).getByLabelText('Reed 104 in stock'), { target: { value: '33' } });
    fireEvent.click(within(pop).getByRole('button', { name: 'Save to master' }));
    await waitFor(() => expect((getIndex().reedStockByUnit.u_2 || []).some((r) => Number(r.qty) === 33 && Number(r.reed_count) === 104 && Number(r.width_cm) === 190)).toBe(true));
    expect(getIndex().loomGroupsByUnit.u_2.map((g) => [g.id, g.looms])).toEqual(before);
  });
});

describe('the green bar', () => {
  it('Overview shows the panel, the other tabs the bar; tried figures bring it to Overview too', async () => {
    await open('#/fabric/f_crepe');
    await screen.findByText('What each unit earns');
    expect(document.querySelector('.dock')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Costing' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Raise 75D Polyester FDY by 1 rupees per kg' }));
    await waitFor(() => expect(document.querySelector('.dock').textContent).toMatch(/Trying 75D Polyester FDY ₹119\/kg/));
    fireEvent.click(screen.getByRole('button', { name: 'Overview' }));
    await screen.findByText('What each unit earns');
    expect(document.querySelector('.dock').textContent).toMatch(/Trying/);
    // nothing reaches the master until it is saved
    expect(getIndex().ratesByYarn.y_fdy75.length).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(getState().tempRates).toEqual({}));
  });

  it('Edit names what is still needed, and saves with only a name', async () => {
    await open('#/fabric/new');
    await screen.findByText(/Still needed for every figure: name/);
    fireEvent.input(screen.getByLabelText('Quality name'), { target: { value: 'only a name' } });
    await waitFor(() => expect(document.querySelector('.dock').textContent).not.toMatch(/: name/));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(Object.values(getIndex().fabricsById).some((f) => /only a name/i.test(f.base_name))).toBe(true));
  });
});

describe('chatbot', () => {
  it('moves down to the newest message, as the page did before 1.49.0', async () => {
    const h = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight');
    Object.defineProperty(Element.prototype, 'scrollHeight', { configurable: true, get: () => 900 });
    try {
      await open('#/chat');
      const box = document.querySelector('.main > .body');
      expect(box.scrollTop).toBe(0); // nothing said yet: the start of the screen
      fireEvent.input(await screen.findByLabelText('Message'), { target: { value: 'realisation of Poly Crepe 60' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await screen.findByText('Open the fabric');
      await waitFor(() => expect(box.scrollTop).toBe(900));
    } finally {
      Object.defineProperty(Element.prototype, 'scrollHeight', h);
    }
  });
});
