// The 26 Dec 2026 bug sweep: Yarns, Yarn rates to check, Units and a fabric's Production tab.
import { describe, it, expect, afterEach, beforeEach, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/preact';
import { App } from './app.jsx';
import { commit, getIndex, getState, resetDemo } from './store.js';
import { resetListState } from './listState.js';
import { openFix } from './screens/fixSheets.jsx';
import { resetYarnList } from './screens/yarns.jsx';
import { stillDone } from './screens/rateReview.jsx';
import { answer, confirmOpen } from './testUtil.js';

beforeAll(() => {
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
});
beforeEach(async () => {
  openFix(null);
  localStorage.clear();
  resetListState();
  resetYarnList();
  await resetDemo();
});
// Closing a form and stepping back in the history both finish a moment later: let them land before the next test.
afterEach(async () => { cleanup(); await settle(80); });
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));
async function open(hash) {
  window.location.hash = hash;
  await settle(20);
  render(<App />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
}
const type = (label, value) => fireEvent.input(screen.getByLabelText(label), { target: { value } });
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));
const toastText = () => (getState().toast || {}).message;
const css = readFileSync('src/styles.css', 'utf8');

describe('Yarns list', () => {
  it('finds a TPM yarn by words in any order', async () => {
    await open('#/yarns');
    fireEvent.input(screen.getByPlaceholderText('Search yarns'), { target: { value: '75d 2000' } });
    await waitFor(() => expect(document.querySelectorAll('.yg')).toHaveLength(1));
    expect(screen.getByRole('button', { name: '75D Polyester FDY 2000 TPM S/Z' })).toBeTruthy();
  });

  it('keeps the search and the kind when you come back from a yarn', async () => {
    await open('#/yarns');
    fireEvent.input(screen.getByPlaceholderText('Search yarns'), { target: { value: '75d' } });
    press('Base');
    await waitFor(() => expect(document.querySelectorAll('.yg')).toHaveLength(1));
    fireEvent.click(document.querySelector('.yg .row'));
    await waitFor(() => expect(window.location.hash).toBe('#/yarn/y_fdy75'));
    await waitFor(() => screen.getByText('Rate history'));
    fireEvent.click(screen.getByLabelText('Back to Yarns'));
    await waitFor(() => expect(screen.getByPlaceholderText('Search yarns').value).toBe('75d'));
    expect(screen.getByRole('button', { name: 'Base' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('counts base and TPM yarns as they are listed', async () => {
    await open('#/yarns');
    expect(document.querySelector('.lh span').textContent).toBe('7 base yarns, 3 TPM yarns');
    press('Base');
    await waitFor(() => expect(document.querySelector('.lh span').textContent).toBe('7 base yarns'));
  });
});

describe('Edit yarn', () => {
  it('refuses a count or a rate that is not a number, and a rate of zero or less', async () => {
    await open('#/yarn/new');
    type('Name', 'Trial');
    type('Count', 'abc');
    press('Save');
    await waitFor(() => expect(toastText()).toBe('Count must be a number'));
    type('Count', '80');
    for (const bad of ['-5', '0', 'x']) {
      type('Rate', bad);
      press('Save');
      await waitFor(() => expect(toastText()).toBe('Rate must be a number above zero'));
    }
    expect(getState().tables.Yarns.some((y) => y.name === 'Trial')).toBe(false);
  });

  it('a deleted rate is saved already, so Cancel does not ask about it; the question names dates in words', async () => {
    await commit([{ op: 'upsert', table: 'YarnRates', rows: [{ id: 'r1b', yarn_id: 'y_fdy75', rate: 121, effective_date: '2026-11-05' }] }]);
    await open('#/yarn/y_fdy75/edit');
    press('Delete rate from 2026-11-05');
    expect(await answer(true)).toBe('Delete ₹121 from 5 Nov 2026?');
    await waitFor(() => expect(screen.getByLabelText('Rate').value).toBe('118'));
    press('Cancel');
    await settle();
    expect(confirmOpen()).toBe(false);
    await waitFor(() => expect(window.location.hash).toBe('#/yarn/y_fdy75'));
  });

  it('other changes on the form are still asked about after a rate is deleted', async () => {
    await commit([{ op: 'upsert', table: 'YarnRates', rows: [{ id: 'r1b', yarn_id: 'y_fdy75', rate: 121, effective_date: '2026-11-05' }] }]);
    await open('#/yarn/y_fdy75/edit');
    type('Lustre', 'BR');
    press('Delete rate from 2026-11-05');
    await answer(true);
    await waitFor(() => expect(screen.getByLabelText('Rate').value).toBe('118'));
    press('Cancel');
    expect(await answer(false)).toBe('Discard changes?');
  });

  it('after a delete, going back does not land on "Yarn not found"', async () => {
    await commit([{ op: 'upsert', table: 'Yarns', rows: [{ id: 'y_x', name: 'Trial yarn', kind: 'base' }] }]);
    await open('#/yarns');
    fireEvent.click(screen.getByText('Trial yarn').closest('button'));
    await waitFor(() => expect(window.location.hash).toBe('#/yarn/y_x'));
    await waitFor(() => screen.getByLabelText('Edit'));
    fireEvent.click(screen.getByLabelText('Edit'));
    await waitFor(() => screen.getByText('Delete yarn'));
    fireEvent.click(screen.getByText('Delete yarn'));
    await answer(true);
    await waitFor(() => expect(window.location.hash).toBe('#/yarns'));
    await waitFor(() => screen.getByPlaceholderText('Search yarns'));
    window.history.back();
    await settle(80);
    expect(screen.queryByText('Yarn not found')).toBeNull();
    expect(window.location.hash).toBe('#/yarns');
  });
});

describe('Yarn rates to check', () => {
  it('a check or a rate the Sheet took back is no longer listed as done', async () => {
    await commit([{ op: 'upsert', table: 'YarnRates', rows: [{ id: 'r1', reviewed_on: '2026-12-26' }, { id: 'rn', yarn_id: 'y_fdy60', rate: 130, effective_date: '2026-12-26' }] }]);
    const same = { done: { kind: 'same', yarnId: 'y_fdy75', rowId: 'r1', prev: '', date: '2026-12-26' } };
    const made = { done: { kind: 'new', yarnId: 'y_fdy60', rowId: 'rn', created: true, prev: null } };
    const over = { done: { kind: 'new', yarnId: 'y_fdy60', rowId: 'rn', created: false, prev: { rate: 125, reviewed_on: '' } } };
    expect([same, made, over].map((e) => stillDone(e, getIndex()))).toEqual([true, true, true]);
    await commit([{ op: 'upsert', table: 'YarnRates', rows: [{ id: 'r1', reviewed_on: '' }, { id: 'rn', rate: 125 }] }]);
    expect(stillDone(same, getIndex())).toBe(false);
    expect(stillDone(over, getIndex())).toBe(false);
    await commit([{ op: 'delete', table: 'YarnRates', ids: ['rn'] }]);
    expect(stillDone(made, getIndex())).toBe(false);
  });

  it('Same rate moves the yarn to Done, and Undo brings it back', async () => {
    await open('#/yarns/review');
    const n = screen.getAllByRole('button', { name: 'Same rate' }).length;
    fireEvent.click(screen.getAllByRole('button', { name: 'Same rate' })[0]);
    await waitFor(() => screen.getByText('Done in this visit'));
    expect(screen.getAllByRole('button', { name: 'Same rate' })).toHaveLength(n - 1);
    press('Undo');
    await waitFor(() => expect(screen.queryByText('Done in this visit')).toBeNull());
    expect(screen.getAllByRole('button', { name: 'Same rate' })).toHaveLength(n);
  });
});

describe('Units', () => {
  it('a TFO type with its name cleared is not dropped with its speeds without a word', async () => {
    await open('#/unit/u_2/edit');
    fireEvent.input(screen.getAllByLabelText('TFO type name')[0], { target: { value: '' } });
    press('Save');
    await waitFor(() => expect(toastText()).toBe('Name every TFO type, or remove it with ✕'));
    expect(getState().tables.TfoTypes).toHaveLength(2);
    expect(getState().tables.TfoSpeeds).toHaveLength(6);
  });

  it('an empty TFO type that was only just added is left out, as before', async () => {
    await open('#/unit/u_2/edit');
    fireEvent.click(screen.getByText('Add TFO type'));
    press('Save');
    await waitFor(() => expect(toastText()).toBe('Unit saved'));
    expect(getState().tables.TfoTypes).toHaveLength(2);
  });

  it('a figure that is not a number is refused, not saved as blank', async () => {
    await open('#/unit/u_2/edit');
    type('Loom efficiency', 'xx');
    press('Save');
    await waitFor(() => expect(toastText()).toBe('Loom efficiency must be a number'));
    type('Loom efficiency', '93');
    fireEvent.input(screen.getAllByLabelText('Number of looms')[0], { target: { value: 'many' } });
    press('Save');
    await waitFor(() => expect(toastText()).toBe('The number of looms must be a number'));
    expect(getIndex().unitsById.u_2.loom_eff_pct).toBe(85);
  });

  it('a TFO speed cannot be moved onto a TFO type that has one for the yarn already', async () => {
    await open('#/unit/u_2');
    const row = [...document.querySelectorAll('button.row')].find((b) => /75D Polyester FDY 2000 TPM/.test(b.textContent) && /M\/C 1–12/.test(b.textContent));
    fireEvent.click(row);
    const sheet = within(await screen.findByRole('dialog', { name: 'Edit speed' }));
    fireEvent.change(sheet.getByLabelText('TFO type'), { target: { value: 'tt2' } });
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(toastText()).toMatch(/already has a speed on M\/C 13–16/));
    expect(getState().tables.TfoSpeeds.find((s) => s.id === 'sp1').tfo_type_id).toBe('tt1');
  });

  it('adding a speed the yarn already has does not replace it without a word, and bad figures are refused', async () => {
    await open('#/unit/u_2');
    press('Add speed');
    const sheet = within(await screen.findByRole('dialog', { name: 'Add speed' }));
    const save = () => fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
    const before = JSON.stringify(getState().tables.TfoSpeeds);
    fireEvent.change(sheet.getByLabelText('TPM yarn'), { target: { value: 'y_tpm75' } });
    fireEvent.change(sheet.getByLabelText('TFO type'), { target: { value: 'tt1' } });
    fireEvent.input(sheet.getByLabelText('RPM'), { target: { value: '-5' } });
    save();
    await waitFor(() => expect(toastText()).toBe('RPM must be a number above zero'));
    fireEvent.input(sheet.getByLabelText('RPM'), { target: { value: '12000' } });
    fireEvent.input(sheet.getByLabelText('Efficiency'), { target: { value: 'xx' } });
    save();
    await waitFor(() => expect(toastText()).toBe('Efficiency must be a number'));
    fireEvent.input(sheet.getByLabelText('Efficiency'), { target: { value: '' } });
    save();
    await waitFor(() => expect(toastText()).toMatch(/already has a speed on M\/C 1–12/));
    expect(JSON.stringify(getState().tables.TfoSpeeds)).toBe(before);
  });

  it('removing a TFO speed asks first', async () => {
    await open('#/unit/u_2');
    const row = [...document.querySelectorAll('button.row')].find((b) => /75D Polyester FDY 2000 TPM/.test(b.textContent) && /M\/C 1–12/.test(b.textContent));
    fireEvent.click(row);
    const sheet = within(await screen.findByRole('dialog', { name: 'Edit speed' }));
    fireEvent.click(sheet.getByRole('button', { name: 'Remove' }));
    expect(await answer(false)).toBe('Remove this speed?');
    await settle();
    expect(getState().tables.TfoSpeeds.some((x) => x.id === 'sp1')).toBe(true);
    fireEvent.click(sheet.getByRole('button', { name: 'Remove' }));
    await answer(true);
    await waitFor(() => expect(getState().tables.TfoSpeeds.some((x) => x.id === 'sp1')).toBe(false));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit speed' })).toBeNull());
  });

  it('says when no TFO efficiency is set, and shows no example figure as if it were set', async () => {
    await commit([{ op: 'upsert', table: 'Units', rows: [{ id: 'u_2', tfo_default_eff: '' }] }]);
    await open('#/unit/u_2');
    expect(screen.getAllByText('efficiency not set')).toHaveLength(2);
    expect(document.body.textContent).not.toContain('—%');
    cleanup();
    await open('#/unit/u_2/edit');
    expect(screen.getByLabelText('Default TFO efficiency').placeholder).toBe('e.g. 90');
    expect(screen.getByLabelText('Loom efficiency').placeholder).toBe('e.g. 93');
  });

  it('after a delete, going back does not land on "Unit not found"', async () => {
    await open('#/units');
    fireEvent.click(screen.getByText('Waterjet', { selector: 'b' }).closest('button'));
    await waitFor(() => expect(window.location.hash).toBe('#/unit/u_wj'));
    await waitFor(() => screen.getByLabelText('Edit'));
    fireEvent.click(screen.getByLabelText('Edit'));
    await waitFor(() => screen.getByText('Delete unit'));
    fireEvent.click(screen.getByText('Delete unit'));
    await answer(true);
    await waitFor(() => expect(window.location.hash).toBe('#/units'));
    window.history.back();
    await settle(80);
    expect(screen.queryByText('Unit not found')).toBeNull();
  });
});

// jsdom has no layout: these keep the rules in place, the screenshots of the sweep show the result.
describe('layout rules', () => {
  it('kg beside a long yarn name, a long lustre, the reed remove button and the rate buttons stay in view', () => {
    expect(css).toMatch(/\.yl li b \{[^}]*flex: none/);
    expect(css).toMatch(/\.answer \.yf dd \{[^}]*white-space: normal/);
    expect(css).toMatch(/\.rv-table \.rv-btn \{ white-space: nowrap/);
    expect(css).toMatch(/\.reed-width \.yline \.box \{ flex: 0 1 122px/);
    expect(css).toMatch(/\.rv-table td\.txt:not\(\.rv-cell\) \{ min-width: 96px/);
  });
});
