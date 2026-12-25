// 1.43.1: one quality on several reeds in one loom group. A split stores its main reed as 'all' (takes the rest) and a
// figure for each other reed; "+ Another reed" on a Planner row and in Add quality; the photo import's "+ Another reed"
// and the same-quality note.
import { describe, it, expect, beforeEach, beforeAll, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/preact';
import { App } from './app.jsx';
import { sampleTables } from './sampleData.js';
import { buildIndex } from './calc.js';
import { afterNewDefault, cleanPlan, emptyPlan, linesToPlan, mainReed, planToLines, qualityIndex, qualityReeds, reedChoice, reedUse, rowReeds, withRowReeds } from './planner.js';
import { applyImport } from './sheetImport/match.js';
import { reedCell } from './export/planExport.js';
import { SheetImport } from './screens/sheetImport.jsx';
import { resetListState } from './listState.js';

// the photo reader is replaced by a fixed reading (the test sets it)
const reading = { parsed: null };
vi.mock('./sheetImport/engine.js', () => ({
  readSheetPhoto: async () => ({ parsed: reading.parsed, pixels: null }),
  stopEngine: () => {},
}));

beforeAll(() => {
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
});
beforeEach(() => {
  cleanup();
  localStorage.clear();
  resetListState();
});

// Unit 2 with a dobby and a plain 190 group and a plain 280 group (as in v143)
function tables(mod) {
  const t = sampleTables();
  t.LoomGroups = [
    { id: 'lg1', unit_id: 'u_2', make: 'Toyota', reed_width_cm: 190, shedding: 'Dobby', looms: 24 },
    { id: 'lg1b', unit_id: 'u_2', make: 'Toyota', reed_width_cm: 190, shedding: 'Plain', looms: 16 },
    { id: 'lg2', unit_id: 'u_2', make: 'Toyota', reed_width_cm: 280, shedding: 'Plain', looms: 32 },
  ];
  if (mod) mod(t);
  return t;
}
const planOf = (looms, reeds = {}) => ({ ...emptyPlan('u_2'), looms: looms.map(([fabricId, groupId, n]) => ({ fabricId, groupId, looms: String(n) })), reeds });
const stored = () => JSON.parse(localStorage.getItem('fm.planner.v1')).drafts.u_2.plan;
const draftOf = (plan) => localStorage.setItem('fm.planner.v1', JSON.stringify({ unitId: 'u_2', drafts: { u_2: { plan, planId: null, name: '', date: '', savedSig: '' } }, assignedOnly: false, showMoney: true, allFigures: false }));
async function open(hash, t) {
  if (t) localStorage.setItem('fm.demo.v1', JSON.stringify(t));
  window.location.hash = hash;
  await new Promise((r) => setTimeout(r, 20)); // jsdom fires hashchange a moment later
  render(<App />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  // jsdom delivers the hash change late; a pop-up opened before it arrives would take it as a back gesture
  await pause();
}
const pause = (ms = 300) => new Promise((r) => setTimeout(r, ms));

describe('storage: the main reed takes the rest', () => {
  it('rowReeds with an all main inside a split; over the row the main gets 0 and the extra shows', () => {
    const idx = buildIndex(tables());
    const qr = qualityReeds(qualityIndex(idx).byMember.f_moss, idx); // 96 default, 88
    const p = planOf([['f_moss', 'lg1', 14]], { 'f_moss:lg1': { 96: 'all', 88: '4' } });
    expect(rowReeds(p, 'f_moss', 'lg1', 14, qr)).toMatchObject({ mode: 'split', parts: [{ count: 96, looms: 10 }, { count: 88, looms: 4 }], missing: 0, over: 0 });
    // the row's looms change: only the main moves
    expect(rowReeds(p, 'f_moss', 'lg1', 20, qr).parts.map((x) => [x.count, x.looms])).toEqual([[96, 16], [88, 4]]);
    // others above the row: main 0, "too many" counts as typed
    expect(rowReeds(p, 'f_moss', 'lg1', 3, qr)).toMatchObject({ parts: [{ count: 96, looms: 0 }, { count: 88, looms: 4 }], missing: 0, over: 1 });
  });

  it('withRowReeds writes the new form; mainReed and reedChoice; one reed left is stored as before', () => {
    const idx = buildIndex(tables());
    const qr = qualityReeds(qualityIndex(idx).byMember.f_moss, idx);
    const p0 = planOf([['f_moss', 'lg1', 14]]);
    // marked main
    expect(withRowReeds(p0, 'f_moss', 'lg1', [{ count: 88, looms: 'all' }, { count: 96, looms: '3' }], qr).reeds).toEqual({ 'f_moss:lg1': { 88: 'all', 96: '3' } });
    // nothing marked: the default is main; an empty figure is 0
    expect(withRowReeds(p0, 'f_moss', 'lg1', [{ count: 88, looms: '' }, { count: 96, looms: '9' }], qr).reeds).toEqual({ 'f_moss:lg1': { 96: 'all', 88: '0' } });
    // no default among them: the lowest reed on the fabric, else the lowest count
    expect(mainReed([100, 88, 84], qr)).toBe(88);
    expect(mainReed([100, 84], qr)).toBe(84);
    expect(mainReed([], qr)).toBeNull();
    // one reed: nothing for the default, else all
    expect(withRowReeds(p0, 'f_moss', 'lg1', [{ count: 96, looms: 'all' }], qr).reeds).toEqual({});
    expect(withRowReeds(p0, 'f_moss', 'lg1', [{ count: 88, looms: 'all' }], qr).reeds).toEqual({ 'f_moss:lg1': { 88: 'all' } });
    // reedChoice: new form, old form (a figure for every reed), one reed, none stored
    expect(reedChoice(planOf([], { 'f_moss:lg1': { 88: 'all', 96: '3' } }), 'f_moss', 'lg1', qr)).toEqual({ main: 88, others: [{ count: 96, looms: '3' }], old: false });
    expect(reedChoice(planOf([], { 'f_moss:lg1': { 96: '7', 88: '4' } }), 'f_moss', 'lg1', qr)).toEqual({ main: 96, others: [{ count: 88, looms: '4' }], old: true });
    expect(reedChoice(planOf([], { 'f_moss:lg1': { 88: 'all' } }), 'f_moss', 'lg1', qr)).toEqual({ main: 88, others: [], old: false });
    expect(reedChoice(planOf([]), 'f_moss', 'lg1', qr)).toEqual({ main: 96, others: [], old: false });
  });

  it('every consumer reads all with figures: lines there and back, cleanPlan, reedUse, a new default, the export cell', () => {
    const idx = buildIndex(tables());
    const plan = planOf([['f_moss', 'lg1', 14], ['f_vn', 'lg1', 8]], { 'f_moss:lg1': { 96: 'all', 88: '4' } });
    const lines = planToLines(plan).filter((l) => l.kind === 'reed');
    expect(lines).toEqual([{ kind: 'reed', ref: 'f_moss:lg1:88', value: '4' }, { kind: 'reed', ref: 'f_moss:lg1:96', value: 'all' }]);
    const back = linesToPlan('u_2', planToLines(plan).map((l, i) => ({ ...l, sort: i + 1 })));
    expect(back.reeds).toEqual(plan.reeds);
    expect(cleanPlan(back, idx).reeds).toEqual(plan.reeds);
    const u = reedUse(plan, idx);
    expect(u.rows['f_moss:lg1']).toMatchObject({ mode: 'split', missing: 0, over: 0 });
    expect(u.widths[0].lines.filter((l) => l.used).map((l) => [l.count, l.used])).toEqual([[88, 12], [96, 10]]);
    expect(u.widths[0].noReed).toBeNull();
    expect(reedCell(u.rows['f_moss:lg1'])).toBe('96 × 10, 88 × 4');
    // 88 becomes the default in master: the split stays, no loom changes reed
    expect(afterNewDefault(plan, 'f_moss', 96, 88).reeds['f_moss:lg1']).toEqual({ 96: 'all', 88: '4' });
    // an old split with a figure for every reed reads exactly as saved
    const old = reedUse(planOf([['f_moss', 'lg1', 14]], { 'f_moss:lg1': { 96: '7', 88: '4' } }), idx);
    expect(old.rows['f_moss:lg1']).toMatchObject({ parts: [{ count: 96, looms: 7 }, { count: 88, looms: 4 }], missing: 3 });
  });
});

describe('the Planner', () => {
  it('Change or split opens the pop-up; tick, type, the row\'s looms, untick the main, one left', async () => {
    draftOf(planOf([['f_moss', 'lg1', 14]]));
    await open('#/planner', tables());
    fireEvent.click(await screen.findByRole('button', { name: /^Moss Crepe 60/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Change reed Moss Crepe 60' }));
    await screen.findByText('Tick another reed or type one below; it takes looms from 96.');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Reed 88' }));
    await waitFor(() => expect(stored().reeds).toEqual({ 'f_moss:lg1': { 96: 'all', 88: '0' } }));
    expect(screen.getByLabelText('Reed 96 takes the rest').textContent).toBe('takes the rest:14 looms');
    expect(screen.getByText('Reed 96 takes the rest. Type the looms of the other reeds.')).toBeTruthy();
    fireEvent.input(screen.getByLabelText('Looms on reed 88'), { target: { value: '10' } });
    await waitFor(() => expect(stored().reeds).toEqual({ 'f_moss:lg1': { 96: 'all', 88: '10' } }));
    expect(screen.getByLabelText('Reed 96 takes the rest').textContent).toContain('4 looms');
    // the row's Looms: only the main moves
    fireEvent.input(screen.getByLabelText('Looms Moss Crepe 60 190 cm Dobby'), { target: { value: '20' } });
    await waitFor(() => expect(screen.getByLabelText('Reed 96 takes the rest').textContent).toContain('10 looms'));
    expect(stored().reeds).toEqual({ 'f_moss:lg1': { 96: 'all', 88: '10' } });
    // more than the row: main 0, "too many"
    fireEvent.input(screen.getByLabelText('Looms on reed 88'), { target: { value: '25' } });
    await waitFor(() => expect(screen.getAllByText(/5 looms too many/).length).toBe(2)); // pop-up head and the row line say the same
    expect(screen.getByLabelText('Reed 96 takes the rest').textContent).toContain('0 looms');
    fireEvent.input(screen.getByLabelText('Looms on reed 88'), { target: { value: '10' } });
    // a third reed, typed; then untick the main: the next reed (88, on the fabric) becomes main
    fireEvent.input(screen.getByLabelText('Other reed count'), { target: { value: '84' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.input(await screen.findByLabelText('Looms on reed 84'), { target: { value: '2' } });
    await waitFor(() => expect(stored().reeds).toEqual({ 'f_moss:lg1': { 96: 'all', 88: '10', 84: '2' } }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Reed 96' }));
    await waitFor(() => expect(stored().reeds).toEqual({ 'f_moss:lg1': { 88: 'all', 84: '2' } }));
    expect(screen.getByLabelText('Reed 88 takes the rest').textContent).toContain('18 looms');
    // one left (84 unticked): 88 is not the default, so 'all'
    fireEvent.click(screen.getByRole('checkbox', { name: 'Reed 84' }));
    await waitFor(() => expect(stored().reeds).toEqual({ 'f_moss:lg1': { 88: 'all' } }));
    // tick the default back: the reed that held the looms (88) stays main; untick 88: the default alone stores nothing
    fireEvent.click(screen.getByRole('checkbox', { name: 'Reed 96' }));
    await waitFor(() => expect(stored().reeds).toEqual({ 'f_moss:lg1': { 88: 'all', 96: '0' } }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Reed 88' }));
    await waitFor(() => expect(stored().reeds).toEqual({}));
    // the last reed stays ticked
    fireEvent.click(screen.getByRole('checkbox', { name: 'Reed 96' }));
    await pause(50);
    expect(stored().reeds).toEqual({});
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  });

  it('an old split with a figure for every reed reads as saved and converts on the first change', async () => {
    await pause();
    draftOf(planOf([['f_moss', 'lg1', 14]], { 'f_moss:lg1': { 96: '7', 88: '4' } }));
    await open('#/planner', tables());
    // the row reads as before: 7 and 4, 3 without a reed
    fireEvent.click(await screen.findByRole('button', { name: /^Moss Crepe 60/ }));
    const chips = await screen.findAllByText((_, el) => el && el.classList && el.classList.contains('rchip'));
    expect(chips.map((c) => c.textContent)).toEqual(['96, 7 looms', '88, 4 looms']);
    expect(screen.getByText(/3 looms without a reed/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Change reed Moss Crepe 60' }));
    await screen.findByText('Saved with a figure for each reed. After your next change here, 96 takes the rest (10 looms).');
    expect(screen.getByLabelText('Reed 96 takes the rest').textContent).toBe('7 looms');
    expect(stored().reeds).toEqual({ 'f_moss:lg1': { 96: '7', 88: '4' } }); // opening changes nothing
    fireEvent.input(screen.getByLabelText('Looms on reed 88'), { target: { value: '5' } });
    await waitFor(() => expect(stored().reeds).toEqual({ 'f_moss:lg1': { 96: 'all', 88: '5' } }));
    expect(screen.getByLabelText('Reed 96 takes the rest').textContent).toContain('9 looms');
    expect(screen.queryByText(/Saved with a figure/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  });

  it('Add quality lists a quality already in the group, marked; picking it opens the pop-up and adds no row', async () => {
    await pause();
    draftOf(planOf([['f_moss', 'lg1', 14]]));
    await open('#/planner', tables());
    fireEvent.click(await screen.findByRole('button', { name: 'Add a quality to 190 cm Dobby' }));
    expect(await screen.findByText('Already in this group')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Moss Crepe 60, Cam: add on another reed' }));
    await screen.findByText('Tick another reed or type one below; it takes looms from 96.');
    expect(stored().looms).toEqual([{ fabricId: 'f_moss', groupId: 'lg1', looms: '14' }]);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Reed 88' }));
    await waitFor(() => expect(stored().reeds).toEqual({ 'f_moss:lg1': { 96: 'all', 88: '0' } }));
    expect(stored().looms.length).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  });
});

describe('the photo import', () => {
  it('applyImport: main all = the default if among the reeds, else the most looms (tie: lower count); looms with no reed keep figures', () => {
    const idx = buildIndex(tables());
    const list = qualityIndex(idx).list;
    const groups = idx.loomGroupsByUnit.u_2;
    const e = (fabricId, groupId, looms, reed) => ({ fabricId, groupId, looms, rpm: null, reed });
    const n = applyImport(emptyPlan('u_2'), [
      e('f_moss', 'lg1', 7, 96), e('f_moss', 'lg1', 3, 88), // default among: 96 main
      e('f_vn', 'lg1', 2, 96), e('f_vn', 'lg1', 5, 84), // default 88 not among: most looms (84)
      e('f_pv', 'lg1b', 3, 84), e('f_pv', 'lg1b', 3, 80), // a tie: lower count (80)
    ], list, groups, idx);
    expect(n.reeds).toEqual({ 'f_moss:lg1': { 96: 'all', 88: '3' }, 'f_vn:lg1': { 84: 'all', 96: '2' }, 'f_pv:lg1b': { 80: 'all', 84: '3' } });
    expect(reedUse(n, idx).rows['f_vn:lg1'].parts.map((p) => [p.count, p.looms])).toEqual([[84, 5], [96, 2]]);
    // a quality with no default and a part with no reed: a figure per reed, so "without a reed" still shows
    const idx2 = buildIndex(tables((x) => { x.Fabrics.find((f) => f.id === 'f_pv').reed = ''; }));
    const n2 = applyImport(emptyPlan('u_2'), [e('f_pv', 'lg1b', 4, 80), e('f_pv', 'lg1b', 2, 84), e('f_pv', 'lg1b', 1, null)], qualityIndex(idx2).list, groups, idx2);
    expect(n2.reeds).toEqual({ 'f_pv:lg1b': { 80: '4', 84: '2' } });
    expect(reedUse(n2, idx2).rows['f_pv:lg1b']).toMatchObject({ missing: 1 });
  });

  it('an import row\'s + Another reed builds the entries and the plan; the same quality on another reed in another row says so', async () => {
    const row = (name, planning, reed, current = 700) => ({
      kind: 'quality', name, nameConf: 95, planning, planningConf: 95, current, currentConf: 95, target: null, targetConf: null,
      reed: { count: reed, epd: '' }, reedRaw: String(reed), reedConf: 95, rect: { name: null, planning: null, current: null, target: null, reed: null },
    });
    reading.parsed = { sections: [{ width: 190, total: null, rows: [row('MOSS CREPE-60', 20, 96), row('MOSS CREPE-60', 6, 88), row('VISCOSE NYLON DOBBY-60', 8, 88)] }], problems: [], grandTotal: null };
    const t = tables();
    localStorage.setItem('fm.demo.v1', JSON.stringify(t));
    const idx = buildIndex(t);
    const onApply = vi.fn();
    render(<SheetImport open onClose={() => {}} idx={idx} unitId="u_2" list={qualityIndex(idx).list} plan={emptyPlan('u_2')} onApply={onApply} />);
    const file = new File(['x'], 'sheet.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Planning sheet photo'), { target: { files: [file] } });
    await screen.findByText('Check the import');
    // the two Moss Crepe rows on different reeds: each one says so
    expect(screen.getByText('Same quality on reed 88 in another row · split in the plan')).toBeTruthy();
    expect(screen.getByText('Same quality on reed 96 in another row · split in the plan')).toBeTruthy();
    // + Another reed on the first row: 18 of its 20 looms on 84 (16 on Plain, then 2 of the 4 on Dobby)
    fireEvent.click(screen.getAllByRole('button', { name: 'Another reed MOSS CREPE-60' })[0]);
    fireEvent.input(screen.getByLabelText('Another reed count MOSS CREPE-60'), { target: { value: '84' } });
    fireEvent.input(screen.getByLabelText('Looms on another reed MOSS CREPE-60'), { target: { value: '18' } });
    await screen.findByText(/18 on reed 84 · 2 on reed 96/);
    expect(screen.getByText(/Same quality on reeds 84, 96 in another row/)).toBeTruthy();
    // too many looms: never blocks, all go on the other reed
    fireEvent.input(screen.getByLabelText('Looms on another reed MOSS CREPE-60'), { target: { value: '30' } });
    await screen.findByText('This row has only 20 looms: all go on reed 84.');
    fireEvent.input(screen.getByLabelText('Looms on another reed MOSS CREPE-60'), { target: { value: '18' } });
    fireEvent.click(screen.getByRole('button', { name: 'Put in working plan' }));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    const next = onApply.mock.calls[0][0];
    expect(next.looms.filter((r) => r.fabricId === 'f_moss')).toEqual([{ fabricId: 'f_moss', groupId: 'lg1b', looms: '16' }, { fabricId: 'f_moss', groupId: 'lg1', looms: '10' }]);
    expect(next.reeds['f_moss:lg1b']).toEqual({ 84: 'all' });
    expect(next.reeds['f_moss:lg1']).toEqual({ 96: 'all', 84: '2', 88: '6' });
    expect(reedUse(next, idx).rows['f_moss:lg1'].parts.map((p) => [p.count, p.looms])).toEqual([[96, 2], [88, 6], [84, 2]]);
  });

  it('the ✕ takes the other reed off again', async () => {
    const row = { kind: 'quality', name: 'MOSS CREPE-60', nameConf: 95, planning: 10, planningConf: 95, current: 700, currentConf: 95, target: null, targetConf: null, reed: { count: 96, epd: '' }, reedRaw: '96', reedConf: 95, rect: { name: null, planning: null, current: null, target: null, reed: null } };
    reading.parsed = { sections: [{ width: 190, total: null, rows: [row] }], problems: [], grandTotal: null };
    const t = tables();
    localStorage.setItem('fm.demo.v1', JSON.stringify(t));
    const idx = buildIndex(t);
    const onApply = vi.fn();
    render(<SheetImport open onClose={() => {}} idx={idx} unitId="u_2" list={qualityIndex(idx).list} plan={emptyPlan('u_2')} onApply={onApply} />);
    fireEvent.change(screen.getByLabelText('Planning sheet photo'), { target: { files: [new File(['x'], 's.png', { type: 'image/png' })] } });
    await screen.findByText('Check the import');
    fireEvent.click(screen.getByRole('button', { name: 'Another reed MOSS CREPE-60' }));
    fireEvent.input(screen.getByLabelText('Another reed count MOSS CREPE-60'), { target: { value: '88' } });
    fireEvent.input(screen.getByLabelText('Looms on another reed MOSS CREPE-60'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove another reed MOSS CREPE-60' }));
    expect(screen.queryByLabelText('Another reed count MOSS CREPE-60')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Put in working plan' }));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(onApply.mock.calls[0][0].reeds).toEqual({});
  });
});

describe('1.43.1 review: a split holding the main reed as all, in the Planner Excel', () => {
  it('the Reed cell and the Reeds block count main = the rest', async () => {
    const { computePlan } = await import('./planner.js');
    const { planWorkbookRows } = await import('./export/planExport.js');
    const idx = buildIndex(tables());
    const p = planOf([['f_moss', 'lg1', 14]], { 'f_moss:lg1': { 96: 'all', 88: '4' } });
    const reeds = reedUse(p, idx);
    const rows = planWorkbookRows(computePlan(p, idx), { name: 'x', date: '2026-12-12' }, { money: false, reeds });
    expect(rows.Looms[0].Reed).toBe('96 × 10, 88 × 4');
    const used = Object.fromEntries(rows.Reeds.filter((r) => r['Loom width cm'] === 190).map((r) => [r['Reed count'], r.Used]));
    expect(used[96]).toBe(10);
    expect(used[88]).toBe(4);
  });
});
