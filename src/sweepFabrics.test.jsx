// Full test of the app after the 1.49 redesign, area A: the Fabrics list, fabric pages, Compare and the Calculator.
// One test for each bug found and fixed there.
import { describe, it, expect, beforeEach, beforeAll, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/preact';
import { App } from './app.jsx';
import { sampleTables } from './sampleData.js';
import { buildIndex } from './calc.js';
import { badBox } from './screens/fabricEdit.jsx';
import { fabricView, namesFit } from './screens/fabricPage.jsx';
import { openFix } from './screens/fixSheets.jsx';
import { commit, getIndex, getState, resetDemo } from './store.js';
import { resetListState } from './listState.js';

// a Sheet that takes a moment, as the real one does
const net = vi.hoisted(() => ({ wait: 0 }));
vi.mock('./store.js', async (load) => {
  const m = await load();
  const slow = (f) => async (...a) => { await new Promise((r) => setTimeout(r, net.wait)); return f(...a); };
  return { ...m, deleteFabric: slow(m.deleteFabric), duplicateFabric: slow(m.duplicateFabric) };
});

const css = readFileSync('src/styles.css', 'utf8');
const orig = window.matchMedia;
const laptop = () => { window.matchMedia = (q) => ({ matches: /min-width/.test(q), media: q, addEventListener() {}, removeEventListener() {} }); };
beforeAll(() => {
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
});
beforeEach(async () => {
  cleanup();
  openFix(null);
  localStorage.clear();
  net.wait = 0;
  resetListState();
  await resetDemo();
});
afterEach(() => { window.matchMedia = orig; });
async function open(hash) {
  window.location.hash = hash;
  await new Promise((r) => setTimeout(r, 20));
  render(<App />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
}
const body = () => document.querySelector('.main > .body');
const names = () => [...document.querySelectorAll('.ftable tbody b')].map((e) => e.textContent);
const names2 = (get, dir) => getState().tables.Fabrics.slice().sort((a, b) => dir * (get(a) - get(b)));

describe('the Fabrics list', () => {
  it('a search, a filter, another order or the Rank view starts at the top of the new list', async () => {
    await open('#/fabrics');
    for (const change of [
      () => fireEvent.input(document.querySelector('.search input'), { target: { value: 'crepe' } }),
      () => fireEvent.click(screen.getByRole('button', { name: 'Plain' })),
      () => fireEvent.click(screen.getByRole('button', { name: 'Rank' })),
      () => fireEvent.click(screen.getByRole('button', { name: 'List' })),
      () => fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: 'name' } }),
      () => fireEvent.change(screen.getByLabelText('Unit'), { target: { value: 'u_2' } }),
    ]) {
      body().scrollTop = 900;
      change();
      await waitFor(() => expect(body().scrollTop).toBe(0));
    }
  });

  it('laptop: Sort says which heading orders the table, and a choice in Sort replaces it', async () => {
    laptop();
    await open('#/fabrics');
    const sort = () => screen.getByLabelText('Sort by');
    fireEvent.click(screen.getByRole('button', { name: /^Pick/ }));
    const byPick = names2((f) => Number(f.ppi), -1).map((f) => f.name);
    await waitFor(() => expect(names()[0]).toContain(byPick[0]));
    expect(sort().selectedOptions[0].textContent).toBe('Pick, highest first');
    fireEvent.click(screen.getByRole('button', { name: /^Pick/ }));
    await waitFor(() => expect(sort().selectedOptions[0].textContent).toBe('Pick, lowest first'));
    // back to the order that was chosen before, which was not possible: it was still the choice in the box
    fireEvent.change(sort(), { target: { value: 'realisation' } });
    await waitFor(() => expect(sort().selectedOptions[0].textContent).toBe('₹ per pick'));
    expect(document.querySelector('.ftable th[aria-sort="ascending"], .ftable th[aria-sort="descending"]')).toBeNull();
  });

  it('laptop: Back from a fabric brings the table back in the order of its heading', async () => {
    laptop();
    await open('#/fabrics');
    fireEvent.click(screen.getByRole('button', { name: /^Ends/ }));
    await waitFor(() => expect(screen.getByLabelText('Sort by').selectedOptions[0].textContent).toBe('Ends, highest first'));
    const before = names();
    fireEvent.click(document.querySelector('.ftable tbody tr'));
    await waitFor(() => expect(document.querySelector('.ftable')).toBeNull());
    fireEvent.click(document.querySelector('.nav-back'));
    await waitFor(() => expect(document.querySelector('.ftable')).not.toBeNull());
    expect(names()).toEqual(before);
  });

  it('laptop: a table wider than the screen slides sideways; the headings and names stay', () => {
    expect(css).toMatch(/\.wide \.k-fabrics > \.body \{ overflow-x: auto; \}/);
    expect(css).toMatch(/\.k-fabrics \.ftable th\.txt, \.k-fabrics \.ftable td\.txt \{ position: sticky; left: -28px;/);
  });

  it('Rank: every row gives its words the same width, so all bars are equally long', async () => {
    await open('#/fabrics');
    fireEvent.click(screen.getByRole('button', { name: 'Rank' }));
    await waitFor(() => expect(document.querySelector('.rank')).not.toBeNull());
    const longest = Math.max(...[...document.querySelectorAll('.rank .gap')].map((e) => e.textContent.length));
    expect(document.querySelector('.rank').style.getPropertyValue('--gap')).toBe(`${(longest * 0.54).toFixed(2)}em`);
  });
});

