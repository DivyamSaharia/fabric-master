// 1.39.0: temporary rates clear on leaving the fabric, spindles per loom in TFO per side, "Set …" links,
// folded loom widths with no RPM, and the Planner's kind filter, balance % and RPM Save to master.
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/preact';
import { App, tempHomeAfter } from './app.jsx';
import { answer } from './testUtil.js';
import { sampleTables } from './sampleData.js';
import { buildIndex, fabricCalc, loomPerDay, spindlesForUnit, tfoPerSide, tfoSpindlesPerLoom } from './calc.js';
import { computePlan, emptyPlan, keys } from './planner.js';
import { getIndex, getState, resetDemo } from './store.js';
import { resetListState } from './listState.js';

beforeAll(() => {
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
});

beforeEach(() => {
  cleanup();
  localStorage.clear();
  resetListState();
});

async function open(hash, tables) {
  if (tables) localStorage.setItem('fm.demo.v1', JSON.stringify(tables));
  window.location.hash = hash;
  render(<App />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
}

describe('temporary rates belong to the fabric page', () => {
  it('stay on the fabric, its Edit and the Guide; clear on any other page or another fabric', () => {
    expect(tempHomeAfter(null, ['fabric', 'f1'])).toEqual({ home: 'f1', clear: true });
    expect(tempHomeAfter('f1', ['fabric', 'f1'])).toEqual({ home: 'f1', clear: false });
    expect(tempHomeAfter('f1', ['fabric', 'f1', 'edit'])).toEqual({ home: 'f1', clear: false });
    expect(tempHomeAfter('f1', ['guide', 'temp-rates'])).toEqual({ home: 'f1', clear: false });
    expect(tempHomeAfter('f1', ['fabric', 'f2'])).toEqual({ home: 'f2', clear: true });
    expect(tempHomeAfter('f1', ['fabrics'])).toEqual({ home: null, clear: true });
    expect(tempHomeAfter('f1', ['planner'])).toEqual({ home: null, clear: true });
    expect(tempHomeAfter('f1', ['fabric', 'new'])).toEqual({ home: null, clear: true });
  });
});

describe('spindles per loom on the TFO per side tile', () => {
  it('equals the unit card spindles (single panna, 190 cm) for every TFO type', () => {
    const idx = buildIndex(sampleTables());
    const f = idx.fabricsById.f_crepe;
    const c = fabricCalc(f, idx);
    const unit = idx.unitsById.u_2;
    const loom = loomPerDay(c, f, unit, 1, 190);
    const ref = spindlesForUnit(c, f, unit, idx, 1);
    for (const t of tfoPerSide(c, unit, idx)) {
      const s = tfoSpindlesPerLoom(c, t, loom);
      const r = ref.find((x) => x.type.id === t.type.id);
      expect(s.total).toBeCloseTo(r.total, 9);
      expect(s.warp + s.weft).toBeCloseTo(s.total, 9);
      expect(s.warp).toBeCloseTo(r.perYarn.filter((p) => p.side === 'warp').reduce((a, p) => a + p.spindles, 0), 9);
    }
  });
  it('is blank with the yarns to fix when a speed is missing, and when the loom has no output', () => {
    const t = sampleTables();
    t.TfoSpeeds = t.TfoSpeeds.filter((s) => !(s.tfo_type_id === 'tt2' && s.yarn_id === 'y_tpm75'));
    const idx = buildIndex(t);
    const f = idx.fabricsById.f_crepe;
    const c = fabricCalc(f, idx);
    const unit = idx.unitsById.u_2;
    const tiles = tfoPerSide(c, unit, idx);
    const t2 = tiles.find((x) => x.type.id === 'tt2');
    const s = tfoSpindlesPerLoom(c, t2, loomPerDay(c, f, unit, 1, 190));
    expect(s.total).toBeNull();
    expect(s.missing.map((y) => y.yarn.id)).toEqual(['y_tpm75']);
    const none = tfoSpindlesPerLoom(c, tiles[0], loomPerDay(c, f, unit, 1, 280));
    expect(none.total).toBeNull();
    expect(none.noLoom).toBe(true);
  });
});

describe('"Set …" links', () => {
  it('a missing TFO speed opens the unit page with Add speed filled in', async () => {
    const t = sampleTables();
    t.TfoSpeeds = t.TfoSpeeds.filter((s) => !(s.tfo_type_id === 'tt2' && s.yarn_id === 'y_tpm75'));
    await open('#/fabric/f_crepe', t);
    await screen.findByText('Sale rate');
    const tile = [...document.querySelectorAll('.tiles .tile.tfo')].find((x) => x.textContent.includes('M/C 13–16'));
    expect(tile.textContent).toContain('Set the TFO speed of every TPM yarn above');
    fireEvent.click(within(tile).getByRole('button', { name: /Set TFO speed/ }));
    await waitFor(() => expect(location.hash).toMatch(/^#\/unit\/u_2\?speedYarn=y_tpm75&speedType=tt2$/));
    const sheet = await screen.findByRole('dialog', { name: 'Add speed' });
    expect(within(sheet).getByLabelText('TPM yarn').value).toBe('y_tpm75');
    expect(within(sheet).getByLabelText('TFO type').value).toBe('tt2');
    // the unit card on the fabric page links too
    cleanup();
    await open('#/fabric/f_crepe', t);
    await screen.findByText('Sale rate');
    const unitLinks = document.querySelectorAll('#sec-units .fix-link');
    expect([...unitLinks].some((b) => /No speed set for this TFO type/.test(b.textContent))).toBe(true);
  });

  it('a missing loom RPM opens Edit on that RPM box', async () => {
    await open('#/fabric/f_crepe');
    await screen.findByText('Sale rate');
    fireEvent.click(document.querySelector('.tiles .fold-tile .fix-link'));
    await waitFor(() => expect(location.hash).toBe('#/fabric/f_crepe/edit?focus=rpm_dp'));
    const box = await screen.findByLabelText('Loom RPM (double panna)');
    await waitFor(() => expect(document.activeElement).toBe(box));
  });

  it('the Production centre folds loom groups with no RPM into one line', async () => {
    await open('#/fabric/f_crepe');
    await screen.findByText('Production centre');
    const card = document.querySelector('#sec-production .prod-card');
    expect(card.textContent).not.toMatch(/280 cm · Plain/);
    const fold = card.querySelector('.fold-row');
    expect(fold.textContent).toContain('280 cm looms · no RPM set');
    expect(fold.textContent).toContain('1 loom group · tap to show');
    fireEvent.click(fold);
    expect(card.textContent).toMatch(/280 cm · Plain/);
    expect(card.querySelector('.fix-link').textContent).toContain('Set double panna RPM');
    fireEvent.click(card.querySelector('.fold-row'));
    expect(card.textContent).not.toMatch(/280 cm · Plain/);
  });
});

describe('Planner 1.39.0', () => {
  const box = (label) => screen.getByLabelText(label);
  async function addQuality(group, name) {
    fireEvent.click(screen.getByRole('button', { name: `Add a quality to ${group}` }));
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${name.replace(/[()]/g, '\\$&')}`) }));
  }

  it('balance % = balance ÷ consumption; nothing used → no %', () => {
    const idx = buildIndex(sampleTables());
    const plan = {
      ...emptyPlan('u_2'),
      looms: [{ fabricId: 'f_crepe', groupId: 'lg1', looms: 10 }],
      sides: [{ yarnId: 'y_tpm75', typeId: 'tt1', sides: 4 }],
      receipts: [{ yarnId: 'y_tpm100', kg: 5 }],
    };
    const m = computePlan(plan, idx);
    for (const b of m.balance) {
      if (b.consumption > 0) expect(b.pct).toBeCloseTo(((b.output + b.received - b.consumption) / b.consumption) * 100, 9);
      else expect(b.pct).toBeNull();
    }
    expect(m.balance.some((b) => b.pct === null)).toBe(true);
    expect(m.balance.some((b) => b.pct !== null)).toBe(true);
  });

  it('filters yarn consumption by kind, shows the balance %, and saves loom and TFO RPMs to master', async () => {
    await resetDemo();
    await open('#/planner');
    await screen.findByRole('heading', { name: 'Planner' });
    await addQuality('190 cm Dobby', 'Poly Crepe 60 (RFD)');
    fireEvent.input(box('Looms Poly Crepe 60 (RFD) 190 cm Dobby'), { target: { value: '10' } });
    await screen.findByText(/311 m\/day per loom/);
    // kind filter
    const sec = screen.getByRole('heading', { name: /Yarn consumption/ }).closest('section');
    const names = () => [...sec.querySelectorAll('.pline-name')].map((n) => n.textContent);
    const all = names();
    expect(all.some((n) => /TPM/.test(n))).toBe(true);
    expect(all.some((n) => n !== 'Total' && !/TPM/.test(n))).toBe(true);
    fireEvent.click(within(sec).getByRole('button', { name: 'TPM' }));
    expect(names().filter((n) => !n.startsWith('Total')).every((n) => /TPM/.test(n))).toBe(true);
    expect(names().pop()).toBe('Total · TPM');
    fireEvent.click(within(sec).getByRole('button', { name: 'Base' }));
    expect(names().filter((n) => !n.startsWith('Total')).every((n) => !/TPM/.test(n))).toBe(true);
    fireEvent.click(within(sec).getByRole('button', { name: 'Both' }));
    expect(names()).toEqual(all);
    // balance %: nothing made yet, so every used TPM yarn is −100% of its use
    const bal = screen.getByRole('heading', { name: 'TPM balance' }).closest('section');
    expect(bal.textContent).toContain('−100.0% of use');
    // loom RPM Save to master
    fireEvent.input(box('RPM Poly Crepe 60 (RFD) 190 cm Dobby'), { target: { value: '850' } });
    fireEvent.blur(box('RPM Poly Crepe 60 (RFD) 190 cm Dobby'));
    await screen.findByText('master 800');
    fireEvent.click(screen.getByRole('button', { name: 'Save RPM Poly Crepe 60 (RFD) 190 cm Dobby to master' }));
    await answer(true);
    await waitFor(() => expect(getIndex().fabricsById.f_crepe.loom_rpm).toBe(850));
    await waitFor(() => expect(screen.queryByText('master 800')).toBeNull());
    expect(box('RPM Poly Crepe 60 (RFD) 190 cm Dobby').value).toBe('850');
    // a 280 cm row writes the double panna RPM
    await addQuality('280 cm Plain', 'Poly Crepe 60 (RFD)');
    fireEvent.input(box('RPM Poly Crepe 60 (RFD) 280 cm Plain'), { target: { value: '650' } });
    fireEvent.blur(box('RPM Poly Crepe 60 (RFD) 280 cm Plain'));
    await screen.findByText('no master');
    fireEvent.click(screen.getByRole('button', { name: 'Save RPM Poly Crepe 60 (RFD) 280 cm Plain to master' }));
    await answer(false);
    expect(getIndex().fabricsById.f_crepe.loom_rpm_dp ?? '').toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Save RPM Poly Crepe 60 (RFD) 280 cm Plain to master' }));
    await answer(true);
    await waitFor(() => expect(getIndex().fabricsById.f_crepe.loom_rpm_dp).toBe(650));
    expect(getIndex().fabricsById.f_crepe.loom_rpm).toBe(850);
    // TFO RPM Save to master keeps the speed's efficiency
    fireEvent.click(screen.getByRole('button', { name: 'Add a TPM yarn to M/C 1–12' }));
    fireEvent.click(await screen.findByRole('button', { name: '75D TPM 2000 S/Z' }));
    fireEvent.input(box('TFO RPM 75D TPM 2000 S/Z M/C 1–12'), { target: { value: '19000' } });
    fireEvent.blur(box('TFO RPM 75D TPM 2000 S/Z M/C 1–12'));
    await screen.findByText('master 18,000');
    fireEvent.click(screen.getByRole('button', { name: 'Save TFO RPM 75D TPM 2000 S/Z M/C 1–12 to master' }));
    await answer(true);
    await waitFor(() => expect(getIndex().speedsByUnit.u_2.find((s) => s.id === 'sp1').rpm).toBe(19000));
    expect(getIndex().speedsByUnit.u_2.find((s) => s.id === 'sp1').efficiency).toBe(90);
    expect(getIndex().speedsByUnit.u_2.filter((s) => s.tfo_type_id === 'tt1' && s.yarn_id === 'y_tpm75')).toHaveLength(1);
    await waitFor(() => expect(screen.queryByText('master 18,000')).toBeNull());
    // the plan keeps no edit for what is now master
    await waitFor(() => {
      const settings = JSON.parse(localStorage.getItem('fm.planner.v1')).drafts.u_2.plan.settings;
      expect(settings[keys.rpm('f_crepe', 'lg1')]).toBeUndefined();
      expect(settings[keys.tfoRpm('y_tpm75', 'tt1')]).toBeUndefined();
    });
    expect(getState().tempRpms).toEqual({});
  });
});
