// 1.39.0: temporary rates clear on leaving the fabric, "Set …" links,
// folded loom widths with no RPM, and the Planner's kind filter, balance % and RPM Save to master.
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/preact';
import { App, tempHomeAfter } from './app.jsx';
import { answer } from './testUtil.js';
import { sampleTables } from './sampleData.js';
import { buildIndex, fabricCalc, loomPerDay, spindlesForUnit, tfoPerSide } from './calc.js';
import { computePlan, emptyPlan, keys } from './planner.js';
import { deleteSpeed, getIndex, getState, resetDemo } from './store.js';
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
  await new Promise((r) => setTimeout(r, 20)); // jsdom fires hashchange a moment later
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

describe('"Set …" links', () => {
  it('a missing TFO speed is set in a pop-up on the fabric page', async () => {
    const t = sampleTables();
    t.TfoSpeeds = t.TfoSpeeds.filter((s) => !(s.tfo_type_id === 'tt2' && s.yarn_id === 'y_tpm75'));
    await open('#/fabric/f_crepe/production', t);
    await screen.findByText('What one TFO side twists a day');
    // the spindle table and the TFO list both offer it; it opens on the spot, without leaving the fabric
    const links = screen.getAllByRole('button', { name: /^Set speed/ });
    expect(links.length).toBe(2);
    fireEvent.click(links[0]);
    const sheet = await screen.findByRole('dialog', { name: 'Add speed' });
    expect(within(sheet).getByLabelText('TPM yarn').value).toBe('y_tpm75');
    expect(within(sheet).getByLabelText('TFO type').value).toBe('tt2');
    fireEvent.input(within(sheet).getByLabelText('RPM'), { target: { value: '21000' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(getIndex().speedsByUnit.u_2.find((s) => s.tfo_type_id === 'tt2' && s.yarn_id === 'y_tpm75').rpm).toBe(21000));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Set speed/ })).toBeNull());
    expect(location.hash).toBe('#/fabric/f_crepe/production');
  });

  it('an address from before 1.49.0 still opens the unit page with Add speed filled in', async () => {
    await resetDemo();
    await deleteSpeed(getIndex().speedsByUnit.u_2.find((s) => s.tfo_type_id === 'tt2' && s.yarn_id === 'y_tpm75').id);
    await open('#/unit/u_2?speedYarn=y_tpm75&speedType=tt2');
    const sheet = await screen.findByRole('dialog', { name: 'Add speed' });
    expect(within(sheet).getByLabelText('TPM yarn').value).toBe('y_tpm75');
    expect(within(sheet).getByLabelText('TFO type').value).toBe('tt2');
  });

  it('a missing loom RPM is set in a pop-up; the old address still opens Edit on that box', async () => {
    await open('#/fabric/f_crepe');
    await screen.findByText(/No RPM for 280 cm looms, so Unit 2 shows no figures on them/);
    fireEvent.click(screen.getByRole('button', { name: 'Set RPM' }));
    const pop = await screen.findByRole('dialog', { name: 'RPM on 280 cm looms' });
    fireEvent.input(within(pop).getByLabelText('Loom RPM'), { target: { value: '650' } });
    fireEvent.click(within(pop).getByRole('button', { name: 'Save to master' }));
    await waitFor(() => expect(Number(getIndex().fabricsById.f_crepe.loom_rpm_dp)).toBe(650));
    expect(Number(getIndex().fabricsById.f_crepe.loom_rpm)).toBe(800);
    expect(getIndex().fabricsById.f_crepe.base_name).toBe('Poly Crepe');
    await waitFor(() => expect(screen.queryByText(/No RPM for 280 cm looms/)).toBeNull());
    cleanup();
    await open('#/fabric/f_crepe/edit?focus=rpm_dp');
    const box = await screen.findByLabelText('Loom RPM (double panna)');
    await waitFor(() => expect(document.activeElement).toBe(box));
  });

});

