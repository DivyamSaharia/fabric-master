// 1.38.0: temporary yarn rates on the fabric page work like Try a sale rate: ₹ steps, what changed against the
// master, and Reset to master / Save to master for every temporary yarn rate on the fabric at once.
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/preact';
import { App } from './app.jsx';
import { buildIndex, fabricCalc, fmt, rateSources } from './calc.js';
import { sampleTables } from './sampleData.js';
import {
  clearAllTempPrices, clearAllTempRates, clearAllTempRpms, fabricTempYarnPlan, getIndex, getState, resetDemo, setTempDelta, setTempPrice, setTempRate,
} from './store.js';
import { resetListState } from './listState.js';
import { today } from './schema.js';
import { answer } from './testUtil.js';

beforeAll(() => {
  window.scrollTo = () => {};
});

beforeEach(async () => {
  cleanup();
  localStorage.clear();
  resetListState();
  await resetDemo();
  clearAllTempRates();
  clearAllTempPrices();
  clearAllTempRpms();
});

async function open(hash) {
  window.location.hash = hash;
  await new Promise((r) => setTimeout(r, 20)); // jsdom fires hashchange a moment later
  render(<App />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
}


describe('fabric page: try a yarn rate', () => {
  it('no comparison or buttons until a temporary yarn rate is set', async () => {
    await open('#/fabric/f_crepe/costing');
    await screen.findByText('Try a yarn rate');
    expect(document.querySelector('.dock').textContent).not.toMatch(/Trying/);
    expect(document.querySelector('.dock .delta')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save to master' })).toBeNull();
  });

  it('+₹5 starts from the master rate; figures match a calc without temporary rates', async () => {
    await open('#/fabric/f_crepe/costing');
    await screen.findByText('Try a yarn rate');
    fireEvent.click(screen.getByRole('button', { name: 'Raise 75D Polyester FDY by 5 rupees per kg' }));
    await waitFor(() => expect(getState().tempRates).toEqual({ y_fdy75: 123 }));
    const t = sampleTables();
    const now = fabricCalc(buildIndex(t).fabricsById.f_crepe, getIndex());
    const m = fabricCalc(buildIndex(t).fabricsById.f_crepe, buildIndex(t));
    expect(now.rmCost).toBeGreaterThan(m.rmCost);
    const dock = document.querySelector('.dock').textContent;
    expect(dock).toContain('Trying 75D Polyester FDY ₹123/kg');
    expect(dock).toContain(`₹ per pick${fmt.pick(now.realisationNetPerPick)}−${fmt.pick(m.realisationNetPerPick - now.realisationNetPerPick)}`); // the change against master
    expect(document.querySelector('#sec-costing').textContent).toContain(fmt.rs(now.rmPerSaleM)); // yarn cost at the tried rate
    expect(screen.getByRole('button', { name: 'Reset' })).toBeTruthy();
    // −₹1 steps from the temporary rate
    fireEvent.click(screen.getByRole('button', { name: 'Lower 75D Polyester FDY by 1 rupees per kg' }));
    await waitFor(() => expect(getState().tempRates).toEqual({ y_fdy75: 122 }));
  });

  it('the green bar compares with master: a tried sale rate shows its effect, a yarn rate equal to master adds none', async () => {
    await open('#/fabric/f_crepe/costing');
    await screen.findByText('Try a yarn rate');
    setTempPrice('f_crepe', 60);
    const t = buildIndex(sampleTables()), f = t.fabricsById.f_crepe, m = fabricCalc(f, t);
    const want = () => { const n = fabricCalc(f, getIndex()); return `₹ per pick${fmt.pick(n.realisationNetPerPick)}+${fmt.pick(n.realisationNetPerPick - m.realisationNetPerPick)}`; };
    await waitFor(() => expect(document.querySelector('.dock').textContent).toContain(want()));
    const before = document.querySelector('.dock .dk').textContent;
    setTempRate('y_fdy75', 118); // same as master: no figure moves
    await waitFor(() => expect(document.querySelector('.dock').textContent).toMatch(/75D Polyester FDY ₹118\/kg/));
    expect(document.querySelector('.dock .dk').textContent).toBe(before);
  });

  it('Reset clears the base rate and every delta on this fabric', async () => {
    await open('#/fabric/f_crepe/costing');
    await screen.findByText('Try a yarn rate');
    setTempRate('y_fdy75', 130);
    setTempDelta('y_tpm75', 62);
    setTempRate('y_pv30', 200); // another fabric's yarn: kept
    fireEvent.click(await screen.findByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(getState().tempDeltas).toEqual({}));
    expect(getState().tempRates).toEqual({ y_pv30: 200 });
  });

  it('Save to master saves the base rate dated today and the delta, then drops them', async () => {
    await open('#/fabric/f_crepe/costing');
    await screen.findByText('Try a yarn rate');
    setTempRate('y_fdy75', 130);
    setTempDelta('y_tpm75', 62);
    const plan = fabricTempYarnPlan(rateSources(fabricCalc(getIndex().fabricsById.f_crepe, getIndex()), getIndex()));
    expect(plan.bases.map((b) => [b.yarn.id, b.rate, b.masterRate])).toEqual([['y_fdy75', 130, 118]]);
    expect(plan.tpms.map((x) => [x.yarn.id, x.newDelta, x.oldDelta])).toEqual([['y_tpm75', 62, 50]]);
    expect(plan.fabrics).toBeGreaterThanOrEqual(1);
    fireEvent.click(await screen.findByRole('button', { name: 'Save to master' }));
    const pop = await screen.findByRole('dialog', { name: 'Save 2 changes to master?' });
    expect(pop.textContent).toContain('₹118 to ₹130/kg');
    expect(pop.textContent).toContain('₹50 to ₹62/kg');
    fireEvent.click(within(pop).getByRole('button', { name: 'Save to master' }));
    await waitFor(() => expect(getState().tempDeltas).toEqual({}));
    expect(getState().tempRates).toEqual({});
    const idx = getIndex();
    const r = (idx.ratesByYarn.y_fdy75 || []).find((x) => String(x.effective_date).slice(0, 10) === today());
    expect(Number(r.rate)).toBe(130);
    expect(Number(idx.yarnsById.y_tpm75.tpm_delta)).toBe(62);
  });

  it('Not yet saves nothing', async () => {
    await open('#/fabric/f_crepe/costing');
    await screen.findByText('Try a yarn rate');
    setTempRate('y_fdy75', 130);
    fireEvent.click(await screen.findByRole('button', { name: 'Save to master' }));
    await screen.findByRole('dialog', { name: 'Save this change to master?' });
    fireEvent.click(screen.getByRole('button', { name: 'Not yet' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((getIndex().ratesByYarn.y_fdy75 || []).some((x) => Number(x.rate) === 130)).toBe(false);
    expect(getState().tempRates).toEqual({ y_fdy75: 130 });
  });
});
