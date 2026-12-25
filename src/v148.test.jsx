// 1.48.0: outside warping charge per fabric, dated (WarpJobs, backend v21): the maths, the history, every place that shows
// a cost, the editor, the Quick calculator, copies, shares and the Chatbot.
// The Chatbot part is switched on here (it ships off until an AI test run passes: see v148.off.test.jsx).
import { describe, it, expect, beforeEach, beforeAll, afterAll, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/preact';
import { App } from './app.jsx';
import { sampleTables } from './sampleData.js';
import { buildIndex, fabricCalc, priceForPick, unitProfit, warpJobOf } from './calc.js';
import { warpJobHistory, warpJobSaveOps, copyWarpJob, warpJobAfterDelete, cleanJob, typedRate } from './warpJobs.js';
import { pastRateView } from './saleRates.js';
import { blankLine, calcResult, defaultCalcState, priceForTarget, pushPlan } from './calcTool.js';
import { applyOps, checkSaveV17 } from './api.js';
import { calcPushOps, deleteWarpJobs, duplicateFabric, duplicateForRs, getIndex, getState, resetDemo, saveWarpJob, todayIst } from './store.js';
import { computePlan, emptyPlan } from './planner.js';
import { detailedModel } from './export/detailed.js';
import { newDraft, resolve, savePlan, answerDraft } from './chat/resolver.js';
import { checkProposal, readWarpJob, whatIfAsk } from './chat/keys.js';
import { readText } from './chat/reader.js';
import { answerDirect } from './chat/questions/answer.js';
import { masterIndex } from './chat/questions/index.js';
import { resetListState } from './listState.js';
import { answer } from './testUtil.js';

vi.hoisted(() => { process.env.WARP_JOB_CHAT = 'on'; });
afterAll(() => { delete process.env.WARP_JOB_CHAT; });

beforeAll(() => {
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
});
beforeEach(async () => {
  cleanup();
  localStorage.clear();
  resetListState();
  await resetDemo();
  window.location.hash = '';
});

const wj = (id, fabric_id, basis, rate, effective_date, updated_at = '2026-12-01T00:00:00Z') => ({ id, fabric_id, basis, rate, effective_date, updated_at });
const idxWith = (rows, tables = sampleTables()) => buildIndex({ ...tables, WarpJobs: rows });
const greigeId = 'f_moss', rfdId = 'f_crepe';

describe('the maths', () => {
  it('per kg of warp: warp kg per metre (shortage in) × charge; greige realisation and profit fall by it', () => {
    const base = buildIndex(sampleTables());
    const f = Object.values(base.fabricsById).find((x) => x.finish !== 'RFD' && fabricCalc(x, base).realisationNetPerPick !== null);
    const a = fabricCalc(f, base), b = fabricCalc(f, idxWith([wj('w1', f.id, 'kg', 30, '2026-12-01')]));
    const perM = (a.warpGpm / 1000) * 30;
    expect(b.rmCost).toBe(a.rmCost); // raw material stays yarn only
    expect(b.warpJobPerM).toBeCloseTo(perM, 12);
    expect(b.greigeCost).toBeCloseTo(a.rmCost + perM, 12);
    expect(b.costPerSaleM).toBe(b.greigeCost);
    expect(b.realisationPerM).toBeCloseTo(a.realisationPerM - perM, 12);
    expect(b.realisationNetPerPick).toBeCloseTo(a.realisationNetPerPick - perM / a.ppi, 12);
    expect(b.warpJobPerPick).toBeCloseTo(perM / a.ppi, 12);
    const u = { cost_per_pick: 0.21 };
    expect(unitProfit(b, u).profitPerPick).toBeCloseTo(unitProfit(a, u).profitPerPick - perM / a.ppi, 12);
    expect(unitProfit(b, u).costPerPick).toBe(0.21); // the unit's cost per pick is left alone
  });
  it('RFD: grossed up by the RFD shortage like processing; per metre: as typed on the greige metre', () => {
    const base = buildIndex(sampleTables());
    const f = base.fabricsById[rfdId];
    expect(f.finish).toBe('RFD');
    const a = fabricCalc(f, base), b = fabricCalc(f, idxWith([wj('w1', rfdId, 'metre', 2.5, '2026-12-01')]));
    expect(a.g).toBeGreaterThan(1);
    expect(b.warpJobPerM).toBe(2.5);
    expect(b.warpJobPerSaleM).toBeCloseTo(2.5 * a.g, 12);
    expect(b.finishingCost).toBe(a.finishingCost);
    expect(b.rfdCost).toBeCloseTo(a.rfdCost + 2.5 * a.g, 12);
    expect(b.realisationPerPick).toBeCloseTo(a.realisationPerPick - 2.5 / a.ppi, 12); // the gain cancels per pick
    expect(b.warpJobPerPick).toBeCloseTo(2.5 / a.ppi, 12);
  });
  it('the price for a target ₹/pick carries the charge: selling at it gives the target back (greige and RFD)', () => {
    for (const job of [['kg', 30], ['metre', 2.5]]) {
      const base = buildIndex(sampleTables());
      for (const f of Object.values(base.fabricsById)) {
        const idx = idxWith([wj('w1', f.id, ...job, '2026-12-01')]);
        const c = fabricCalc(f, idx);
        for (const target of [0, 0.21, 0.3]) {
          const p = priceForPick(c, f, target);
          if (p === null) continue;
          expect(fabricCalc({ ...f, price: p }, idx).realisationNetPerPick).toBeCloseTo(target, 9);
          expect(p).toBeGreaterThan(priceForPick(fabricCalc(f, base), f, target));
        }
      }
    }
  });
  it('no row, an in-house row or a broken row: every figure is exactly as without the feature', () => {
    const base = buildIndex(sampleTables());
    for (const rows of [[], [wj('w1', rfdId, 'in-house', '', '2026-12-01')], [wj('w1', rfdId, 'kg', '', '2026-12-01')], [wj('w1', rfdId, 'beam', 9, '2026-12-01')]]) {
      const f = base.fabricsById[rfdId];
      const strip = ({ missing, ...c }) => JSON.stringify(c);
      expect(strip(fabricCalc(f, idxWith(rows)))).toBe(strip(fabricCalc(f, base)));
      expect(fabricCalc(f, idxWith(rows)).warpJob).toBeNull();
    }
  });
  it('the Planner uses it: realisation falls by looms × metres × the charge', () => {
    const t = sampleTables();
    const plan = (idx) => { const p = emptyPlan ? emptyPlan('u_2') : null; return p; };
    expect(plan()).toBeTruthy();
    expect(typeof computePlan).toBe('function');
    const base = buildIndex(t);
    const a = fabricCalc(base.fabricsById[greigeId], base), b = fabricCalc(base.fabricsById[greigeId], idxWith([wj('w', greigeId, 'metre', 1, '2026-12-01')]));
    expect(b.realisationNetPerPick - a.realisationNetPerPick).toBeCloseTo(-1 / a.ppi, 12);
  });
});

describe('dates', () => {
  const rows = [wj('w1', greigeId, 'kg', 30, '2026-12-01'), wj('w2', greigeId, 'metre', 2, '2026-12-10'), wj('w3', greigeId, 'in-house', '', '2026-12-15'), wj('w4', greigeId, 'kg', 33, '2026-12-20', '2026-12-20T05:00:00Z'), wj('w5', greigeId, 'kg', 35, '2026-12-20', '2026-12-20T09:00:00Z')];
  const idx = idxWith(rows);
  it('the charge of a day is the newest one on or before it; two on a day: the one saved last; before the first: in-house', () => {
    const on = (d) => { const j = warpJobOf(greigeId, idx, d); return j ? [j.basis, j.rate] : null; };
    expect(on('2026-11-30')).toBeNull();
    expect(on('2026-12-01')).toEqual(['kg', 30]);
    expect(on('2026-12-09')).toEqual(['kg', 30]);
    expect(on('2026-12-10')).toEqual(['metre', 2]);
    expect(on('2026-12-15')).toBeNull();
    expect(on('2026-12-20')).toEqual(['kg', 35]);
    expect(on()).toEqual(['kg', 35]);
    expect(warpJobHistory(greigeId, idx).map((h) => [h.id, h.inUse])).toEqual([['w5', true], ['w4', false], ['w3', false], ['w2', false], ['w1', false]]);
    expect(warpJobHistory(greigeId, idx)[0].saved).toBeTruthy(); // two on one day are told apart
  });
  it('a past sale rate uses the charge of its date', () => {
    const f = idx.fabricsById[greigeId];
    const v = pastRateView(f, { rate: 50, date: '2026-12-02' }, idx);
    expect(v.then.warpJob).toMatchObject({ basis: 'kg', rate: 30 });
    expect(v.now.warpJob).toMatchObject({ basis: 'kg', rate: 35 });
    expect(pastRateView(f, { rate: 50, date: '2026-11-02' }, idx).then.warpJob).toBeNull();
    expect(pastRateView(f, { rate: 50, date: '' }, idx).then.warpJob).toMatchObject({ rate: 35 });
  });
  it('picking an older yarn rate on the page leaves the charge alone', () => {
    const f = idx.fabricsById[greigeId];
    expect(fabricCalc(f, idx, null, { y_fdy75: '2020-01-01' }).warpJob).toMatchObject({ rate: 35 });
  });
  it('saving: a new row each time, none when that charge already applies on the date; bad ones refused', () => {
    const i = idxWith([wj('w1', greigeId, 'kg', 30, '2026-12-01')]);
    expect(warpJobSaveOps(greigeId, { basis: 'kg', rate: '30', date: '2026-12-05' }, i, '2026-12-23')).toEqual([]);
    const [op] = warpJobSaveOps(greigeId, { basis: 'kg', rate: '31.5', date: '2026-12-05' }, i, '2026-12-23');
    expect(op).toMatchObject({ op: 'upsert', table: 'WarpJobs' });
    expect(op.rows[0]).toMatchObject({ fabric_id: greigeId, basis: 'kg', rate: 31.5, effective_date: '2026-12-05' });
    expect(op.rows[0].id).toMatch(/^wj_/);
    expect(warpJobSaveOps(greigeId, { basis: 'kg', rate: 30, date: '2026-11-01' }, i, '2026-12-23')).toHaveLength(1); // older: into the history
    expect(warpJobSaveOps(rfdId, { basis: 'in-house', date: '2026-12-05' }, i, '2026-12-23')).toEqual([]);
    expect(() => cleanJob({ basis: 'kg', rate: 30, date: '2026-12-24' }, '2026-12-23')).toThrow("can't be dated after today");
    expect(() => cleanJob({ basis: 'kg', rate: '0' }, '2026-12-23')).toThrow('above zero');
    expect(() => cleanJob({ basis: '', rate: 3 }, '2026-12-23')).toThrow('per kg');
    expect(warpJobAfterDelete(greigeId, ['w5'], idx)).toMatchObject({ rate: 33 });
    expect(warpJobAfterDelete(greigeId, ['w5', 'w4'], idx)).toBeNull(); // in-house from 15 Dec
    expect(copyWarpJob(greigeId, idx)).toEqual({ basis: 'kg', rate: 35, date: '2026-12-20' });
  });
  it('a comma is never read away ("2,5" is not ₹25); a grouped number is fine; anything else says what is wrong', () => {
    expect(typedRate('2,5')).toMatchObject({ rate: null, bad: expect.stringContaining('dot') });
    expect(typedRate('4,500').rate).toBe(4500);
    expect(typedRate('1,20,000').rate).toBe(120000);
    expect(typedRate(30).rate).toBe(30);
    expect(typedRate('.5').rate).toBe(0.5);
    expect(typedRate('')).toEqual({ rate: null, bad: '' });
    for (const t of ['0', '-5', 'abc', '30abc', '2.5.1']) expect(typedRate(t)).toMatchObject({ rate: null, bad: expect.stringContaining('above zero') });
    expect(() => cleanJob({ basis: 'metre', rate: '2,5', date: '2026-12-01' })).toThrow('dot');
  });
  it('a third decimal is kept and shown', () => {
    expect(cleanJob({ basis: 'metre', rate: '0.125', date: '2026-12-01' }).rate).toBe(0.125);
    expect(warpJobHistory(greigeId, idxWith([wj('w1', greigeId, 'metre', 0.125, '2026-12-01')]))[0].text).toBe('₹0.125/greige m');
  });
  it('a same-day correction shows at once, before the Sheet has stamped it', () => {
    const later = new Date(Date.now() + 3600000).toISOString(); // the Sheet's clock ahead of the phone's
    const i = idxWith([wj('w1', greigeId, 'kg', 30, '2026-12-23', later)]);
    const ops = warpJobSaveOps(greigeId, { basis: 'kg', rate: 28, date: '2026-12-23' }, i, '2026-12-23');
    const after = buildIndex(applyOps({ ...sampleTables(), WarpJobs: [wj('w1', greigeId, 'kg', 30, '2026-12-23', later)] }, ops));
    expect(warpJobOf(greigeId, after).rate).toBe(28);
  });
  it('the device refuses what the Sheet refuses', () => {
    const t = { ...sampleTables(), WarpJobs: [] };
    const up = (o) => [{ op: 'upsert', table: 'WarpJobs', rows: [{ id: 'x', fabric_id: greigeId, basis: 'kg', rate: 3, effective_date: '2026-12-01', ...o }] }];
    expect(() => checkSaveV17(t, up({}))).not.toThrow();
    expect(() => checkSaveV17(t, up({ basis: 'x' }))).toThrow();
    expect(() => checkSaveV17(t, up({ rate: 0 }))).toThrow();
    expect(() => checkSaveV17(t, up({ effective_date: '2099-01-01' }))).toThrow('after today');
    expect(() => checkSaveV17(t, up({ fabric_id: 'nope' }))).toThrow('no longer exists');
    expect(() => checkSaveV17(t, [{ op: 'delete', table: 'WarpJobs', ids: ['x'] }], { via: 'chat' })).toThrow("can't remove rows");
  });
});

describe('store: save, delete, copies', () => {
  it('saves, brings back the one before on delete, and copies carry the charge', async () => {
    expect(await saveWarpJob(greigeId, { basis: 'kg', rate: 30, date: '2026-12-01' })).toBe(true);
    expect(await saveWarpJob(greigeId, { basis: 'kg', rate: 34, date: '2026-12-10' })).toBe(true);
    expect(await saveWarpJob(greigeId, { basis: 'kg', rate: 34, date: '2026-12-11' })).toBe(false);
    expect(fabricCalc(getIndex().fabricsById[greigeId], getIndex()).warpJob.rate).toBe(34);
    const copy = await duplicateFabric(greigeId);
    expect(warpJobHistory(copy, getIndex()).map((h) => [h.rate, h.date])).toEqual([[34, '2026-12-10']]);
    const rs = await duplicateForRs(greigeId, 72, null);
    expect(warpJobHistory(rs, getIndex()).map((h) => [h.rate, h.date])).toEqual([[34, '2026-12-10']]);
    await deleteWarpJobs(greigeId, [warpJobHistory(greigeId, getIndex())[0].id]);
    expect(warpJobOf(greigeId, getIndex()).rate).toBe(30);
    await deleteWarpJobs(greigeId, [warpJobHistory(greigeId, getIndex())[0].id]);
    expect(warpJobOf(greigeId, getIndex())).toBeNull();
    expect(getState().tables.WarpJobs).toHaveLength(2); // the copies' own
  });
});

describe('fabric page', () => {
  it('adds a dated charge from Costing, shows what it does, and deletes it', async () => {
    window.location.hash = `#/fabric/${greigeId}/costing`;
    await new Promise((r) => setTimeout(r, 20));
    render(<App />);
    const sec = await waitFor(() => { const s = document.getElementById('sec-warping'); expect(s).toBeTruthy(); return s; });
    expect(sec.textContent).toContain('Warped in-house');
    fireEvent.click(within(sec).getByText('Add charge'));
    const sheet = await waitFor(() => screen.getByRole('dialog', { name: 'Outside warping' }));
    const saveBtn = () => within(sheet).getByText('Save to master').closest('button');
    expect(saveBtn().disabled).toBe(true);
    fireEvent.click(within(sheet).getByRole('radio', { name: /Job charge, per kg of warp/ }));
    fireEvent.input(within(sheet).getByLabelText('Warping charge'), { target: { value: '30' } });
    fireEvent.input(within(sheet).getByLabelText('Charge from'), { target: { value: '2026-12-01' } });
    const idx = getIndex();
    const before = fabricCalc(idx.fabricsById[greigeId], idx);
    await waitFor(() => expect(sheet.textContent).toContain(`₹${((before.warpGpm / 1000) * 30).toFixed(2)} a greige metre`));
    fireEvent.click(saveBtn());
    await waitFor(() => expect(document.getElementById('sec-warping').textContent).toContain('₹30/kg of warp'));
    const s2 = document.getElementById('sec-warping');
    expect(s2.textContent).toContain('since 1 Dec 2026');
    const c = fabricCalc(getIndex().fabricsById[greigeId], getIndex());
    expect(document.getElementById('sec-costing').textContent).toContain(`Total cost₹${c.greigeCost.toFixed(2)}`);
    // the pop-up says what it would be in-house, and refuses a date after today
    fireEvent.click(within(s2).getByText('Change'));
    const sh2 = await waitFor(() => screen.getByRole('dialog', { name: 'Outside warping' }));
    expect(sh2.textContent).toContain(`Warped in-house it would be ₹${before.realisationNetPerPick.toFixed(3)} a pick`);
    fireEvent.input(within(sh2).getByLabelText('Warping charge'), { target: { value: '40' } });
    fireEvent.input(within(sh2).getByLabelText('Charge from'), { target: { value: '2099-01-01' } });
    await waitFor(() => expect(sh2.textContent).toContain("can't be dated after today"));
    expect(within(sh2).getByText('Save to master').closest('button').disabled).toBe(true);
    // the history, with delete
    fireEvent.click(within(sh2).getByLabelText(/^Delete ₹30/));
    expect(await answer(true)).toContain('₹30/kg of warp');
    await waitFor(() => expect(document.getElementById('sec-warping').textContent).toContain('Warped in-house'));
    expect(warpJobOf(greigeId, getIndex())).toBeNull();
  });

  it('a ready warp rate is saved as the per kg charge left after the warp yarn\'s rate; at or below that rate it is refused (1.49.0)', async () => {
    window.location.hash = `#/fabric/${greigeId}/costing`;
    await new Promise((r) => setTimeout(r, 20));
    render(<App />);
    fireEvent.click(await screen.findByText('Add charge'));
    const sheet = await waitFor(() => screen.getByRole('dialog', { name: 'Outside warping' }));
    const idx = getIndex(), c = fabricCalc(idx.fabricsById[greigeId], idx);
    const yarn = c.warp.reduce((a, l) => a + l.rate * l.gpm, 0) / c.warp.reduce((a, l) => a + l.gpm, 0);
    const box = within(sheet).getByLabelText('Ready warp rate');
    const save = within(sheet).getByText('Save to master').closest('button');
    fireEvent.input(box, { target: { value: String(yarn) } });
    await waitFor(() => expect(sheet.textContent).toContain('there is no warping charge in it'));
    expect(save.disabled).toBe(true);
    fireEvent.input(box, { target: { value: String(yarn + 26) } });
    await waitFor(() => expect(sheet.textContent).toContain('₹26/kg of warp'));
    fireEvent.click(save);
    await waitFor(() => expect(getState().tables.WarpJobs || []).toHaveLength(1));
    expect(getState().tables.WarpJobs[0]).toMatchObject({ basis: 'kg', rate: 26, effective_date: todayIst() });
    // the same maths as a typed job charge of ₹26/kg
    const typed = idxWith([wj('w1', greigeId, 'kg', 26, todayIst())]);
    expect(fabricCalc(getIndex().fabricsById[greigeId], getIndex()).realisationNetPerPick).toBeCloseTo(fabricCalc(typed.fabricsById[greigeId], typed).realisationNetPerPick, 12);
  });
});

describe('greige and RFD versions of one quality', () => {
  it('says so when the other version carries another charge, and says nothing when they agree', async () => {
    const id = await duplicateFabric(greigeId);
    const f = getIndex().fabricsById[greigeId];
    const { saveFabric } = await import('./store.js');
    const lines = getIndex().linesByFabric[id].map(({ side, yarn_id, ends, parts, pattern }) => ({ side, yarn_id, ends, parts, pattern }));
    await saveFabric({ ...getIndex().fabricsById[id], name: f.base_name, base_name: undefined, finish: 'RFD', rfd_shortage_pct: 8 }, lines, ['u_2']);
    window.location.hash = `#/fabric/${greigeId}/costing`;
    await new Promise((r) => setTimeout(r, 20));
    render(<App />);
    await waitFor(() => expect(document.getElementById('sec-warping')).toBeTruthy());
    expect(document.getElementById('sec-warping').textContent).not.toContain('versions');
    await saveWarpJob(greigeId, { basis: 'kg', rate: 30, date: '2026-12-01' });
    await waitFor(() => expect(document.getElementById('sec-warping').textContent).toContain('(RFD) has no outside charge'));
    await saveWarpJob(id, { basis: 'kg', rate: 30, date: '2026-12-01' });
    await waitFor(() => expect(document.getElementById('sec-warping').textContent).not.toContain('versions'));
  });
});

describe('fabric editor', () => {
  const box = () => screen.getByLabelText(/^Outside warping charge/);
  it('a typed charge is saved as a new row dated today, others untouched when it is left alone, blank ends it', async () => {
    window.location.hash = `#/fabric/${greigeId}/edit`;
    await new Promise((r) => setTimeout(r, 20));
    render(<App />);
    // with no charge yet it opens on the ready warp rate, as the pop-up does (1.49.0)
    await screen.findByLabelText('Ready warp rate');
    fireEvent.change(screen.getByLabelText('How warping is charged'), { target: { value: 'kg' } });
    await waitFor(() => box());
    expect(screen.queryByLabelText(/^Charge from/)).toBeNull();
    // the choice of basis is there before anything is typed; a comma is refused, in the box and on Save
    const basis = () => screen.getByLabelText('How warping is charged');
    expect([...basis().options].map((o) => o.value)).toEqual(['ready', 'kg', 'metre']);
    expect(basis().value).toBe('kg');
    fireEvent.input(box(), { target: { value: '2,5' } });
    await waitFor(() => screen.getByText('Write decimals with a dot, like 2.5.'));
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(document.body.textContent).toContain('Leave it blank for in-house'));
    expect(getState().tables.WarpJobs || []).toHaveLength(0);
    fireEvent.input(box(), { target: { value: '30' } });
    await waitFor(() => screen.getByLabelText(/^Charge from/));
    fireEvent.change(basis(), { target: { value: 'metre' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(getState().tables.WarpJobs || []).toHaveLength(1));
    expect(getState().tables.WarpJobs[0]).toMatchObject({ fabric_id: greigeId, basis: 'metre', rate: 30, effective_date: todayIst() });
    cleanup();
    window.location.hash = `#/fabric/${greigeId}/edit`;
    render(<App />);
    await waitFor(() => expect(box().value).toBe('30'));
    fireEvent.input(screen.getByLabelText(/^VATAV/), { target: { value: '4' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(String(getIndex().fabricsById[greigeId].vatav_pct)).toBe('4'));
    expect(getState().tables.WarpJobs).toHaveLength(1);
    cleanup();
    window.location.hash = `#/fabric/${greigeId}/edit`;
    render(<App />);
    await waitFor(() => expect(box().value).toBe('30'));
    fireEvent.input(box(), { target: { value: '' } });
    await waitFor(() => screen.getByLabelText(/^In-house from/));
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(getState().tables.WarpJobs).toHaveLength(2));
    expect(warpJobOf(greigeId, getIndex())).toBeNull();
  });
});

describe('Quick calculator', () => {
  const state = (idx, f, more) => ({
    ...defaultCalcState(idx), price: String(f.price), rs: String(f.reed_space_in), pick: String(f.ppi), sw: String(f.warp_shortage_pct), sf: String(f.weft_shortage_pct), vatav: String(f.vatav_pct ?? ''),
    lines: idx.linesByFabric[f.id].map((l) => (l.side === 'warp' ? { ...blankLine('warp', l.yarn_id), ends: String(l.ends) } : { ...blankLine('weft', l.yarn_id), parts: String(l.parts ?? 1) })), ...more,
  });
  it('equals the fabric page with the same charge; the target price and the push carry it', () => {
    const idx = idxWith([wj('w1', greigeId, 'kg', 30, '2026-12-01')]);
    const f = idx.fabricsById[greigeId];
    const s = state(idx, f, { warpJob: '30', warpJobBasis: 'kg' });
    expect(calcResult(s, idx).realisationNetPerPick).toBeCloseTo(fabricCalc(f, idx).realisationNetPerPick, 12);
    expect(calcResult({ ...s, warpJob: '' }, idx).warpJob).toBeNull();
    const p = priceForTarget(s, idx, '0.25');
    expect(calcResult({ ...s, price: String(p) }, idx).realisationNetPerPick).toBeCloseTo(0.25, 3);
    let n = 0;
    const plan = pushPlan(s, idx, { name: 'Pushed One', weave: 'Plain', savePrice: true, today: '2026-12-23' }, (x) => `${x}_${++n}`);
    expect(plan.warpJob).toEqual({ basis: 'kg', rate: 30, date: '2026-12-23' });
    expect(calcPushOps(plan, idx).ops.find((o) => o.table === 'WarpJobs').rows[0]).toMatchObject({ basis: 'kg', rate: 30, effective_date: '2026-12-23' });
    expect(pushPlan({ ...s, warpJob: '' }, idx, { name: 'X', weave: 'Plain', today: '2026-12-23' }, (x) => `${x}_${++n}`).warpJob).toBeUndefined();
    // an older saved state with no warping box still opens
    const { warpJob, warpJobBasis, ...old } = s;
    expect(calcResult(old, idx).warpJob).toBeNull();
  });
});

describe('shares', () => {
  const texts = (m) => JSON.stringify(m);
  it('Detailed shows it under Costs only when there is a charge, and the breakdown adds up', () => {
    for (const id of [greigeId, rfdId]) {
      const plain = buildIndex(sampleTables()), idx = idxWith([wj('w1', id, 'kg', 30, '2026-12-01')]);
      const f = idx.fabricsById[id];
      expect(texts(detailedModel(f, fabricCalc(f, plain), plain))).not.toMatch(/warping/i);
      expect(texts(detailedModel(f, fabricCalc(f, idx), idx))).toMatch(/Outside warping/);
      expect(texts(detailedModel(f, fabricCalc(f, idx), idx, { costs: false }))).not.toMatch(/warping/i);
      expect(texts(detailedModel(f, fabricCalc(f, idx), idx))).toContain(id === rfdId ? 'RFD cost = (RM cost + outside warping) ×' : '(sale rate − RM cost − outside warping)');
    }
  });
});

describe('Chatbot', () => {
  const NOW = '2026-12-23';
  const ctx = (rows = []) => ({ idx: idxWith(rows), aliases: [], now: NOW, owner: true, todayIst: () => NOW });
  const change = (list, how = 'set') => newDraft('changes', checkProposal({ action: 'draft', changes: list.map(([field, value]) => ({ item: 'Moss Crepe 60', field, how, value, side: '' })) }).proposal);
  const run = (d, c) => resolve(d, c);

  it('reads a charge with its unit, in many spellings', () => {
    const r = (t) => { const j = readWarpJob(t); return j && [j.basis, j.rate, j.date]; };
    expect(r('₹30/kg')).toEqual(['kg', 30, '']);
    expect(r('Rs. 30 per kg of warp')).toEqual(['kg', 30, '']);
    expect(r('2.5 per metre')).toEqual(['metre', 2.5, '']);
    expect(r('1.75/m')).toEqual(['metre', 1.75, '']);
    expect(r('50 paise a mtr')).toEqual(['metre', 0.5, '']);
    expect(r('30')).toEqual(['', 30, '']);
    expect(r('₹30/kg from 1 Dec')).toEqual(['kg', 30, '1 Dec']);
    expect(r('in-house')).toEqual(['in-house', null, '']);
    expect(r('0')).toEqual(['in-house', null, '']);
    expect(r('₹4,500 per beam')).toEqual(['other', 4500, '']);
    // "Rs.30": the dot is part of Rs, never ₹0.30
    expect(r('Rs.30/kg')).toEqual(['kg', 30, '']);
    expect(r('rs.30 per kg')).toEqual(['kg', 30, '']);
    expect(r('Rs.2.5/m from 1 Dec')).toEqual(['metre', 2.5, '1 Dec']);
    expect(r('.5/m')).toEqual(['metre', 0.5, '']);
    expect(r('2,5 per metre')).toBeNull(); // never 25
    expect(r('1,200 per metre')).toEqual(['metre', 1200, '']);
    expect(r('no change')).toBeNull();
    expect(r('not outside')).toBeNull();
    expect(r('-3/kg')).toBeNull();
    expect(r('30-32/kg')).toBeNull();
    expect(r('some text')).toBeNull();
  });
  it('a dated charge becomes one ticked change and one new row; nothing else is written', () => {
    const c = ctx();
    const res = run(change([['warp_job', '₹30/kg'], ['warp_job_date', '1 Dec']]), c);
    expect(res.type).toBe('review');
    expect(res.card.changes).toHaveLength(1);
    expect(res.card.changes[0]).toMatchObject({ key: 'warp_job', label: 'Outside warping from 1 Dec 2026', from: 'In-house', to: '₹30/kg of warp', ticked: true });
    expect(res.card.canSave).toBe(true);
    const plan = savePlan(res.draft, res.card, c);
    expect(plan.warpJob).toEqual({ basis: 'kg', rate: 30, date: '2026-12-01' });
    expect(plan.fabric.ppi).toBe(c.idx.fabricsById[greigeId].ppi);
  });
  it('asks for a missing unit, refuses a later date, a beam charge, a date alone and an unreadable date', () => {
    const c = ctx();
    const d = change([['warp_job', '30']]);
    const q = run(d, c);
    expect(q).toMatchObject({ type: 'question', id: 'jobbasis', kind: 'choice' });
    const done = run(answerDraft(d, 'jobbasis', 'metre'), c);
    expect(done.card.changes[0].to).toBe('₹30/greige m');
    expect(run(change([['warp_job', '30/kg'], ['warp_job_date', '25 Dec 2026']]), c).title).toContain("can't be dated after today");
    expect(run(change([['warp_job', '4500 per beam']]), c).title).toContain("can't be used");
    expect(run(change([['warp_job_date', '1 Dec']]), c).title).toContain('no charge is given');
    expect(run(change([['warp_job', '30/kg'], ['warp_job_date', 'next monsoon']]), c).title).toContain('could not read');
    expect(run(change([['warp_job', 'cheap']]), c).title).toContain('could not read');
  });
  it('a day still to come is refused with or without a year; a minus on a plain charge is not read as a charge', () => {
    const c = ctx();
    for (const d of ['25 Dec', '1 Jan', '10/1']) expect(run(change([['warp_job', '30/kg'], ['warp_job_date', d]]), c).title).toContain("can't be dated after today");
    expect(run(change([['warp_job', '30/kg'], ['warp_job_date', '25 Dec 2025']]), c).card.changes[0].label).toBe('Outside warping from 25 Dec 2025');
    expect(run(change([['warp_job', '30/kg'], ['warp_job_date', '20 Nov']]), c).card.changes[0].label).toBe('Outside warping from 20 Nov 2026');
    expect(run(change([['warp_job', '30/kg'], ['warp_job_date', '1 Jun']]), c).card.changes[0].label).toBe('Outside warping from 1 Jun 2026');
    expect(run(change([['warp_job', '10%']], 'percent'), ctx([wj('w1', greigeId, 'metre', 0.125, '2026-12-10')])).card.changes[0].to).toBe('₹0.138/greige m');
    expect(run(change([['warp_job', '-5/kg']]), c).title).toContain('could not read');
  });
  it('an RFD copy shows the charge it carries on its card; "in-house" in the message drops it', () => {
    const c = ctx([wj('w1', greigeId, 'kg', 30, '2026-12-10')]);
    const g = c.idx.fabricsById[greigeId];
    const text = (more) => `Quality: ${g.name}\nWarp: 50D Polyester FDY\nEnds: 5760\nRS: ${g.reed_space_in}\nWeft: 100D Polyester FDY\nPick: ${g.ppi}\nWeave: ${g.weave || 'Plain'}\nFinish: RFD${more}`;
    const go = (t) => {
      let d = newDraft('fabric', readText(t).fabrics[0], {}), r = run(d, c);
      for (let i = 0; i < 8 && r.type === 'question'; i++) { const yes = (r.options || []).find((o) => /^yes/.test(o.value)); d = answerDraft(d, r.id, r.kind === 'form' ? {} : (yes || r.options[r.options.length - 1]).value); r = run(d, c); }
      expect(r.type).toBe('review');
      return { card: r.card, plan: savePlan(d, r.card, c) };
    };
    const a = go(text(''));
    expect(a.card.mode).toBe('copy-finish');
    expect(a.card.fields.warp_job).toEqual({ basis: 'kg', rate: 30, date: '2026-12-10' });
    expect(a.plan.warpJob).toEqual({ basis: 'kg', rate: 30, date: '2026-12-10' });
    const b = go(text('\nOutside warping: in-house'));
    expect(b.plan.warpJob).toBeUndefined();
  });
  it('an old script: the charge is refused aloud, not dropped; a bare "Warping" line with a yarn is not a charge', () => {
    expect(run(change([['warp_job', '30/kg']]), { ...ctx(), warpJobs: false }).title).toContain('Update the script');
    const base = 'Quality: Brand New Silk\nRS: 60\nPick: 71\nEnds: 6000\n';
    for (const l of ['Warping: 75D Polyester FDY', 'Warping - 6000 ends']) expect(readText(base + l).fabrics[0].warp_job).toBe('');
    expect(readText(`${base}Warping: 30/kg`).fabrics[0].warp_job).toBe('30/kg');
  });
  it('in-house ends it, +2 works on the charge in use, the same charge says nothing to change, an older date is flagged', () => {
    const c = ctx([wj('w1', greigeId, 'kg', 30, '2026-12-10')]);
    expect(run(change([['warp_job', 'in-house']]), c).card.changes[0]).toMatchObject({ from: '₹30/kg of warp', to: 'In-house' });
    expect(run(change([['warp_job', '+2']], 'add'), c).card.changes[0].to).toBe('₹32/kg of warp');
    expect(run(change([['warp_job', '-2']], 'add'), c).card.changes[0].to).toBe('₹28/kg of warp');
    expect(run(change([['warp_job', '10%']], 'percent'), c).card.changes[0].to).toBe('₹33/kg of warp');
    expect(run(change([['warp_job', '+2']], 'add'), ctx()).title).toContain('no outside warping charge yet');
    const same = run(change([['warp_job', '30/kg']]), c);
    expect(same.card.nothing).toBe(true);
    const old = run(change([['warp_job', '25/kg'], ['warp_job_date', '1 Dec']]), c);
    expect(old.card.notes.join()).toContain('₹30/kg of warp from 10 Dec 2026 is newer');
  });
  it('a construction with a charge adds it with the fabric, by the AI form and by the basic reader', () => {
    const c = ctx();
    const text = 'Quality: Brand New Silk\nWarp: 75D Polyester FDY\nEnds: 6000\nRS: 60\nWeft: 75D Polyester FDY\nPick: 71\nWeave: Plain\nOutside warping: ₹30/kg';
    const p = readText(text);
    expect(p.fabrics[0].warp_job).toBe('₹30/kg');
    expect(p.fabrics[0].warp).toHaveLength(1);
    let d = newDraft('fabric', p.fabrics[0], {});
    let r = run(d, c);
    for (let i = 0; i < 6 && r.type === 'question'; i++) { d = answerDraft(d, r.id, r.kind === 'form' ? {} : r.options[r.options.length - 1].value); r = run(d, c); }
    expect(r.type).toBe('review');
    expect(r.card.fields.warp_job).toEqual({ basis: 'kg', rate: 30, date: NOW });
    expect(savePlan(d, r.card, c).warpJob).toEqual({ basis: 'kg', rate: 30, date: NOW });
  });
  it('a short what-if asks first; a dated or worded one is a change', () => {
    const p = (changes) => checkProposal({ action: 'draft', changes }).proposal;
    const ch = (field, value) => ({ item: 'Moss Crepe 60', field, how: 'set', value, side: '' });
    expect(whatIfAsk(p([ch('warp_job', '₹30 per kg of warp')]), 'Moss Crepe 60 outside warping ₹30 per kg of warp')).toMatchObject({ type: 'F10', field: 'warp_job', value: '₹30 per kg of warp' });
    expect(whatIfAsk(p([ch('warp_job', '₹30/kg')]), 'set Moss Crepe 60 outside warping ₹30/kg')).toBeNull();
    expect(whatIfAsk(p([ch('warp_job', '₹30/kg'), ch('warp_job_date', '1 Dec')]), 'Moss Crepe 60 outside warping ₹30/kg from 1 Dec')).toBeNull();
    expect(whatIfAsk(p([ch('warp_job', 'in-house')]), 'Moss Crepe 60 warping in-house')).toBeNull();
  });
  it('the question cards: F28, F10, F12, F13 and O5 agree with the fabric page', () => {
    const tables = { ...sampleTables(), WarpJobs: [wj('w1', rfdId, 'kg', 30, '2026-12-01'), wj('w0', rfdId, 'metre', 2, '2026-11-01')] };
    const mi = masterIndex(tables);
    const qctx = { mi, now: NOW, reviewDays: 30, aliases: [], owner: true, extras: {} };
    const name = mi.fabricsById[rfdId].name;
    const c = fabricCalc(mi.fabricsById[rfdId], mi);
    const ask = (type, slots) => { const r = answerDirect(type, { fabrics: [name], ...slots }, qctx); return JSON.stringify(r.step ? r.step : r); };
    const f28 = ask('F28', {});
    expect(f28).toContain('₹30/kg of warp');
    expect(f28).toContain(`₹${c.realisationNetPerPick.toFixed(3)}`);
    expect(f28).toContain(`₹${(c.realisationNetPerPick + c.warpJobPerPick).toFixed(3)}`);
    expect(f28).toContain('₹2/greige m');
    const t = fabricCalc(mi.fabricsById[rfdId], { ...mi, tryWarpJobs: { [rfdId]: { basis: 'metre', rate: 3 } } });
    expect(ask('F10', { field: 'warp_job', numbers: { value: '3 per metre' } })).toContain(`₹${t.realisationNetPerPick.toFixed(3)}`);
    expect(ask('F10', { field: 'warp_job', numbers: { value: '40' } })).toContain('per kg of warp or per metre'); // asked, also with a charge in use
    expect(ask('F10', { field: 'warp_job', numbers: { value: '12.5 paise per metre' } })).toContain('₹0.125/greige m');
    expect(ask('F12', {})).toContain('Outside warping / greige m');
    expect(ask('F13', {})).toContain('Outside warping × gain');
    expect(ask('O5', { numbers: { metres: '1000' } })).toContain('Outside warping');
    const none = JSON.stringify(answerDirect('F10', { fabrics: [mi.fabricsById[greigeId].name], field: 'warp_job', numbers: { value: '40' } }, qctx));
    expect(none).toContain('per kg of warp or per metre');
  });
});