describe('Planner 1.39.0', () => {
  const box = (label) => screen.getByLabelText(label);
  async function addQuality(group, name) {
    fireEvent.click(screen.getByRole('button', { name: `Add a quality to ${group}` }));
    fireEvent.click(await screen.findByText(new RegExp(`^${name.replace(/[()]/g, '\\$&')}`), { selector: '.pick-opt' }));
    await waitFor(() => expect(document.querySelector('.pick-opt')).toBeNull());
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
    await screen.findByText(/3,109 m a day/);
    const part = (n) => fireEvent.click(within(document.querySelector('.ptabs')).getByRole('button', { name: n }));
    const openRow = (group) => fireEvent.click(within([...document.querySelectorAll('.pgrid > .section')].find((s) => s.querySelector('h2').textContent === group)).getAllByRole('button', { name: /^(Poly Crepe|75D)/ })[0]);
    // kind filter
    part('Yarn');
    const sec = (await screen.findByRole('heading', { name: 'Yarn used, kg a day' })).closest('section');
    const names = () => [...sec.querySelectorAll('.use > div > b:first-child')].map((n) => n.textContent);
    const all = names();
    expect(all.some((n) => /TPM/.test(n))).toBe(true);
    expect(all.some((n) => n !== 'Total' && !/TPM/.test(n))).toBe(true);
    fireEvent.click(within(sec).getByRole('button', { name: 'TPM' }));
    await waitFor(() => expect(names().pop()).toBe('Total, TPM'));
    expect(names().filter((n) => !n.startsWith('Total')).every((n) => /TPM/.test(n))).toBe(true);
    fireEvent.click(within(sec).getByRole('button', { name: 'Base' }));
    await waitFor(() => expect(names().pop()).toBe('Total, base'));
    expect(names().filter((n) => !n.startsWith('Total')).every((n) => !/TPM/.test(n))).toBe(true);
    fireEvent.click(within(sec).getByRole('button', { name: 'Both' }));
    await waitFor(() => expect(names()).toEqual(all));
    // balance %: nothing made yet, so every used TPM yarn is −100% of its use
    part('TFO');
    expect((await screen.findByRole('heading', { name: 'TPM yarn, kg a day' })).closest('section').textContent).toContain('short (−100.0%)');
    part('Looms');
    openRow('190 cm Dobby');
    await screen.findByLabelText('RPM Poly Crepe 60 (RFD) 190 cm Dobby');
    // loom RPM Save to master
    fireEvent.input(box('RPM Poly Crepe 60 (RFD) 190 cm Dobby'), { target: { value: '850' } });
    fireEvent.blur(box('RPM Poly Crepe 60 (RFD) 190 cm Dobby'));
    await screen.findByText(/master 800/);
    fireEvent.click(screen.getByRole('button', { name: 'Save RPM Poly Crepe 60 (RFD) 190 cm Dobby to master' }));
    await answer(true);
    await waitFor(() => expect(getIndex().fabricsById.f_crepe.loom_rpm).toBe(850));
    await waitFor(() => expect(screen.queryByText(/master 800/)).toBeNull());
    expect(box('RPM Poly Crepe 60 (RFD) 190 cm Dobby').value).toBe('850');
    // a 280 cm row writes the double panna RPM
    await addQuality('280 cm Plain', 'Poly Crepe 60 (RFD)');
    fireEvent.input(box('RPM Poly Crepe 60 (RFD) 280 cm Plain'), { target: { value: '650' } });
    fireEvent.blur(box('RPM Poly Crepe 60 (RFD) 280 cm Plain'));
    await screen.findByText(/no master/);
    fireEvent.click(screen.getByRole('button', { name: 'Save RPM Poly Crepe 60 (RFD) 280 cm Plain to master' }));
    await answer(false);
    expect(getIndex().fabricsById.f_crepe.loom_rpm_dp ?? '').toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Save RPM Poly Crepe 60 (RFD) 280 cm Plain to master' }));
    await answer(true);
    await waitFor(() => expect(getIndex().fabricsById.f_crepe.loom_rpm_dp).toBe(650));
    expect(getIndex().fabricsById.f_crepe.loom_rpm).toBe(850);
    // TFO RPM Save to master keeps the speed's efficiency
    part('TFO');
    fireEvent.click(screen.getByRole('button', { name: 'Add a TPM yarn to M/C 1–12' }));
    fireEvent.click(await screen.findByText('75D Polyester FDY 2000 TPM S/Z', { selector: '.pick-opt' }));
    await waitFor(() => expect(document.querySelector('.pick-opt')).toBeNull());
    openRow('M/C 1–12');
    await screen.findByLabelText('TFO RPM 75D Polyester FDY 2000 TPM S/Z M/C 1–12');
    fireEvent.input(box('TFO RPM 75D Polyester FDY 2000 TPM S/Z M/C 1–12'), { target: { value: '19000' } });
    fireEvent.blur(box('TFO RPM 75D Polyester FDY 2000 TPM S/Z M/C 1–12'));
    await screen.findByText(/master 18,000/);
    fireEvent.click(screen.getByRole('button', { name: 'Save TFO RPM 75D Polyester FDY 2000 TPM S/Z M/C 1–12 to master' }));
    await answer(true);
    await waitFor(() => expect(getIndex().speedsByUnit.u_2.find((s) => s.id === 'sp1').rpm).toBe(19000));
    expect(getIndex().speedsByUnit.u_2.find((s) => s.id === 'sp1').efficiency).toBe(90);
    expect(getIndex().speedsByUnit.u_2.filter((s) => s.tfo_type_id === 'tt1' && s.yarn_id === 'y_tpm75')).toHaveLength(1);
    await waitFor(() => expect(screen.queryByText(/master 18,000/)).toBeNull());
    // the plan keeps no edit for what is now master
    await waitFor(() => {
      const settings = JSON.parse(localStorage.getItem('fm.planner.v1')).drafts.u_2.plan.settings;
      expect(settings[keys.rpm('f_crepe', 'lg1')]).toBeUndefined();
      expect(settings[keys.tfoRpm('y_tpm75', 'tt1')]).toBeUndefined();
    });
    expect(getState().tempRpms).toEqual({});
  });
});