describe('a fabric page', () => {
  it('trying only the 280 cm RPM shows the 280 cm loom figure, with its change', async () => {
    const t = sampleTables();
    Object.assign(t.Fabrics.find((f) => f.id === 'f_crepe'), { loom_rpm: 650, loom_rpm_dp: 500 });
    const idx = buildIndex(t), at = (rpm) => fabricView(idx.fabricsById.f_crepe, { ...idx, tempRpms: rpm ? { f_crepe: rpm } : {} });
    expect(at(null).loom.width).toBe(190);
    expect(at({ dp: 600 }).loom.width).toBe(280);
    expect(at({ dp: 600 }).loom.value / at({ dp: 600 }).loomMaster).toBeCloseTo(1.2, 6);
    expect(at({ sp: 700, dp: 600 }).loom.width).toBe(190); // both tried: the main one
  });

  it('Duplicate says it is copying and a second tap makes no second copy', async () => {
    net.wait = 80;
    await open('#/fabric/f_moss');
    const n = getState().tables.Fabrics.length;
    const row = screen.getByText('Duplicate').closest('button');
    fireEvent.click(row);
    await waitFor(() => expect(screen.getByText('Copying…')).toBeTruthy());
    fireEvent.click(row);
    await waitFor(() => expect(window.location.hash).toMatch(/\/edit\?copy=1$/));
    await new Promise((r) => setTimeout(r, 60));
    expect(getState().tables.Fabrics.length).toBe(n + 1);
  });

  it('moving to another screen while a fabric is being deleted: the app does not pull back to Fabrics', async () => {
    net.wait = 200;
    await open('#/fabric/f_moss');
    fireEvent.click(screen.getByRole('button', { name: 'Delete fabric' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Delete Moss Crepe/ }));
    await screen.findByText('Deleting…');
    window.location.hash = '#/units';
    await waitFor(() => expect(getIndex().fabricsById.f_moss).toBeUndefined());
    await new Promise((r) => setTimeout(r, 60));
    expect(window.location.hash).toBe('#/units');
  });

  it('unit names sit side by side only where they can be read', () => {
    const three = ['Northfield Airjet 1', 'Northfield Airjet 2', 'Riverside Polyester Waterjet'];
    const w = window.innerWidth;
    window.innerWidth = 1024;
    expect([namesFit(three, true), namesFit(['Unit 1', 'Unit 2'], true)]).toEqual([false, true]);
    window.innerWidth = 1440;
    expect([namesFit(three, true), namesFit(three, false)]).toEqual([true, false]);
    window.innerWidth = w;
  });

  it('the spindle heading and the yarn weights keep their own line and width', () => {
    expect(css).toMatch(/\.ut th small \{ display: block;/);
    expect(css).toMatch(/\.yl li b \{ white-space: nowrap; flex: none; \}/);
  });
});

describe('editing a fabric', () => {
  const f = { name: 'A', finish: 'Greige', ppi: '70', price: '61', processing_charge: 'x' };
  it('names the first box that is not a number of zero or more', () => {
    expect(badBox(f, [], {})).toBeNull(); // the processing charge is not in view on a greige fabric
    expect(badBox({ ...f, finish: 'RFD' }, [], {})).toBe('Processing charge');
    expect(badBox({ ...f, ppi: '-5' }, [], {})).toBe('Pick');
    expect(badBox({ ...f, price: 'abc' }, [], {})).toBe('Sale rate');
    expect(badBox(f, [{ side: 'warp', yarn_id: 'y', ends: '8,316' }, { side: 'weft', yarn_id: 'y', parts: '' }], {})).toBeNull();
    expect(badBox(f, [{ side: 'warp', yarn_id: 'y', ends: '64oo' }], {})).toBe('Ends');
    expect(badBox(f, [], { g1: '3,500', g2: '-1' })).toBe('Beam length');
    expect(badBox({ ...f, ppi: 'abc' }, [], {}, { f: { ppi: 'abc' } })).toBeNull(); // as it opened: not asked about
  });

  it('does not save a minus pick', async () => {
    await open('#/fabric/f_moss/edit');
    fireEvent.input(screen.getByLabelText('Pick'), { target: { value: '-5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Pick must be a number, zero or more');
    expect(window.location.hash).toBe('#/fabric/f_moss/edit');
    expect(Number(getIndex().fabricsById.f_moss.ppi)).toBe(84);
  });
});

describe('sale rate history and Compare', () => {
  it('deleting the older rates asks with a short question and lists them below it', async () => {
    await commit([{ op: 'upsert', table: 'SaleRates', rows: [1, 2, 3].map((m) => ({ id: `srx${m}`, fabric_id: 'f_moss', rate: 40 + m, effective_date: `2026-0${m}-01` })) }]);
    await open('#/fabric/f_moss/costing');
    const all = screen.queryByRole('button', { name: /^Show all/ });
    if (all) fireEvent.click(all);
    fireEvent.click(await screen.findByRole('button', { name: /Delete older rates/ }));
    const q = await screen.findByText(/^Delete \d+ sale rates\?$/);
    expect(within(q.closest('[role="dialog"]')).getByText(/₹41\.00 from .*They are removed for everyone/)).toBeTruthy();
  });

  it('the Compare rule for wide tables does not widen the boxes of a pop-up', () => {
    expect(css).not.toMatch(/\.wide \.cmp \{/);
    expect(css).toMatch(/\.wide table\.cmp \{ width: auto; min-width: 560px; \}/);
  });

  it('Compare: an emptied Looms box counts as one loom and stays empty to type in', async () => {
    await open('#/fabrics/compare?f=f_geo&looms=12');
    const box = await screen.findByLabelText('Looms');
    await waitFor(() => expect(box.value).toBe('12'));
    fireEvent.input(box, { target: { value: '' } });
    await waitFor(() => expect(screen.getByText('For one loom a day')).toBeTruthy());
    expect(screen.getByLabelText('Looms').value).toBe('');
    fireEvent.input(screen.getByLabelText('Looms'), { target: { value: '5' } });
    await waitFor(() => expect(screen.getByText('For 5 looms a day')).toBeTruthy());
  });
});
