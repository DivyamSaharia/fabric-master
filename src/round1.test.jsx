// 1.24.0 bug fixes (audit A1, A5, A6, B8) with demo data.
import { describe, it, expect, beforeEach, beforeAll, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/preact';
import { App } from './app.jsx';
import { answer, confirmOpen } from './testUtil.js';
import { resetListState } from './listState.js';
import { resetDemo } from './store.js';
import { local } from './storage.js';
import { partOf } from './screens/planner.jsx';

beforeAll(() => {
  window.scrollTo = () => {};
});

beforeEach(async () => {
  cleanup();
  localStorage.clear();
  resetListState();
  window.confirm = () => true;
});

async function open(hash) {
  window.location.hash = hash;
  await new Promise((r) => setTimeout(r, 20)); // jsdom fires hashchange a moment later
  render(<App />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
}

describe('A1: Cancel asks before throwing away changes', () => {
  it('fabric editor: no question without changes; with changes, "stay" keeps the form and "discard" leaves', async () => {
    await open('#/fabric/f_crepe/edit');
    const name = await screen.findByLabelText('Quality name');
    fireEvent.input(name, { target: { value: 'Poly Crepe Changed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    // the app's own sheet asks (1.26.0, B10); Keep editing stays
    expect(await answer(false)).toBe('Discard changes?');
    expect(screen.getByLabelText('Quality name').value).toBe('Poly Crepe Changed');
    // typing it back as it was: nothing to lose, no question
    fireEvent.input(screen.getByLabelText('Quality name'), { target: { value: 'Poly Crepe' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(confirmOpen()).toBe(false);
    await waitFor(() => expect(screen.queryByLabelText('Quality name')).toBeNull());
  });

  it('fabric editor: discarding leaves, and saving never asks', async () => {
    await open('#/fabric/f_crepe/edit');
    fireEvent.input(await screen.findByLabelText('Quality name'), { target: { value: 'Poly Crepe X' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await answer(true);
    await waitFor(() => expect(screen.queryByLabelText('Quality name')).toBeNull());
    cleanup();
    await open('#/fabric/f_crepe/edit');
    fireEvent.input(await screen.findByLabelText('Quality name'), { target: { value: 'Poly Crepe Saved' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByLabelText('Quality name')).toBeNull());
    expect(confirmOpen()).toBe(false);
    await resetDemo();
  });

  it('the back gesture asks too, and staying keeps the form', async () => {
    await open('#/fabric/f_crepe');
    await screen.findByText('Poly Crepe 60 (RFD)', { selector: '.nav-title' }).catch(() => null);
    window.location.hash = '#/fabric/f_crepe/edit';
    fireEvent.input(await screen.findByLabelText('Quality name'), { target: { value: 'Gesture test' } });
    window.location.hash = '#/fabric/f_crepe'; // what a back gesture does to the address
    expect(await answer(false)).toBe('Discard changes?');
    expect(screen.getByLabelText('Quality name').value).toBe('Gesture test');
  });

  it('yarn and unit editors ask as well', async () => {
    await open('#/yarn/y_fdy75/edit');
    const fields = await screen.findAllByRole('textbox');
    fireEvent.input(fields[0], { target: { value: 'Changed yarn' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await answer(false)).toBe('Discard changes?');
    cleanup();
    await open('#/unit/u_2/edit');
    const unitFields = await screen.findAllByRole('textbox');
    fireEvent.input(unitFields[0], { target: { value: 'Changed unit' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await answer(false)).toBe('Discard changes?');
  });
});

describe('A5, B8: small fixes', () => {

  it('icon buttons show their name on hover', async () => {
    await open('#/fabrics');
    await screen.findByText('Poly Crepe 60 (RFD)');
    const icons = [...document.querySelectorAll('button.icon-btn')];
    expect(icons.length).toBeGreaterThan(2);
    for (const b of icons) expect(b.getAttribute('title')).toBe(b.getAttribute('aria-label'));
  });
});

describe('A6: Planner tiles say when they cover only part of the plan', () => {
  it('partOf', () => {
    expect(partOf(12, 40)).toBe('12 of 40 looms');
    expect(partOf(40, 40)).toBe('');
    expect(partOf(0, 0)).toBe('');
  });

  it('what is left out is in "things to fix", and partial figures say "10 of 20 looms"', async () => {
    await resetDemo();
    local.remove('fm.planner.v1');
    await open('#/planner');
    await screen.findByRole('heading', { name: 'Planner' });
    const add = async (group, name) => {
      fireEvent.click(screen.getByRole('button', { name: `Add a quality to ${group}` }));
      fireEvent.click(await screen.findByText(new RegExp(`^${name.replace(/[()]/g, '\\$&')}`), { selector: '.pick-opt' }));
      await waitFor(() => expect(document.querySelector('.pick-opt')).toBeNull());
    };
    await add('190 cm Dobby', 'Poly Crepe 60 (RFD)');
    fireEvent.input(screen.getByLabelText('Looms Poly Crepe 60 (RFD) 190 cm Dobby'), { target: { value: '10' } });
    await add('280 cm Plain', 'Poly Crepe 60 (RFD)'); // no 280 cm RPM in master
    fireEvent.input(screen.getByLabelText('Looms Poly Crepe 60 (RFD) 280 cm Plain'), { target: { value: '10' } });
    await screen.findByText(/Poly Crepe 60 \(RFD\) on 280 cm Plain has no RPM, so its 10 looms are left out/);
    // of the four headline figures, all but Looms planned cover only part of the plan; All figures shows the rest (B3)
    const amber = () => [...document.querySelectorAll('.plan small:not(.soft)')].map((x) => x.textContent);
    expect(amber()).toEqual(['10 of 20 looms', '10 of 20 looms', '1 of 1 yarn short, from 10 of 20 looms']);
    fireEvent.click(screen.getByRole('button', { name: 'All figures' }));
    expect(amber().length).toBeGreaterThan(6);
    expect(amber().every((t) => t.endsWith('10 of 20 looms'))).toBe(true);
    const looms = screen.getByText('Looms planned').parentElement;
    expect(looms.querySelector('small').textContent).toBe('44 free');
    // entering the RPM covers every loom: the amber lines go
    fireEvent.input(screen.getByLabelText('RPM Poly Crepe 60 (RFD) 280 cm Plain'), { target: { value: '650' } });
    await waitFor(() => expect(amber().some((t) => t.includes('of 20 looms'))).toBe(false));
  });
});
