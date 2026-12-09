// 1.38.0: temporary yarn rates on the fabric page work like Try a sale rate: ₹ steps, what changed against the
// master, and Reset to master / Save to master for every temporary yarn rate on the fabric at once.
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/preact';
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
  render(<App />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
}


describe('fabric page: try a yarn rate', () => {
  it('no comparison or buttons until a temporary yarn rate is set', async () => {
    await open('#/fabric/f_crepe');
    await screen.findByText('Finishing · RFD');
    expect(document.body.textContent).not.toMatch(/Raw material cost per greige m/);
    expect(screen.queryByRole('button', { name: 'Reset to master' })).toBeNull();
  });

  it('+₹5 starts from the master rate; figures match a calc without temporary rates', async () => {
    await open('#/fabric/f_crepe');
    await screen.findByText('Finishing · RFD');
    fireEvent.click(screen.getByRole('button', { name: 'Raise 75D Polyester FDY by 5 rupees per kg' }));
    await waitFor(() => expect(getState().tempRates).toEqual({ y_fdy75: 123 }));
    const t = sampleTables();
    const now = fabricCalc(buildIndex(t).fabricsById.f_crepe, getIndex());
    const m = fabricCalc(buildIndex(t).fabricsById.f_crepe, buildIndex(t));
    expect(now.rmCost).toBeGreaterThan(m.rmCost);
    const txt = document.body.textContent;
    expect(txt).toMatch(/Raw material cost per greige m/);
    expect(txt).toContain(`+${fmt.rs(now.rmCost - m.rmCost)} vs master`);
    expect(txt).toContain(`−${fmt.pick(m.realisationNetPerPick - now.realisationNetPerPick)} vs master`);
    expect(screen.getByRole('button', { name: 'Reset to master' })).toBeTruthy();
    // −₹1 steps from the temporary rate
    fireEvent.click(screen.getByRole('button', { name: 'Lower 75D Polyester FDY by 1 rupees per kg' }));
    await waitFor(() => expect(getState().tempRates).toEqual({ y_fdy75: 122 }));
  });

  it('a temporary sale rate stays in both figures, so only the yarn effect shows', async () => {
    setTempPrice('f_crepe', 60);
    setTempRate('y_fdy75', 118); // same as master: nothing should move
    await open('#/fabric/f_crepe');
    await screen.findByText('Finishing · RFD');
    await waitFor(() => expect(document.body.textContent).toMatch(/Raw material cost per greige m/));
    const sec = document.querySelector('#sec-rates');
    expect(sec).toBeTruthy();
    expect(document.body.textContent.match(/no change/g).length).toBeGreaterThanOrEqual(3);
  });

  it('Reset to master clears the base rate and every delta on this fabric', async () => {
    setTempRate('y_fdy75', 130);
    setTempDelta('y_tpm75', 62);
    setTempRate('y_pv30', 200); // another fabric's yarn: kept
    await open('#/fabric/f_crepe');
    await screen.findByText('Finishing · RFD');
    fireEvent.click(await screen.findByRole('button', { name: 'Reset to master' }));
    await waitFor(() => expect(getState().tempDeltas).toEqual({}));
    expect(getState().tempRates).toEqual({ y_pv30: 200 });
  });

  it('Save to master saves the base rate dated today and the delta, then drops them', async () => {
    setTempRate('y_fdy75', 130);
    setTempDelta('y_tpm75', 62);
    await open('#/fabric/f_crepe');
    await screen.findByText('Finishing · RFD');
    const plan = fabricTempYarnPlan(rateSources(fabricCalc(getIndex().fabricsById.f_crepe, getIndex()), getIndex()));
    expect(plan.bases.map((b) => [b.yarn.id, b.rate, b.masterRate])).toEqual([['y_fdy75', 130, 118]]);
    expect(plan.tpms.map((x) => [x.yarn.id, x.newDelta, x.oldDelta])).toEqual([['y_tpm75', 62, 50]]);
    expect(plan.fabrics).toBeGreaterThanOrEqual(1);
    const btns = screen.getAllByRole('button', { name: 'Save to master' });
    fireEvent.click(btns[btns.length - 1]);
    const title = await answer(true);
    expect(title).toBe('Save 2 yarn rate changes to master?');
    await waitFor(() => expect(getState().tempDeltas).toEqual({}));
    expect(getState().tempRates).toEqual({});
    const idx = getIndex();
    const r = (idx.ratesByYarn.y_fdy75 || []).find((x) => String(x.effective_date).slice(0, 10) === today());
    expect(Number(r.rate)).toBe(130);
    expect(Number(idx.yarnsById.y_tpm75.tpm_delta)).toBe(62);
  });

  it('Cancel on the confirm saves nothing', async () => {
    setTempRate('y_fdy75', 130);
    await open('#/fabric/f_crepe');
    await screen.findByText('Finishing · RFD');
    const btns = screen.getAllByRole('button', { name: 'Save to master' });
    fireEvent.click(btns[btns.length - 1]);
    expect(await answer(false)).toBe('Save this yarn rate to master?');
    expect(getState().tempRates).toEqual({ y_fdy75: 130 });
  });
});
