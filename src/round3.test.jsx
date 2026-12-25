// 1.26.0 layout and design (audit round 3) with demo data. No figure changes here: these check layout only.
import { describe, it, expect, beforeEach, beforeAll, afterAll, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/preact';
import { App } from './app.jsx';
import { answer, confirmOpen } from './testUtil.js';
import { resetListState } from './listState.js';
import { getState, resetDemo, setTempRate, clearAllTempRates } from './store.js';
import { local } from './storage.js';
import { gapText } from './screens/fabrics.jsx';
import { slotLabelIn } from './machines.js';
import { rateLabel } from './describe.js';
import { buildIndex } from './calc.js';
import { sampleTables } from './sampleData.js';

beforeAll(() => {
  window.scrollTo = () => {};
});

beforeEach(async () => {
  cleanup();
  localStorage.clear();
  resetListState();
  window.confirm = vi.fn(() => true);
  await resetDemo();
});

async function open(hash) {
  window.location.hash = hash;
  await new Promise((r) => setTimeout(r, 20)); // jsdom fires hashchange a moment later
  render(<App />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
}

describe('B10: one in-app confirm sheet', () => {
  it('deleting a fabric asks in the app, names it on a red button, and Cancel keeps it', async () => {
    await open('#/fabric/f_pv');
    fireEvent.click(await screen.findByRole('button', { name: /Delete fabric/ }));
    await waitFor(() => expect(confirmOpen()).toBe(true));
    expect(document.querySelector('.confirm-btns .btn.danger-fill').textContent).toBe('Delete PV Plain 60');
    expect(await answer(false)).toBe('Delete PV Plain 60?');
    expect(getState().tables.Fabrics.some((f) => f.id === 'f_pv')).toBe(true);
    expect(window.confirm).not.toHaveBeenCalled();
  });

  it('no screen calls the browser pop-up any more', async () => {
    const fs = await import('node:fs');
    const files = fs.readdirSync('src/screens').map((f) => `src/screens/${f}`).concat(['src/router.js', 'src/ui.jsx', 'src/store.js']);
    for (const f of files) expect(fs.readFileSync(f, 'utf8'), f).not.toMatch(/window\.confirm\(/);
  });
});

describe('fabric page layout', () => {
  it('no photo: the cloth drawn from its own construction, with Add photo on it', async () => {
    await open('#/fabric/f_crepe');
    await screen.findByText('Realisation a pick');
    const cloth = document.querySelector('.hanger .cloth');
    expect(cloth.style.backgroundImage).toContain('data:image/svg+xml');
    expect(cloth.textContent).toContain('Add photo');
  });

  it('four tabs: one part shows at a time, each has its own address, Back leaves the fabric', async () => {
    await open('#/fabric/f_geo');
    await screen.findByText('What each unit earns');
    const tabs = document.querySelector('.navbar .ftabs');
    expect([...tabs.querySelectorAll('button')].map((c) => c.textContent)).toEqual(['Overview', 'Costing', 'Construction', 'Production']);
    expect(screen.queryByText('Total ends')).toBeNull();
    const steps = window.history.length;
    fireEvent.click(screen.getByRole('button', { name: 'Construction' }));
    await screen.findByText('Total ends');
    expect(window.location.hash).toBe('#/fabric/f_geo/construction');
    expect(screen.queryByText('What each unit earns')).toBeNull();
    expect(window.history.length).toBe(steps); // tabs add no step, so Back goes to the list
    cleanup();
    await open('#/fabric/f_geo/construction');
    await screen.findByText('Total ends');
  });

  it('a figure has one home: warp and weft kg a day are on Production only', async () => {
    await open('#/fabric/f_moss');
    await screen.findByText('What each unit earns');
    expect(document.querySelector('#sec-units').textContent).not.toMatch(/kg/);
    fireEvent.click(screen.getByRole('button', { name: 'Production' }));
    await screen.findByText('Metres a day');
    expect(document.querySelector('.four').textContent).toMatch(/Warp[\d.]+ kgWeft[\d.]+ kg/);
  });

  it('B11: Delete is the last thing on Overview, in red', async () => {
    await open('#/fabric/f_crepe');
    await screen.findByText('What each unit earns');
    const rows = [...document.querySelectorAll('.body button')];
    expect(rows[rows.length - 1].textContent).toBe('Delete fabric');
    expect(rows[rows.length - 1].classList.contains('danger')).toBe(true);
  });

  it('the sale rate and each yarn rate have the same control: two steps down, the box, two steps up', async () => {
    await open('#/fabric/f_crepe/costing');
    await screen.findByText('Try a yarn rate');
    const steppers = [...document.querySelectorAll('.stepper')];
    expect(steppers.length).toBe(2);
    expect(steppers.map((s) => [...s.querySelectorAll('button')].map((b) => b.textContent))).toEqual([['−1', '−0.25', '+0.25', '+1'], ['−5', '−1', '+1', '+5']]);
    expect(screen.getByLabelText('Temporary sale rate for Poly Crepe 60 (RFD)').closest('.stepper')).toBe(steppers[0]);
    expect(screen.getByLabelText('Temporary rate for 75D Polyester FDY').closest('.stepper')).toBe(steppers[1]);
  });

  it('C5, A3: TPM is never amber: grey badges in the Planner and on the unit page', async () => {
    local.set('fm.planner.v1', { unitId: 'u_2', part: 'yarn', assignedOnly: false, showMoney: true, drafts: { u_2: { plan: { unitId: 'u_2', looms: [{ fabricId: 'f_crepe', groupId: 'lg1', looms: '12' }], sides: [], receipts: [], settings: {}, soldAs: {} }, planId: null, name: '', date: '', savedSig: '' } } });
    await open('#/planner');
    const b = await screen.findByText('TPM', { selector: '.badge' });
    expect(b.classList.contains('amber')).toBe(false);
    expect(b.classList.contains('gray')).toBe(true);
  });
});

describe('B14: the Temporary rates strip stays under the top bar', () => {
  it('sits inside the sticky top bar, and its panel opens', async () => {
    await open('#/fabrics');
    setTempRate('y_fdy75', 172);
    const strip = await waitFor(() => {
      const s = document.querySelector('.navbar .temp-strip');
      expect(s).not.toBeNull();
      return s;
    });
    fireEvent.click(strip);
    await screen.findByText('Temporary rates');
    // B11: Save to master is a filled button, Reset a link
    expect(document.querySelector('.temp-actions .btn.primary').textContent).toBe('Save to master');
    expect(document.querySelector('.temp-actions .link-btn').textContent).toBe('Reset');
    clearAllTempRates();
  });
});

describe('lists', () => {
  it('every row has the sale rate under ₹ per pick', async () => {
    await open('#/fabrics');
    await screen.findByText('PV Plain 60');
    const sales = [...document.querySelectorAll('.frow .sale')].map((x) => x.textContent);
    expect(sales.length).toBe(5);
    for (const t of sales) expect(t).toMatch(/^₹\d+\.\d\d\/(RFD )?m$/);
  });

  it('B7: the phone top bar has help, More and New fabric; Filters is a chip with its word', async () => {
    await open('#/fabrics');
    await screen.findByText('PV Plain 60');
    expect([...document.querySelectorAll('.navbar .acts button')].map((b) => b.getAttribute('aria-label'))).toEqual(['Help for this screen', 'More: search, settings, compare, export', 'New fabric']);
    expect(screen.getByText('Filters').closest('.chip')).toBeTruthy();
  });

  it('B15: a TPM yarn keeps base + delta on the left', () => {
    const idx = buildIndex(sampleTables());
    const r = rateLabel(idx.yarnsById.y_tpm75, idx);
    expect(r.sub).toBe('per kg');
    expect(r.basis).toBe('base ₹118 + ₹50');
  });

  it('C6: Ranking says the gap to the leader', async () => {
    expect(gapText(0.3, 0.3, 0)).toBe('best');
    expect(gapText(0.291, 0.3, 1)).toBe('₹0.009 below');
    expect(gapText(0.3, 0.3, 1)).toBe('same as best');
    await open('#/ranking');
    await screen.findByText('PV Plain 60');
    const gaps = [...document.querySelectorAll('.rank .gap')].map((x) => x.textContent);
    expect(gaps[0]).toBe('best');
    expect(gaps.length).toBe(5);
    expect(gaps.slice(1).every((g) => /below$|same as best/.test(g))).toBe(true);
  });

  it('B12: the loom make is dropped when the unit name says it', () => {
    const slot = { group: { make: 'Chinese', reed_width_cm: 190 } };
    expect(slotLabelIn({ name: 'Chinese AJ' }, slot)).toBe('Chinese AJ · 190 cm');
    expect(slotLabelIn({ name: 'Unit 2' }, { group: { make: 'Toyota', reed_width_cm: 280 } })).toBe('Unit 2 · Toyota · 280 cm');
  });
});

describe('B3: Planner headline figures', () => {
  it('four figures first, All figures for the rest; without ₹ the headline has no money in it', async () => {
    local.set('fm.planner.v1', {
      unitId: 'u_2', assignedOnly: false, showMoney: true,
      drafts: { u_2: { plan: { unitId: 'u_2', looms: [{ fabricId: 'f_crepe', groupId: 'lg1', looms: '12' }], sides: [{ yarnId: 'y_tpm75', typeId: 'tt1', sides: '6' }], receipts: [], settings: {}, soldAs: {} }, planId: null, name: '', date: '', savedSig: '' } },
    });
    await open('#/planner');
    await screen.findByRole('heading', { name: 'Planner' });
    const labels = () => [...document.querySelectorAll('.plan dt')].map((x) => x.textContent);
    expect(labels()).toEqual(['Realisation a day', 'Profit a day', 'Looms planned', 'TPM yarn, net a day']);
    // C7: yarns short is the net figure's second line, not a figure of its own
    expect(screen.getByText('TPM yarn, net a day').parentElement.querySelector('small').textContent).toMatch(/of \d+ yarns? short/);
    fireEvent.click(screen.getByRole('button', { name: 'All figures' }));
    expect(labels().length).toBe(14);
    fireEvent.click(screen.getByRole('button', { name: 'Fewer figures' }));
    fireEvent.click(screen.getByRole('button', { name: '₹ shown' }));
    await waitFor(() => expect(labels()).toEqual(['Looms planned', 'TPM yarn, net a day', 'Yarn used a day', 'Metres a day']));
    // Clear plan is red and asks in the app
    fireEvent.click(screen.getByRole('button', { name: 'More: saved plans, share, clear' }));
    const clear = (await screen.findByText('Clear plan')).closest('button');
    expect(clear.querySelector('.danger')).toBeTruthy();
    fireEvent.click(clear);
    expect(await answer(false)).toBe('Clear the plan?');
  });
});

describe('laptop', () => {
  let orig;
  beforeAll(() => {
    orig = window.matchMedia;
    window.matchMedia = (q) => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} });
  });
  afterAll(() => {
    window.matchMedia = orig;
  });

  it('B9, C8: no second Settings button in the top bar; the hint is in sentence case with the shortcuts', async () => {
    await open('#/fabrics');
    await screen.findByText('Fabric Database');
    expect(document.querySelector('.navbar button[aria-label="Settings"]')).toBeNull();
    const hint = document.querySelector('.keys-hint');
    expect(hint.textContent).toBe('Click a heading to sort. Press / or Ctrl K to search, 1–5 for tabs, Ctrl+S to save a form.');
  });
});
