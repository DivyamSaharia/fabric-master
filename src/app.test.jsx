import { describe, it, expect, beforeEach, beforeAll, afterAll, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/preact';
import { App } from './app.jsx';
import { answer } from './testUtil.js';
import { sampleTables } from './sampleData.js';
import { whatsappText, fileName } from './export/exports.js';
import { buildIndex, fabricCalc, fmt, loomRealisationForUnit, priceForPick, spindlesForUnit } from './calc.js';
import { computeRows, defaultFilters, sortOptions } from './screens/fabrics.jsx';
import { resetListState } from './listState.js';
import { getIndex, getState, resetDemo, saveTempPriceToMaster, saveTempRateToMaster, saveUnit, setTempPrice, setTempRate, todayIst } from './store.js';
import { tempRatesText } from './export/exports.js';
import { local } from './storage.js';

beforeAll(() => {
  window.scrollTo = () => {};
  window.confirm = () => true;
});

beforeEach(() => {
  cleanup();
  localStorage.clear();
  resetListState();
});

async function open(hash) {
  window.location.hash = hash;
  await new Promise((r) => setTimeout(r, 20)); // jsdom fires hashchange a moment later
  render(<App />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
}

describe('every screen renders with demo data', () => {
  it('fabric list ranks by realisation per pick', async () => {
    await open('#/fabrics');
    await screen.findByText('Poly Crepe 60 (RFD)');
    // each row: ₹ per pick with VATAV, the sale rate under it, profit per pick at one unit named short
    const row = screen.getByText('Poly Crepe 60 (RFD)').closest('button').textContent;
    expect(row).toContain('₹0.242');
    expect(row).toContain('₹45.00/RFD m');
    expect(row).toContain('+₹0.042 U2');
    expect(screen.getByText(/U2 is Unit 2/)).toBeTruthy();
    expect(screen.getByText(/Demo data on this device/)).toBeTruthy();
    const names = [...document.querySelectorAll('.f-name')].map((n) => n.textContent);
    expect(names).toEqual(computeOrder());
  });

  it('home screen carries the Hanuman logo', async () => {
    await open('#/fabrics');
    await screen.findByRole('heading', { name: 'Fabrics' });
    expect(screen.getByAltText('Hanuman logo').getAttribute('src')).toBe('./logo.svg');
  });

  it('search and unit switcher narrow the list', async () => {
    await open('#/fabrics');
    await screen.findByText('Poly Crepe 60 (RFD)');
    fireEvent.input(screen.getByPlaceholderText('Quality or yarn'), { target: { value: 'geor' } });
    await waitFor(() => expect(document.querySelectorAll('.f-name').length).toBe(1));
    fireEvent.input(screen.getByPlaceholderText('Quality or yarn'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Unit'), { target: { value: 'u_caj' } });
    await waitFor(() => expect([...document.querySelectorAll('.f-name')].map((n) => n.textContent).sort()).toEqual(['PV Plain 60', 'Poly Crepe 60 (RFD)']));
  });

  it('fabric page: the answer, then cost, units and spindles for each TFO type on their own tabs', async () => {
    await open('#/fabric/f_crepe');
    await screen.findByText('Realisation a pick');
    // the green panel: ₹ per pick and the sale rate the same size, profit at a unit, without VATAV, where the money goes
    const a = document.querySelector('.answer').textContent;
    for (const t of ['₹0.242', '₹45.00', '2 Oct, VATAV 3%', 'Profit, U2+₹0.042', 'Without VATAV₹0.258', 'Yarn₹13.99', 'Finishing₹8.60', 'VATAV₹1.35', 'Realisation₹21.06']) expect(a).toContain(t);
    expect(document.querySelector('#sec-units').textContent).toContain('+₹0.042');
    fireEvent.click(screen.getByRole('button', { name: 'Costing' }));
    await screen.findByText('Total cost');
    const cost = document.querySelector('#sec-costing').textContent;
    for (const t of ['₹22.59', 'Realisation without VATAV', 'Realisation with VATAV', 'VATAV, 3%−₹1.35', '₹8.60']) expect(cost).toContain(t);
    expect(location.hash).toBe('#/fabric/f_crepe/costing');
    fireEvent.click(screen.getByRole('button', { name: 'Production' }));
    // Spindle requirement (1.40.0): weft only (the warp has no TPM yarn); 280 cm has no RPM
    const req = await waitFor(() => { const el = document.querySelector('#sec-spindles'); expect(el).toBeTruthy(); return el; });
    const rows = [...req.querySelectorAll('tbody tr')].map((r) => r.textContent);
    expect(rows[0]).toMatch(/^Toyota 190 cm.*130weft.*112weft/);
    expect(rows[1]).toContain('Set the 280 cm RPM');
  });

  it('Production: one block per loom width with metres, kg and ₹ a day; a width with no RPM asks for it; TFO output per side', async () => {
    await open('#/fabric/f_crepe/production');
    await screen.findByText('190 cm looms');
    const ix = buildIndex(sampleTables());
    const cc = fabricCalc(ix.fabricsById.f_crepe, ix);
    const lr = loomRealisationForUnit(cc, ix.fabricsById.f_crepe, ix.unitsById.u_2, ix);
    expect(lr[0].value).toBeGreaterThan(0);
    expect(lr[1].value).toBeNull();
    const block = (t) => screen.getByText(t).closest('.section').textContent;
    const a = block('190 cm looms');
    for (const t of ['24 looms, single panna', 'master 800', '311', '15.9 kg', '12.7 kg', fmt.rs(lr[0].value, 0)]) expect(a).toContain(t);
    // 280 cm: RS 60 runs single panna there, at the 280 cm RPM (loom_rpm_dp), blank here (1.26.1)
    const b = block('280 cm looms');
    expect(b).toContain('40 looms, single panna');
    expect(b).toContain('not in master yet');
    expect(b).toContain('Set it in the master');
    expect(screen.getByText(/For one loom at Unit 2, at 85% efficiency/)).toBeTruthy();
    const side = [...document.querySelectorAll('.row')].map((r) => r.textContent);
    expect(side.some((t) => t.includes('75D Polyester FDY 2000 TPM S/Z') && t.includes('M/C 1–12') && t.includes('24.5 kg'))).toBe(true);
    expect(side.some((t) => t.includes('M/C 13–16') && t.includes('28.6 kg'))).toBe(true);
    // spindle profit is in the unit's own pop-up, from Overview
    cleanup();
    await open('#/fabric/f_crepe');
    fireEvent.click(await screen.findByRole('button', { name: 'More about Unit 2' }));
    expect(await screen.findByText('Spindle profitability')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]);
    cleanup();
    await open('#/fabric/f_crepe/edit');
    expect(await screen.findByLabelText(/Transportation/)).toBeTruthy();
  });

  it('sale date: beside the sale rate, in the editor, blank for new fabrics', async () => {
    await open('#/fabric/f_crepe');
    await screen.findByText('Sale rate an RFD metre');
    expect(document.querySelector('.heroes').textContent).toContain('2 Oct');
    cleanup();
    await open('#/fabric/f_crepe/edit');
    const field = await screen.findByLabelText(/Sale date/);
    expect(field.value).toBe('2026-10-02');
    fireEvent.input(field, { target: { value: '2026-10-09' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(JSON.parse(localStorage.getItem('fm.demo.v1')).Fabrics.find((f) => f.id === 'f_crepe').sale_date).toBe('2026-10-09'));
    cleanup();
    await open('#/fabric/new');
    expect((await screen.findByLabelText(/Sale date/)).value).toBe('');
  });

  it('sale date follows a changed selling price unless set by hand', async () => {
    await open('#/fabric/f_crepe/edit');
    const price = await screen.findByLabelText(/Selling price/);
    const start = screen.getByLabelText(/Sale date/).value;
    fireEvent.input(price, { target: { value: '47' } });
    await waitFor(() => expect(screen.getByLabelText(/Sale date/).value).toBe(todayIst()));
    expect(screen.getByText(/today, because the price changed/)).toBeTruthy();
    fireEvent.input(price, { target: { value: '45' } });
    await waitFor(() => expect(screen.getByLabelText(/Sale date/).value).toBe(start));
    fireEvent.input(screen.getByLabelText(/Sale date/), { target: { value: '2026-10-05' } });
    fireEvent.input(price, { target: { value: '48' } });
    expect(screen.getByLabelText(/Sale date/).value).toBe('2026-10-05');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      const f = JSON.parse(localStorage.getItem('fm.demo.v1')).Fabrics.find((x) => x.id === 'f_crepe');
      expect([String(f.price), f.sale_date]).toEqual(['48', '2026-10-05']);
    });
  });

  it('an older yarn rate on Costing is one tap: it is tried, never saved', async () => {
    const t = sampleTables();
    t.YarnRates.push({ id: 'r_old', yarn_id: 'y_fdy75', rate: 100, effective_date: '2026-09-01' });
    localStorage.setItem('fm.demo.v1', JSON.stringify(t));
    await open('#/fabric/f_crepe/costing');
    await screen.findByText('Try a yarn rate');
    const dock = () => document.querySelector('.dock').textContent;
    const before = dock();
    fireEvent.click(screen.getByRole('button', { name: /^₹100\s*1 Sep/ }));
    await waitFor(() => expect(getState().tempRates).toEqual({ y_fdy75: 100 }));
    expect(dock()).toContain('Trying 75D Polyester FDY ₹100');
    expect(dock()).not.toBe(before);
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(dock()).toBe(before));
    expect(JSON.parse(localStorage.getItem('fm.demo.v1')).YarnRates.length).toBe(t.YarnRates.length);
  });

  it('edit form shows the live result and saves', async () => {
    await open('#/fabric/f_crepe/edit');
    await screen.findByText('Edit Poly Crepe 60 (RFD)');
    expect(document.querySelector('.dock').textContent).toContain('₹0.258');
    expect(document.querySelector('.dock').textContent).toContain('₹0.242');
    fireEvent.input(screen.getByLabelText('VATAV'), { target: { value: '0' } });
    await waitFor(() => expect(document.querySelector('.dock').textContent).not.toContain('₹0.242'));
    fireEvent.input(screen.getByLabelText('Selling price'), { target: { value: '50' } });
    await waitFor(() => expect(document.querySelector('.dock').textContent).not.toContain('₹0.258'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(JSON.parse(localStorage.getItem('fm.demo.v1')).Fabrics.find((f) => f.id === 'f_crepe').price).toBe('50'));
  });

  it('beam length: shown per loom group, saved from the editor, dropped when the unit is unassigned', async () => {
    await open('#/fabric/f_geo');
    fireEvent.click(await screen.findByRole('button', { name: 'Construction' }));
    await screen.findByText('Beam length');
    expect(screen.getByText('4,000 m')).toBeTruthy();
    cleanup();
    await open('#/fabric/f_geo/edit');
    await screen.findByText('Edit Georgette 60 (RFD)');
    const field = screen.getAllByLabelText(/Toyota · 190 cm/)[0];
    fireEvent.input(field, { target: { value: '4500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const beams = () => JSON.parse(localStorage.getItem('fm.demo.v1')).FabricBeams;
    await waitFor(() => expect(beams().find((b) => b.fabric_id === 'f_geo').beam_length_m).toBe(4500));
  });

  it('duplicate for new RS scales ends, width and sale rate', async () => {
    localStorage.setItem('fm.demo.v1', JSON.stringify(sampleTables()));
    await open('#/fabric/f_crepe');
    fireEvent.click(await screen.findByText('Duplicate for new RS'));
    fireEvent.input(screen.getByLabelText('New RS'), { target: { value: '72' } });
    await screen.findByText('6,000 → 7,200');
    expect(screen.getByText('Poly Crepe 72 (RFD)')).toBeTruthy();
    fireEvent.click(document.querySelector('.sheet-foot button'));
    await waitFor(() => expect(JSON.parse(localStorage.getItem('fm.demo.v1')).Fabrics.length).toBe(6));
    const db = JSON.parse(localStorage.getItem('fm.demo.v1'));
    const copy = db.Fabrics.find((f) => f.id !== 'f_crepe' && f.name === 'Poly Crepe');
    expect(copy.reed_space_in).toBe(72);
    expect(copy.price).toBe(54);
    expect(copy.greige_width_in).toBe(68.4);
    expect('base_name' in copy).toBe(false);
    expect(db.FabricYarns.find((l) => l.fabric_id === copy.id && l.side === 'warp').ends).toBe(7200);
    expect(db.Assignments.filter((a) => a.fabric_id === copy.id).length).toBe(3);
  });

  it('new fabric form', async () => {
    await open('#/fabric/new');
    await screen.findByText('New fabric');
    expect(screen.getByText('Add a warp yarn')).toBeTruthy();
    // what the figures still need, in the green bar
    expect(document.querySelector('.dock').textContent).toMatch(/Still needed for every figure: name, .*sale rate/);
  });

  it('yarn lines are picked from a searchable list', async () => {
    await open('#/fabric/new');
    await screen.findByText('New fabric');
    fireEvent.click(screen.getAllByRole('button', { name: 'warp yarn' })[0]);
    const search = await screen.findByLabelText('Search warp yarn');
    const before = document.querySelectorAll('.pick-opt').length;
    expect(before).toBeGreaterThan(3);
    fireEvent.input(search, { target: { value: 'tpm 2000' } });
    await waitFor(() => expect(document.querySelectorAll('.pick-opt').length).toBeLessThan(before));
    expect([...document.querySelectorAll('.pick-opt')].every((b) => /tpm/i.test(b.textContent) && /2000/.test(b.textContent))).toBe(true);
    fireEvent.input(search, { target: { value: 'zzzz' } });
    await screen.findByText(/No match for/);
    fireEvent.input(search, { target: { value: '75D Polyester FDY 2000' } });
    await waitFor(() => expect(document.querySelectorAll('.pick-opt').length).toBe(1));
    fireEvent.click(document.querySelector('.pick-opt'));
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'warp yarn' })[0].textContent).toContain('75D Polyester FDY 2000 TPM'));
  });

  it('yarn list: TPM yarns under their base yarn, count and denier first; the yarn page reads, Edit is its own screen', async () => {
    await open('#/yarns');
    const base = await screen.findByText('75D Polyester FDY');
    const group = base.closest('.yg');
    expect(group.querySelector('.kid').textContent).toContain('2000 TPM S/Z');
    expect(group.querySelector('.kid').textContent).toContain('₹168');
    expect(group.querySelector('.kid').textContent).toContain('+₹50 twisting');
    expect(group.querySelector('.cnt').textContent).toBe('75 D');
    expect(screen.getByText('30s Viscose').closest('.yg').querySelector('.cnt').textContent).toBe('30s (177.2 D)');
    // Base hides the TPM yarns, TPM keeps only base yarns that have one
    fireEvent.click(screen.getByRole('button', { name: 'Base' }));
    await waitFor(() => expect(document.querySelectorAll('.kid').length).toBe(0));
    fireEvent.click(screen.getByRole('button', { name: 'TPM' }));
    await waitFor(() => expect(document.querySelectorAll('.yg').length).toBe(3));
    cleanup();
    await open('#/yarn/y_tpm75');
    await screen.findByText('Rate in use, ₹ a kg');
    const a = document.querySelector('.answer').textContent;
    for (const t of ['Denier75 D', 'TPM2000', 'TwistS/Z', '₹168', '₹118 base + ₹50 twisting']) expect(a).toContain(t);
    expect(document.querySelectorAll('input').length).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await waitFor(() => expect(location.hash).toBe('#/yarn/y_tpm75/edit'));
    expect((await screen.findByRole('button', { name: 'S/Z' })).getAttribute('aria-pressed')).toBe('true');
    // TPM yarns ask for a delta, not a rate
    expect(screen.getByLabelText('Delta').value).toBe('50');
    expect(screen.queryByLabelText('Rate')).toBeNull();
    expect(document.querySelector('.dock').textContent).toContain('₹118 + ₹50');
    fireEvent.input(screen.getByLabelText('Delta'), { target: { value: '60' } });
    await waitFor(() => expect(document.querySelector('.dock').textContent).toContain('₹178'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(JSON.parse(localStorage.getItem('fm.demo.v1')).Yarns.find((y) => y.id === 'y_tpm75').tpm_delta).toBe(60));
  });

  it('deletes a yarn rate and falls back to the older one', async () => {
    const demo = sampleTables();
    demo.YarnRates.push({ id: 'r_old', yarn_id: 'y_fdy75', rate: 110, effective_date: '2026-09-01' });
    localStorage.setItem('fm.demo.v1', JSON.stringify(demo));
    await open('#/yarn/y_fdy75/edit');
    await screen.findByText('Rate history');
    expect(screen.getByText(/^From 1 Oct( 2026)?, in use$/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Delete rate from 2026-10-01'));
    await answer(true);
    await waitFor(() => expect(JSON.parse(localStorage.getItem('fm.demo.v1')).YarnRates.some((r) => r.id === 'r1')).toBe(false));
    await waitFor(() => expect(screen.getByLabelText('Rate').value).toBe('110'));
  });

  it('deletes older rates and keeps the one in use', async () => {
    const demo = sampleTables();
    demo.YarnRates.push({ id: 'r_a', yarn_id: 'y_fdy75', rate: 110, effective_date: '2026-09-01' }, { id: 'r_b', yarn_id: 'y_fdy75', rate: 105, effective_date: '2026-08-01' });
    localStorage.setItem('fm.demo.v1', JSON.stringify(demo));
    await open('#/yarn/y_fdy75/edit');
    fireEvent.click(await screen.findByText('Delete older rates'));
    await answer(true);
    await waitFor(() => {
      const left = JSON.parse(localStorage.getItem('fm.demo.v1')).YarnRates.filter((r) => r.yarn_id === 'y_fdy75');
      expect(left.map((r) => r.id)).toEqual(['r1']);
    });
  });

  it('an edit screen opened straight from its link starts from the saved values', async () => {
    localStorage.setItem('fm.demo.v1', JSON.stringify(sampleTables()));
    window.location.hash = '#/yarn/y_fdy75/edit';
    render(<App />);
    await waitFor(() => expect(screen.getByLabelText('Rate').value).toBe('118'));
    expect(screen.getByLabelText('Count').value).toBe('75');
    cleanup();
    window.location.hash = '#/fabric/f_crepe/edit';
    render(<App />);
    // the form holds the stored name, without the RS
    await waitFor(() => expect(screen.getByLabelText('Quality name').value).toBe('Poly Crepe'));
    cleanup();
    window.location.hash = '#/unit/u_2/edit';
    render(<App />);
    await waitFor(() => expect(screen.getByLabelText('Cost per pick').value).toBe('0.2'));
  });

  it('unit page shows spindle requirement for every TFO type', async () => {
    await open('#/unit/u_2');
    await screen.findByText('Spindles for one loom, by fabric');
    const cards = [...document.querySelectorAll('.unit-card')].map((c) => c.textContent);
    expect(cards.some((t) => t.includes('Poly Crepe 60 (RFD)') && t.includes('M/C 1–12') && t.includes('M/C 13–16'))).toBe(true);
    expect(cards.some((t) => t.includes('Georgette 60 (RFD)') && t.includes('warp') && t.includes('weft'))).toBe(true);
  });

  it('unit list, unit edit, ranking and settings', async () => {
    await open('#/units');
    const card = (await screen.findByText('Unit 2')).closest('.ucard').textContent;
    for (const t of ['Cost per pick₹0.200', 'Looms64', 'TFO machines16', 'Fabrics4']) expect(card).toContain(t);
    cleanup();
    await open('#/unit/u_2/edit');
    await screen.findByText('TFO division');
    cleanup();
    // the old Ranking address opens the Rank view of Fabrics
    await open('#/ranking');
    await screen.findByText(/best first/);
    await waitFor(() => expect(location.hash).toBe('#/fabrics'));
    expect(screen.getByRole('button', { name: 'Rank' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.change(screen.getByLabelText('Rank by'), { target: { value: 'u_2' } });
    await waitFor(() => expect(document.querySelectorAll('.rank li').length).toBe(4));
    expect(document.querySelector('.rank li').textContent).toContain('+₹0.076');
    cleanup();
    await open('#/settings');
    await screen.findByText('Data source');
  });
});

describe('exports', () => {
  it('WhatsApp text carries spec and price, not costs', () => {
    const idx = buildIndex(sampleTables());
    const f = idx.fabricsById.f_crepe;
    const t = whatsappText(f, fabricCalc(f, idx), idx);
    expect(t).toContain('*Poly Crepe 60 (RFD)*');
    expect(t).toContain('Reed × Pick: 100 × 80');
    expect(t).toContain('Weft: 75D Polyester FDY 2000 TPM S/Z (2S:2Z)');
    expect(t).toContain('Price ₹45.00 / m');
    expect(t).not.toMatch(/realisation|RM cost/i);
  });
  it('file names follow YYYY-MM-DD_descriptive-name.ext', () => {
    expect(fileName('Poly Crepe 60', 'spec', 'pdf')).toMatch(/^\d{4}-\d{2}-\d{2}_poly-crepe-60_spec\.pdf$/);
  });
});

describe('laptop layout', () => {
  let orig;
  beforeAll(() => {
    orig = window.matchMedia;
    window.matchMedia = (q) => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} });
  });
  afterAll(() => {
    window.matchMedia = orig;
  });

  it('shows the sidebar instead of the tab bar, and fabrics as a sortable table', async () => {
    await open('#/fabrics');
    await screen.findByText('Fabric Database');
    expect(document.querySelector('.tabbar')).toBeNull();
    expect(document.querySelector('.sidebar').textContent).toContain('Demo data on this device');
    const names = () => [...document.querySelectorAll('.ftable tbody .tq b')].map((n) => n.textContent);
    await waitFor(() => expect(names().length).toBe(5));
    // default order matches the phone list: realisation with VATAV, highest first
    const phone = computeOrder();
    expect(names()).toEqual(phone);
    fireEvent.click(screen.getByRole('button', { name: /^Quality/ }));
    await waitFor(() => expect(names()).toEqual([...phone].sort((a, b) => a.localeCompare(b))));
    fireEvent.click(screen.getByRole('button', { name: /^Quality/ }));
    await waitFor(() => expect(names()).toEqual([...phone].sort((a, b) => b.localeCompare(a))));
  });

  it('opens a fabric from the table with the answer beside every tab, and Escape closes a dialog', async () => {
    await open('#/fabrics');
    await waitFor(() => expect(document.querySelectorAll('.ftable tbody tr').length).toBe(5));
    fireEvent.click(document.querySelector('.ftable tbody tr'));
    await waitFor(() => expect(document.querySelector('.cols > .rail .answer')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await waitFor(() => expect(document.querySelector('.sheet')).not.toBeNull());
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(document.querySelector('.sheet')).toBeNull());
  });


  it('the side menu has the five tabs, with the calculator, Compare and rates to check under theirs', async () => {
    await open('#/fabrics');
    await screen.findByText('Fabric Database');
    const labels = [...document.querySelectorAll('.sidebar .sb-item .sb-label')].map((n) => n.textContent);
    expect(labels).toEqual(['Fabrics', 'Quick calculator', 'Compare spindles', 'Yarns', 'Rates to check', 'Units', 'Planner', 'Chatbot', 'Settings and guide']);
  });

  it('"/" opens the app search in the side menu (1.27.0)', async () => {
    await open('#/fabrics');
    await screen.findByText('Fabric Database');
    fireEvent.keyDown(document.body, { key: '/' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Search the app')));
    expect(document.querySelector('.sidebar .sb-search')).toBeTruthy();
  });
});

function computeOrder() {
  const idx = buildIndex(sampleTables());
  return Object.values(idx.fabricsById)
    .map((f) => ({ name: f.name, v: fabricCalc(f, idx).realisationNetPerPick }))
    .sort((a, b) => (b.v ?? -Infinity) - (a.v ?? -Infinity))
    .map((x) => x.name);
}

describe('spindle profit sort', () => {
  it('needs a unit; lists that unit\'s TPM fabrics only, highest first; a non-TPM fabric has no tile', async () => {
    const idx = buildIndex(sampleTables());
    const unitId = 'u_2';
    const all = computeRows(idx, { unitId });
    const rows = computeRows(idx, { unitId, filters: { ...defaultFilters(), sort: 'spindle' } });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThan(all.length);
    expect(rows.every((r) => r.calc.tfoClass !== 'Non-TPM')).toBe(true);
    const vals = rows.map((r) => r.spin.value).filter((v) => v !== null);
    expect(vals).toEqual([...vals].sort((a, b) => b - a));
    expect(computeRows(idx, { filters: { ...defaultFilters(), sort: 'spindle' } })).toHaveLength(0);
    const plain = all.find((r) => r.calc.tfoClass === 'Non-TPM');
    await open(`#/fabric/${plain.fabric.id}`);
    fireEvent.click((await screen.findAllByRole('button', { name: /^More about/ }))[0]);
    await screen.findByText('Profit per pick', { selector: '.sheet *' });
    expect(screen.queryByText(/Spindle profitability/)).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Production' }));
    await screen.findByText(/looms$/, { selector: 'h2' });
    expect(document.querySelector('#sec-spindles')).toBeNull();
    expect(screen.queryByText(/TFO side/)).toBeNull();
    cleanup();
  });
});

describe('loom realisation sort', () => {
  const idx = buildIndex(sampleTables());
  it('one sort per loom width of the selected unit; none without a unit', () => {
    expect(sortOptions(null, idx).some((o) => String(o.value).startsWith('loom:'))).toBe(false);
    expect(sortOptions(idx.unitsById.u_2, idx).filter((o) => String(o.value).startsWith('loom:')).map((o) => o.value)).toEqual(['loom:190', 'loom:280']);
    expect(sortOptions(idx.unitsById.u_caj, idx).filter((o) => String(o.value).startsWith('loom:'))).toEqual([]);
  });
  it('lists the fabrics that fit that width, highest ₹ per loom per day first, blanks last', () => {
    const unitId = 'u_2';
    for (const w of [190, 280]) {
      const rows = computeRows(idx, { unitId, filters: { ...defaultFilters(), sort: `loom:${w}` } });
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r) => r.loomReal.find((x) => x.width === w).panna)).toBe(true);
      const vals = rows.map((r) => r.loomReal.find((x) => x.width === w).value);
      const firstNull = vals.findIndex((v) => v === null);
      const filled = firstNull < 0 ? vals : vals.slice(0, firstNull);
      expect(filled).toEqual([...filled].sort((a, b) => b - a));
      if (firstNull >= 0) expect(vals.slice(firstNull).every((v) => v === null)).toBe(true);
    }
    expect(computeRows(idx, { filters: { ...defaultFilters(), sort: 'loom:190' } }).length).toBe(computeRows(idx, {}).length);
  });
});

describe('loom realisation sort in the list', () => {
  it('a saved loom sort shows ₹ a loom a day on each row and survives the unit being set', async () => {
    const { saveListState } = await import('./listState.js');
    saveListState({ search: '', unitId: 'u_2', filters: { ...defaultFilters(), sort: 'loom:190' } });
    await open('#/fabrics');
    await screen.findByText('Poly Crepe 60 (RFD)');
    expect(screen.getByLabelText('Sort by').value).toBe('loom:190');
    expect(screen.getByText('Poly Crepe 60 (RFD)').closest('button').textContent).toMatch(/₹6,023/);
    cleanup();
    // All units: the loom sort is not available, so the list returns to ₹ per pick
    saveListState({ search: '', unitId: 'all', filters: { ...defaultFilters(), sort: 'loom:190' } });
    await open('#/fabrics');
    await screen.findByText('Poly Crepe 60 (RFD)');
    await waitFor(() => expect(screen.getByLabelText('Sort by').value).toBe('realisation'));
    expect(screen.getByText('Poly Crepe 60 (RFD)').closest('button').textContent).not.toMatch(/₹6,023/);
  });
});

describe('daily consumption for a fabric in no unit', () => {
  it('uses the unit with loom groups and says the fabric is not assigned to it', async () => {
    const t = sampleTables();
    t.Assignments = t.Assignments.filter((x) => x.fabric_id !== 'f_crepe');
    localStorage.setItem('fm.demo.v1', JSON.stringify(t));
    await open('#/fabric/f_crepe');
    await screen.findByText('Not assigned to any unit, so profit is not shown');
    fireEvent.click(screen.getByRole('button', { name: 'Production' }));
    await screen.findByText('190 cm looms');
    expect(document.body.textContent).toMatch(/Not assigned to any unit\. These figures are for Unit 2/);
    expect(screen.getByText('190 cm looms').closest('.section').textContent).toContain('15.9 kg');
    cleanup();
  });
});

describe('fabric list state sticks', () => {
  it('keeps sort, filters and search after the list is left and reopened', async () => {
    const { loadListState, saveListState, resetListState } = await import('./listState.js');
    resetListState();
    const base = loadListState(defaultFilters());
    saveListState({ ...base, search: 'crape', unitId: 'u1', filters: { ...base.filters, sort: 'gsm', weaves: ['Plain'] } });
    // new module state (as after a reload) reads it back from storage
    const again = loadListState(defaultFilters());
    expect(again.search).toBe('crape');
    expect(again.filters.sort).toBe('gsm');
    expect(again.filters.weaves).toEqual(['Plain']);
    saveListState({ search: '', unitId: 'all', filters: defaultFilters() });
    expect(loadListState(defaultFilters()).filters.sort).toBe('realisation');
    resetListState();
  });
});

describe('Planner', () => {
  const box = (label) => screen.getByLabelText(label);
  const part = (name) => fireEvent.click(within(document.querySelector('.ptabs')).getByRole('button', { name }));
  const openRow = (name, group) => fireEvent.click(within([...document.querySelectorAll('.pgrid > .section')].find((s) => s.querySelector('h2').textContent === group)).getByRole('button', { name: new RegExp(`^${name.replace(/[()]/g, '\\$&')}`) }));
  async function addQuality(group, name) {
    fireEvent.click(screen.getByRole('button', { name: `Add a quality to ${group}` }));
    fireEvent.click(await screen.findByText(new RegExp(`^${name.replace(/[()]/g, '\\$&')}`), { selector: '.pick-opt' }));
    await waitFor(() => expect(document.querySelector('.pick-opt')).toBeNull());
  }

  it('adds qualities, TFO sides and a receipt, edits and resets a setting, saves and reopens a plan', async () => {
    await open('#/planner');
    await screen.findByRole('heading', { name: 'Planner' });
    expect(document.querySelector('.tabbar').textContent).toContain('Planner');
    // dobby fabrics only under dobby groups
    fireEvent.click(screen.getByRole('button', { name: 'Add a quality to 280 cm Plain' }));
    expect(screen.queryByRole('button', { name: /^Viscose Nylon Dobby/ })).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]);
    await addQuality('190 cm Dobby', 'Poly Crepe 60 (RFD)');
    fireEvent.input(box('Looms Poly Crepe 60 (RFD) 190 cm Dobby'), { target: { value: '10' } });
    // 800 RPM × 1440 × 85% ÷ (80 × 39.37) = 311 m per loom per day, so 3,109 m for 10 looms; the row opens for the rest
    await screen.findByText(/3,109 m a day/);
    expect(screen.getByText('10 of 24 looms')).toBeTruthy();
    openRow('Poly Crepe 60 (RFD)', '190 cm Dobby');
    expect((await screen.findByText('Metres a loom a day')).parentElement.textContent).toContain('311');
    part('Yarn');
    await screen.findByRole('heading', { name: 'Production by quality' });
    expect(screen.getAllByText('3,109 m').length).toBe(2);
    part('Looms');
    // 280 cm has no 280 cm RPM in master for this fabric: needs entry
    await addQuality('280 cm Plain', 'Poly Crepe 60 (RFD)');
    // looms not typed yet, so nothing is left out; the row asks for its RPM by itself
    expect(screen.getByText('needs an RPM')).toBeTruthy();
    fireEvent.input(box('Looms Poly Crepe 60 (RFD) 280 cm Plain'), { target: { value: '5' } });
    await screen.findByText(/Poly Crepe 60 \(RFD\) on 280 cm Plain has no RPM, so its 5 looms are left out/);
    fireEvent.input(box('RPM Poly Crepe 60 (RFD) 280 cm Plain'), { target: { value: '650' } });
    await waitFor(() => expect(screen.queryByText(/has no RPM/)).toBeNull());
    // edit and reset the 190 cm RPM (one row is open at a time)
    openRow('Poly Crepe 60 (RFD)', '190 cm Dobby');
    await screen.findByLabelText('RPM Poly Crepe 60 (RFD) 190 cm Dobby');
    fireEvent.input(box('RPM Poly Crepe 60 (RFD) 190 cm Dobby'), { target: { value: '850' } });
    fireEvent.blur(box('RPM Poly Crepe 60 (RFD) 190 cm Dobby'));
    await screen.findByText(/master 800/);
    fireEvent.click(screen.getByRole('button', { name: 'Reset RPM Poly Crepe 60 (RFD) 190 cm Dobby' }));
    await waitFor(() => expect(screen.queryByText(/master 800/)).toBeNull());
    expect(box('RPM Poly Crepe 60 (RFD) 190 cm Dobby').value).toBe('800');
    // TFO sides and a receipt
    part('TFO');
    fireEvent.click(screen.getByRole('button', { name: 'Add a TPM yarn to M/C 1–12' }));
    fireEvent.click(await screen.findByRole('button', { name: '75D Polyester FDY 2000 TPM S/Z' }));
    fireEvent.input(box('Sides 75D Polyester FDY 2000 TPM S/Z M/C 1–12'), { target: { value: '4' } });
    expect(screen.getByText('4 of 24 sides')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add yarn received from outside' }));
    fireEvent.click(await screen.findByRole('button', { name: '75D Polyester FDY 2000 TPM S/Z' }));
    fireEvent.input(box('kg per day 75D Polyester FDY 2000 TPM S/Z'), { target: { value: '25' } });
    expect(screen.getAllByText('75D Polyester FDY 2000 TPM S/Z').length).toBeGreaterThan(2); // balance, the TFO row, the receipt
    // save, then clear, then reopen
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.input(await screen.findByLabelText('Plan name'), { target: { value: 'Test plan' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));
    await screen.findByText(/Test plan, /, { selector: '.plan-state' });
    const more = () => fireEvent.click(screen.getByRole('button', { name: 'More: saved plans, share, clear' }));
    more();
    fireEvent.click(await screen.findByRole('button', { name: 'Clear plan' }));
    await screen.findByText('Clear the plan?');
    fireEvent.click(screen.getAllByRole('button', { name: 'Clear plan' }).pop());
    await screen.findByText(/working plan, not saved yet/i, { selector: '.plan-state' });
    part('Looms');
    expect(screen.queryByLabelText('Looms Poly Crepe 60 (RFD) 190 cm Dobby')).toBeNull();
    more();
    fireEvent.click(await screen.findByRole('button', { name: 'Saved plans' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
    await screen.findByText(/Test plan, /, { selector: '.plan-state' });
    expect(box('Looms Poly Crepe 60 (RFD) 190 cm Dobby').value).toBe('10');
    openRow('Poly Crepe 60 (RFD)', '280 cm Plain');
    await screen.findByLabelText('RPM Poly Crepe 60 (RFD) 280 cm Plain');
    expect(box('RPM Poly Crepe 60 (RFD) 280 cm Plain').value).toBe('650');
    part('TFO');
    expect((await screen.findByLabelText('Sides 75D Polyester FDY 2000 TPM S/Z M/C 1–12')).value).toBe('4');
  });

  it('hides every rupee figure when ₹ is hidden, and remembers the choice', async () => {
    await resetDemo();
    local.remove('fm.planner.v1');
    await open('#/planner');
    await screen.findByRole('heading', { name: 'Planner' });
    await addQuality('190 cm Dobby', 'Poly Crepe 60 (RFD)');
    fireEvent.input(box('Looms Poly Crepe 60 (RFD) 190 cm Dobby'), { target: { value: '10' } });
    await screen.findByText(/3,109 m a day/);
    openRow('Poly Crepe 60 (RFD)', '190 cm Dobby');
    const toggle = screen.getByRole('button', { name: '₹ shown' });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Realisation a day')).toBeTruthy();
    // four headline figures; the rest open with All figures (B3)
    expect(document.querySelectorAll('.pf > div').length).toBe(4);
    expect(screen.queryByText('Average ₹ per pick')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'All figures' }));
    expect(screen.getByText('Average ₹ per pick')).toBeTruthy();
    expect(screen.getByText('Realisation a loom')).toBeTruthy();
    fireEvent.click(toggle);
    await waitFor(() => expect(screen.queryByText('Realisation a day')).toBeNull());
    // not one ₹ on the screen but the switch itself, on every part
    for (const p of ['Reeds', 'TFO', 'Yarn', 'Looms']) {
      part(p);
      await waitFor(() => expect(within(document.querySelector('.ptabs')).getByRole('button', { name: p }).getAttribute('aria-pressed')).toBe('true'));
      expect(document.querySelector('.main').textContent.replace('₹ hidden', '')).not.toContain('₹');
    }
    // production and balance stay
    expect(screen.getByText('Metres a day')).toBeTruthy();
    expect(screen.getByText('TPM yarn, net a day')).toBeTruthy();
    // the choice is kept on this device
    expect(local.get('fm.planner.v1').showMoney).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '₹ hidden' }));
    await screen.findByText('Realisation a day');
  });
  it('plans a unit without TFO: no TFO figures, profit at its own cost per pick, and All units adds up saved plans', async () => {
    await resetDemo();
    local.remove('fm.planner.v1');
    const caj = getIndex().unitsById.u_caj;
    await saveUnit(caj, [{ make: 'Chinese', reed_width_cm: 190, shedding: 'Plain', looms: 32 }], []);
    await open('#/planner');
    await screen.findByRole('heading', { name: 'Planner' });
    // units with loom groups, plus All units
    const unit = screen.getByLabelText('Unit');
    expect([...unit.options].map((o) => o.textContent)).toEqual(['Unit 2', 'Chinese AJ', 'All units']);
    fireEvent.change(unit, { target: { value: 'u_caj' } });
    await screen.findByText('190 cm Plain');
    expect(screen.queryByText('TPM yarn, net a day')).toBeNull();
    part('TFO');
    await screen.findByText('No TFO in this unit');
    part('Looms');
    await addQuality('190 cm Plain', 'Poly Crepe 60 (RFD)');
    fireEvent.input(box('Looms Poly Crepe 60 (RFD) 190 cm Plain'), { target: { value: '10' } });
    await screen.findByText(/m a day, ₹/);
    expect(screen.getByText('Profit a day')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'All figures' }));
    expect(screen.getByText('Cost per pick here').parentElement.textContent).toContain('₹0.185');
    // TPM yarn is still counted, tagged as coming from outside
    part('Yarn');
    expect((await screen.findAllByText('TPM, no TFO here')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.input(await screen.findByLabelText('Plan name'), { target: { value: 'CAJ plan' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));
    await screen.findByText(/^CAJ plan, /);
    // All units: read-only, the saved plan is counted
    fireEvent.change(screen.getByLabelText('Unit'), { target: { value: 'all' } });
    await screen.findByText('Latest saved plan of each unit');
    expect(screen.getByText(/CAJ plan, /)).toBeTruthy();
    expect(screen.getByText('Profit a day')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.getByText('No saved plan yet')).toBeTruthy();
  });
  it('a tried yarn rate: named in the green bar on every part, in memory only, reset from the bar', async () => {
    await resetDemo();
    local.remove('fm.tempRates.v1');
    const ratesBefore = JSON.stringify(getState().tables.YarnRates);
    await open('#/fabric/f_crepe/costing');
    await screen.findByText('Total cost');
    const dock = () => document.querySelector('.dock');
    expect(dock().textContent).not.toMatch(/Trying/);
    const input = screen.getByLabelText('Temporary rate for 75D Polyester FDY');
    fireEvent.input(input, { target: { value: '140' } });
    fireEvent.blur(input);
    await waitFor(() => expect(dock().textContent).toMatch(/Trying 75D Polyester FDY ₹140/));
    expect(document.body.textContent).toMatch(/₹140 \+ ₹50 = ₹190/);
    // the fabric page has its own bar, so the strip is not shown here
    expect(document.querySelector('.temp-strip')).toBeNull();
    for (const p of ['Construction', 'Production', 'Overview']) {
      fireEvent.click(screen.getByRole('button', { name: p }));
      await waitFor(() => expect(screen.getByRole('button', { name: p }).getAttribute('aria-current')).toBe('page'));
      expect(dock().textContent).toMatch(/Trying 75D Polyester FDY ₹140/);
    }
    // 1.39.0: kept in memory only, never on the device; the yarn master rows are untouched
    expect(getState().tempRates).toEqual({ y_fdy75: 140 });
    expect(local.get('fm.tempRates.v1')).toBeNull();
    expect(JSON.stringify(getState().tables.YarnRates)).toBe(ratesBefore);
    fireEvent.click(within(dock()).getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(getState().tempRates).toEqual({}));
    // on Edit and the Guide the strip under the top bar says a rate is on, and its panel resets it
    fireEvent.click(screen.getByRole('button', { name: 'Costing' }));
    setTempRate('y_fdy75', 141);
    window.location.hash = '#/fabric/f_crepe/edit';
    await waitFor(() => expect(document.querySelector('.temp-strip').textContent).toMatch(/1 temporary yarn rate active/));
    fireEvent.click(document.querySelector('.temp-strip'));
    await screen.findByText('Temporary rates');
    fireEvent.click(screen.getByRole('button', { name: 'Reset all' }));
    await waitFor(() => expect(document.querySelector('.temp-strip')).toBeNull());
    expect(getState().tempRates).toEqual({});
  });

  it('1.39.0: temporary rates stay on the fabric, its Edit and the Guide, and clear on any other move', async () => {
    await resetDemo();
    await open('#/fabric/f_crepe/costing');
    await screen.findByText('Total cost');
    const input = screen.getByLabelText('Temporary rate for 75D Polyester FDY');
    fireEvent.input(input, { target: { value: '140' } });
    fireEvent.blur(input);
    await waitFor(() => expect(document.querySelector('.dock .what')).toBeTruthy());
    setTempPrice('f_crepe', 50);
    // Edit of the same fabric and a Guide page keep them
    window.location.hash = '#/fabric/f_crepe/edit';
    await waitFor(() => expect(location.hash).toBe('#/fabric/f_crepe/edit'));
    window.location.hash = '#/guide/temp-rates';
    await waitFor(() => expect(location.hash).toBe('#/guide/temp-rates'));
    window.location.hash = '#/fabric/f_crepe';
    await screen.findByText('What each unit earns');
    expect(getState().tempRates).toEqual({ y_fdy75: 140 });
    expect(getState().tempPrices).toEqual({ f_crepe: 50 });
    // another tab clears everything
    window.location.hash = '#/yarns';
    await waitFor(() => expect(getState().tempRates).toEqual({}));
    expect(getState().tempPrices).toEqual({});
    expect(document.querySelector('.temp-strip')).toBeNull();
    // another fabric clears too
    window.location.hash = '#/fabric/f_crepe';
    await screen.findByText('What each unit earns');
    setTempPrice('f_crepe', 52);
    const other = Object.keys(getIndex().fabricsById).find((id) => id !== 'f_crepe');
    window.location.hash = `#/fabric/${other}`;
    await waitFor(() => expect(getState().tempPrices).toEqual({}));
    cleanup();
  });

  it('a temporary rate can be cleared by emptying the field on the fabric page', async () => {
    await resetDemo();
    local.remove('fm.tempRates.v1');
    await open('#/fabric/f_crepe/costing');
    await screen.findByText('Total cost');
    const input = screen.getByLabelText('Temporary rate for 75D Polyester FDY');
    fireEvent.input(input, { target: { value: '140' } });
    fireEvent.blur(input);
    await waitFor(() => expect(getState().tempRates).toEqual({ y_fdy75: 140 }));
    fireEvent.input(screen.getByLabelText('Temporary rate for 75D Polyester FDY'), { target: { value: '' } });
    fireEvent.blur(screen.getByLabelText('Temporary rate for 75D Polyester FDY'));
    await waitFor(() => expect(getState().tempRates).toEqual({}));
    expect(document.querySelector('.dock .what')).toBeNull();
  });
  it('Save to master writes today\'s rate to the yarn master and drops the temporary rate', async () => {
    await resetDemo();
    local.remove('fm.tempRates.v1');
    expect(setTempRate('y_fdy75', '0')).toBe(false);
    expect(setTempRate('y_fdy75', 'abc')).toBe(false);
    expect(setTempRate('y_fdy75', '140')).toBe(true);
    await saveTempRateToMaster('y_fdy75');
    expect(getState().tempRates).toEqual({});
    expect(local.get('fm.tempRates.v1')).toBeNull();
    const rates = getIndex().ratesByYarn.y_fdy75;
    expect(rates[0].rate).toBe(140);
  });

  it('temporary sale rate: changes every figure, kept on the device, named in the green bar, reset from it', async () => {
    await resetDemo();
    local.remove('fm.tempPrices.v1');
    const before = JSON.stringify(getState().tables.Fabrics);
    const master = fabricCalc(getIndex().fabricsById.f_crepe, getIndex());
    await open('#/fabric/f_crepe/costing');
    await screen.findByText('Try a sale rate');
    const input = screen.getByLabelText('Temporary sale rate for Poly Crepe 60 (RFD)');
    fireEvent.input(input, { target: { value: '50' } });
    fireEvent.blur(input);
    await waitFor(() => expect(document.querySelector('.dock').textContent).toMatch(/Trying Sale rate ₹50\.00/));
    expect(getState().tempPrices).toEqual({ f_crepe: 50 });
    expect(local.get('fm.tempPrices.v1')).toBeNull();
    expect(JSON.stringify(getState().tables.Fabrics)).toBe(before);
    const now = fabricCalc(getIndex().fabricsById.f_crepe, getIndex());
    expect(now.price).toBe(50);
    expect(now.priceTemp).toBe(true);
    expect(now.masterPrice).toBe(45);
    expect(now.realisationNetPerPick).toBeGreaterThan(master.realisationNetPerPick);
    // the change against master shows beside the new figures
    expect(screen.getByText('Save to master')).toBeTruthy();
    expect(document.querySelector('.dock .delta').textContent).toBe(fmt.signedPick(now.realisationNetPerPick - master.realisationNetPerPick));
    expect(document.querySelector('.dock').textContent).toContain('+₹5.00');
    // the +₹1 chip moves it from the temporary rate
    fireEvent.click(screen.getByLabelText('Raise by 1 rupee'));
    await waitFor(() => expect(getState().tempPrices).toEqual({ f_crepe: 51 }));
    // files say so
    expect(tempRatesText(getIndex())).toMatch(/Temporary sale rate used.*Poly Crepe 60 \(RFD\) ₹51\.00\/m/);
    fireEvent.click(within(document.querySelector('.dock')).getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(getState().tempPrices).toEqual({}));
  });

  it('No profit chip lands on the rate where profit per pick at the unit is zero', async () => {
    await resetDemo();
    local.remove('fm.tempPrices.v1');
    const idx = getIndex();
    const f = idx.fabricsById.f_crepe;
    const unit = Object.values(idx.unitsById).find((u) => (idx.assignmentsByFabric.f_crepe || []).some((a) => a.unit_id === u.id) && u.cost_per_pick !== '');
    const p = priceForPick(fabricCalc(f, idx), f, Number(unit.cost_per_pick));
    expect(setTempPrice('f_crepe', p)).toBe(true);
    const c = fabricCalc(f, getIndex());
    expect(c.realisationNetPerPick).toBeCloseTo(Number(unit.cost_per_pick), 3); // price rounded to paise
    const z = priceForPick(fabricCalc(f, idx), f, 0);
    setTempPrice('f_crepe', z);
    expect(fabricCalc(f, getIndex()).realisationNetPerM).toBeCloseTo(0, 1);
  });

  it('Save to master makes the temporary sale rate the selling price with today\'s sale date', async () => {
    await resetDemo();
    local.remove('fm.tempPrices.v1');
    expect(setTempPrice('f_crepe', '0')).toBe(false);
    expect(setTempPrice('f_crepe', 'x')).toBe(false);
    expect(setTempPrice('f_crepe', '48.5')).toBe(true);
    const lines = (getIndex().linesByFabric.f_crepe || []).length;
    await saveTempPriceToMaster('f_crepe');
    expect(getState().tempPrices).toEqual({});
    expect(local.get('fm.tempPrices.v1')).toBeNull();
    const f = getIndex().fabricsById.f_crepe;
    expect(Number(f.price)).toBe(48.5);
    expect(f.sale_date).toBe(todayIst());
    expect(f.base_name).toBe('Poly Crepe');
    expect((getIndex().linesByFabric.f_crepe || []).length).toBe(lines);
  });
});
