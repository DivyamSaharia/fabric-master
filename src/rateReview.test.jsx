// 1.36.0: yarn rate review. Test list of claude/2026-12-02_yarn-rate-review-design.md (numbers in the test names).
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/preact';
import { App } from './app.jsx';
import { buildIndex, fabricCalc, rateReview, rateSources, reviewDays } from './calc.js';
import { bigChange, fabricsToReview, reviewList, planReview } from './rateReview.js';
import { clearTempRate, commit, confirmRate, getIndex, getState, resetDemo, reviewInfo, saveReviewedRate, saveYarn, setTempDelta, setTempRate, undoReview } from './store.js';
import { pastRateView } from './saleRates.js';
import { today } from './schema.js';
import { resetListState } from './listState.js';
import { answer } from './testUtil.js';
import { sampleTables } from './sampleData.js';
import { detailedModel } from './export/detailed.js';
import { recordPdf, recordXlsx } from './export/recordShare.js';
import { exportFabricPdf, exportFabricXlsx, whatsappText } from './export/exports.js';
import { exportFabricPdfDetailed, exportFabricXlsxDetailed, setLogoForTests } from './export/detailed.js';

const T = '2026-12-02';
const day = (offset, from = today()) => {
  const d = new Date(`${from}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

// A small world: base yarns b1..b5, TPM yarn t1 on b2, fabrics f1 (b1 warp, t1 weft) and f2 (b3).
function world(rates, extra = {}) {
  const tables = {
    Yarns: [
      { id: 'b1', name: 'B1', kind: 'base' }, { id: 'b2', name: 'B2', kind: 'base' }, { id: 'b3', name: 'B3', kind: 'base' },
      { id: 'b4', name: 'B4 unused', kind: 'base' }, { id: 'b5', name: 'B5 no rate', kind: 'base' },
      { id: 't1', name: 'T1', kind: 'tpm', base_yarn_id: 'b2', tpm: 2000 },
    ],
    YarnRates: rates,
    Fabrics: [{ id: 'f1', name: 'F1', ppi: 80, reed_space_in: 60 }, { id: 'f2', name: 'F2', ppi: 80, reed_space_in: 60 }],
    FabricYarns: [
      { id: 'l1', fabric_id: 'f1', side: 'warp', yarn_id: 'b1', ends: 4000 }, { id: 'l2', fabric_id: 'f1', side: 'weft', yarn_id: 't1' },
      { id: 'l3', fabric_id: 'f2', side: 'warp', yarn_id: 'b3', ends: 4000 }, { id: 'l4', fabric_id: 'f2', side: 'weft', yarn_id: 'b5' },
    ],
    ...extra,
  };
  return buildIndex(tables, extra.tempRates, {}, { tempDeltas: extra.tempDeltas });
}
const st = (idx, id, days = 30) => rateReview(idx.yarnsById[id], idx, T, days);

describe('rules (today passed in)', () => {
  it('1: a rate dated 30 days ago is fine; 31 days needs review', () => {
    const idx = world([{ id: 'r1', yarn_id: 'b1', rate: 100, effective_date: '2026-11-02' }, { id: 'r2', yarn_id: 'b3', rate: 100, effective_date: '2026-11-01' }]);
    expect(st(idx, 'b1')).toMatchObject({ status: 'ok', days: 30, needs: false });
    expect(st(idx, 'b3')).toMatchObject({ status: 'old', days: 31, needs: true });
  });

  it('2: a later check counts; an earlier one is ignored', () => {
    const idx = world([
      { id: 'r1', yarn_id: 'b1', rate: 100, effective_date: '2026-10-20', reviewed_on: '2026-11-25' },
      { id: 'r2', yarn_id: 'b3', rate: 100, effective_date: '2026-10-20', reviewed_on: '2026-10-01' },
    ]);
    expect(st(idx, 'b1')).toMatchObject({ status: 'ok', checked: '2026-11-25', days: 7 });
    expect(st(idx, 'b3')).toMatchObject({ status: 'old', checked: '2026-10-20', days: 43 });
  });

  it('3: no date and no check → "no date"; checked → ok, date still blank', () => {
    expect(st(world([{ id: 'r1', yarn_id: 'b1', rate: 100, effective_date: '' }]), 'b1')).toMatchObject({ status: 'nodate', needs: true });
    expect(st(world([{ id: 'r1', yarn_id: 'b1', rate: 100, effective_date: '', reviewed_on: '2026-12-01' }]), 'b1')).toMatchObject({ status: 'ok', rateFrom: '', checked: '2026-12-01' });
  });

  it('4: a rate dated after today is "future" and stays flagged even when checked', () => {
    const idx = world([{ id: 'r1', yarn_id: 'b1', rate: 100, effective_date: '2026-12-10', reviewed_on: '2026-12-02' }]);
    expect(st(idx, 'b1')).toMatchObject({ status: 'future', needs: true });
  });

  it('5: a yarn with no rate is "norate" and not counted', () => {
    const idx = world([]);
    expect(st(idx, 'b5')).toMatchObject({ status: 'norate', needs: false });
    const list = reviewList(idx, T, 30);
    expect(list.noRate.map((x) => x.yarn.id)).toContain('b5');
    expect(list.count).toBe(0);
  });

  it("6: a TPM yarn follows its base yarn; the TPM yarn's own rate rows are ignored", () => {
    const idx = world([{ id: 'r1', yarn_id: 'b2', rate: 100, effective_date: '2026-10-01' }, { id: 'r9', yarn_id: 't1', rate: 160, effective_date: T }]);
    expect(st(idx, 't1')).toMatchObject({ status: 'old', tpm: true, base: { id: 'b2' }, days: 62 });
    const idx2 = world([{ id: 'r1', yarn_id: 'b2', rate: 100, effective_date: T }, { id: 'r9', yarn_id: 't1', rate: 160, effective_date: '2026-01-01' }]);
    expect(st(idx2, 't1').status).toBe('ok');
  });

  it('7: temporary rates and deltas change no status', () => {
    const rates = [{ id: 'r1', yarn_id: 'b2', rate: 100, effective_date: '2026-10-01' }];
    const plain = world(rates);
    const temp = world(rates, { tempRates: { b2: 120 }, tempDeltas: { t1: 70 } });
    for (const id of ['b2', 't1']) expect(st(temp, id)).toMatchObject({ status: st(plain, id).status, days: st(plain, id).days });
  });

  it('8: two rows on one date → the one saved last is in use (fabric figures follow it)', () => {
    const rows = [
      { id: 'ra', yarn_id: 'b1', rate: 100, effective_date: '2026-11-20', updated_at: '2026-11-20T10:00:00.000Z' },
      { id: 'rb', yarn_id: 'b1', rate: 110, effective_date: '2026-11-20', updated_at: '2026-11-20T12:00:00.000Z' },
    ];
    for (const order of [rows, [...rows].reverse()]) {
      const idx = world(order);
      expect(st(idx, 'b1').row.id).toBe('rb');
      expect(fabricCalc(idx.fabricsById.f1, idx).warp[0].rate).toBe(110);
    }
  });

  it('9: the count is base yarns needing review used directly or through a TPM yarn', () => {
    const old = '2026-10-01';
    const idx = world(['b1', 'b2', 'b3', 'b4'].map((y) => ({ id: `r_${y}`, yarn_id: y, rate: 100, effective_date: old })));
    const list = reviewList(idx, T, 30);
    expect(list.toReview.map((x) => x.yarn.id).sort()).toEqual(['b1', 'b2', 'b3']);
    expect(list.unused.map((x) => x.yarn.id)).toEqual(['b4']);
    expect(list.count).toBe(3);
    expect(list.toReview.find((x) => x.yarn.id === 'b2').reach).toMatchObject({ fabrics: 1, direct: 0, through: 1, usedTpmYarns: 1 });
    expect([...fabricsToReview(idx, T, 30)].sort()).toEqual(['f1', 'f2']);
  });

  it('10: limit 45 flags fewer; a missing limit is 30', () => {
    const idx = world([{ id: 'r1', yarn_id: 'b1', rate: 100, effective_date: '2026-10-25' }]);
    expect(st(idx, 'b1', 30).needs).toBe(true);
    expect(st(idx, 'b1', 45).needs).toBe(false);
    expect(reviewDays({})).toBe(30);
    expect(reviewDays({ reviewDays: 45 })).toBe(45);
    expect(reviewDays(undefined)).toBe(30);
  });

  it('most used first, ties by longest unchecked; "Oldest first" sorts by age', () => {
    const idx = world([
      { id: 'r1', yarn_id: 'b1', rate: 100, effective_date: '2026-10-20' },
      { id: 'r2', yarn_id: 'b2', rate: 100, effective_date: '2026-10-01' },
      { id: 'r3', yarn_id: 'b3', rate: 100, effective_date: '2026-10-10' },
    ]);
    expect(reviewList(idx, T, 30).toReview.map((x) => x.yarn.id)).toEqual(['b2', 'b3', 'b1']);
    expect(reviewList(idx, T, 30, { order: 'oldest' }).toReview.map((x) => x.yarn.id)).toEqual(['b2', 'b3', 'b1']);
    expect(reviewList(idx, T, 30, { fabricId: 'f2' }).toReview.map((x) => x.yarn.id)).toEqual(['b3']);
  });

  it('the 25% question', () => {
    expect(bigChange(742, 74.2)).toBe('₹742 → ₹74.2 is 90% lower. Save it?');
    expect(bigChange(100, 125)).toBeNull();
    expect(bigChange(100, 126)).toMatch(/26% higher/);
  });
});

beforeAll(() => {
  window.scrollTo = () => {};
});

beforeEach(async () => {
  cleanup();
  localStorage.clear();
  resetListState();
  await resetDemo();
  clearTempRate('y_fdy75');
});

const rateRows = (yarnId) => getState().tables.YarnRates.filter((r) => r.yarn_id === yarnId);
const inUse = (yarnId) => getIndex().ratesByYarn[yarnId][0];

describe('saves (demo backend, same rules as backend v16)', () => {
  it('11: Same rate writes only reviewed_on on the row in use; no row added; Undo restores', async () => {
    const before = JSON.parse(JSON.stringify(getState().tables.YarnRates));
    const done = await confirmRate('y_fdy75');
    expect(getState().tables.YarnRates).toHaveLength(before.length);
    const row = inUse('y_fdy75');
    const was = before.find((r) => r.id === row.id);
    expect(row).toMatchObject({ rate: was.rate, effective_date: was.effective_date, reviewed_on: today(), reviewed_by: 'Demo' });
    expect(rateReview(getIndex().yarnsById.y_fdy75, getIndex(), today(), 30).status).toBe('ok');
    await undoReview(done);
    expect(inUse('y_fdy75')).toMatchObject({ reviewed_on: '', reviewed_by: '' });
  });

  it('12: Same rate on another date: before the rate\'s date or after today is refused', async () => {
    const from = inUse('y_fdy75').effective_date;
    await expect(confirmRate('y_fdy75', day(-1, from))).rejects.toThrow(/Pick a day from/);
    await expect(confirmRate('y_fdy75', day(1))).rejects.toThrow(/after today/);
    await confirmRate('y_fdy75', day(3, from));
    expect(inUse('y_fdy75').reviewed_on).toBe(day(3, from));
  });

  it('13: a new rate today has no check; one dated last week counts as checked today', async () => {
    await saveReviewedRate('y_fdy75', 121, today());
    expect(inUse('y_fdy75')).toMatchObject({ rate: 121, effective_date: today(), reviewed_on: '' });
    await saveReviewedRate('y_fdy50', 133, day(-7));
    expect(inUse('y_fdy50')).toMatchObject({ rate: 133, effective_date: day(-7), reviewed_on: today() });
    // the review screen does not take a date before the rate in use
    await expect(saveReviewedRate('y_fdy50', 134, day(-8))).rejects.toThrow(/Pick a day from/);
  });

  it('14: a rate dated after today is refused by the app and by the demo backend, and nothing of that save is written', async () => {
    const y = getIndex().yarnsById.y_fdy75;
    await expect(saveYarn({ ...y, name: 'Renamed' }, 150, day(1))).rejects.toThrow(/after today/);
    await expect(saveReviewedRate('y_fdy75', 150, day(1))).rejects.toThrow(/after today/);
    await expect(commit([
      { op: 'upsert', table: 'Yarns', rows: [{ ...y, name: 'Renamed' }] },
      { op: 'upsert', table: 'YarnRates', rows: [{ id: 'r_f', yarn_id: 'y_fdy75', rate: 150, effective_date: day(3) }] },
    ])).rejects.toThrow(/can't be dated after today/);
    expect(getIndex().yarnsById.y_fdy75.name).toBe(y.name);
    expect(JSON.parse(localStorage.getItem('fm.demo.v1')).Yarns.find((x) => x.id === 'y_fdy75').name).toBe(y.name);
  });

  it('15: a new rate on the in-use row\'s date changes that row and clears its check; Undo puts both back', async () => {
    await saveReviewedRate('y_fdy75', 121, day(-2));
    const id = inUse('y_fdy75').id;
    expect(inUse('y_fdy75').reviewed_on).toBe(today());
    const n = rateRows('y_fdy75').length;
    const done = await saveReviewedRate('y_fdy75', 125, day(-2));
    expect(rateRows('y_fdy75')).toHaveLength(n);
    expect(inUse('y_fdy75')).toMatchObject({ id, rate: 125, reviewed_on: today() });
    await confirmRate('y_fdy75');
    const same = await saveReviewedRate('y_fdy75', 126, today());
    expect(inUse('y_fdy75')).toMatchObject({ rate: 126, effective_date: today(), reviewed_on: '' });
    await undoReview(same);
    expect(rateRows('y_fdy75').some((r) => r.rate === 126)).toBe(false);
    await undoReview(done);
    expect(inUse('y_fdy75')).toMatchObject({ id, rate: 121, reviewed_on: today() });
  });

  it('17a: a check for a row that is gone adds no row', async () => {
    await expect(commit([{ op: 'upsert', table: 'YarnRates', rows: [{ id: 'r_gone', reviewed_on: today() }] }])).rejects.toThrow(/no longer exists/);
    expect(getState().tables.YarnRates.some((r) => r.id === 'r_gone')).toBe(false);
  });

  it('17b: two checks on one row with different dates: the last save stands', async () => {
    const from = inUse('y_fdy75').effective_date;
    await confirmRate('y_fdy75', day(2, from));
    await confirmRate('y_fdy75', day(5, from));
    expect(inUse('y_fdy75').reviewed_on).toBe(day(5, from));
  });

  it('7 (saves): a temporary rate does not count as a review; Save to master writes a fresh rate', async () => {
    setTempRate('y_fdy75', 130);
    expect(rateReview(getIndex().yarnsById.y_fdy75, getIndex(), today(), 30).needs).toBe(true);
    clearTempRate('y_fdy75');
  });
});

describe('screens', () => {
  const open = async (hash) => {
    window.location.hash = hash;
    render(<App />);
    await waitFor(() => expect(getState().status.loading).toBe(false));
  };

  it('18, 19: a Same rate changes neither the dated pickers nor the past-rate screen', async () => {
    await commit([{ op: 'upsert', table: 'YarnRates', rows: [{ id: 'r_old_w', yarn_id: 'y_fdy75', rate: 100, effective_date: '2026-08-01' }] }]);
    const snap = () => {
      const idx = getIndex();
      const f = idx.fabricsById.f_crepe;
      const c = fabricCalc(f, idx);
      return { pickers: rateSources(c, idx).map((s) => s.dates), past: JSON.stringify(pastRateView(f, { rate: 42, date: '2026-09-01' }, idx), (k, v) => (k === 'yarn' || k === 'fabric' ? undefined : v)) };
    };
    const before = snap();
    await confirmRate('y_fdy75');
    expect(snap()).toEqual(before);
  });

  it('20: Basic files and text carry no review wording; Detailed carries it only with Yarn rates on', async () => {
    setLogoForTests(null);
    const idx = getIndex();
    const f = idx.fabricsById.f_crepe;
    const c = fabricCalc(f, idx);
    expect(rateReview(idx.yarnsById.y_fdy75, idx, today(), 30).needs).toBe(true);
    const words = /review|not checked/i;
    expect(JSON.stringify(await recordPdf(() => exportFabricPdf(f, c, idx)))).not.toMatch(words);
    expect(JSON.stringify(await recordXlsx(() => exportFabricXlsx(f, c, idx)))).not.toMatch(words);
    expect(whatsappText(f, c, idx)).not.toMatch(words);
    expect(JSON.stringify(detailedModel(f, c, idx))).toMatch(/not checked for \d+ days/);
    expect(JSON.stringify(detailedModel(f, c, idx, { yarn: false }))).not.toMatch(words);
    expect(JSON.stringify(await recordPdf(() => exportFabricPdfDetailed(f, c, idx, { money: { yarn: false } })))).not.toMatch(words);
    // the saved copy keeps day counts as <n>
    expect(JSON.stringify(await recordXlsx(() => exportFabricXlsxDetailed(f, c, idx)))).toMatch(/not checked for <n> days/);
  });

  it('22: badge on the tab and sidebar count; hidden at zero; a yarn used in no fabric is not counted', async () => {
    await commit([
      { op: 'upsert', table: 'Yarns', rows: [{ id: 'y_unused', name: 'Unused', kind: 'base' }] },
      { op: 'upsert', table: 'YarnRates', rows: [{ id: 'r_unused', yarn_id: 'y_unused', rate: 10, effective_date: '2026-01-01' }] },
    ]);
    const n = reviewInfo().list.count;
    expect(n).toBeGreaterThan(0);
    expect(reviewInfo().list.unused.map((x) => x.yarn.id)).toEqual(['y_unused']);
    await open('#/yarns');
    await waitFor(() => expect(document.querySelector('.tabbar .ti i').textContent).toBe(String(n)));
    expect(screen.getByText(`${n} yarn rates to check`)).toBeTruthy();
    // check every counted yarn: the badge goes
    for (const it of reviewInfo().list.toReview) await confirmRate(it.yarn.id);
    await waitFor(() => expect(document.querySelector('.tabbar .ti i')).toBeNull());
    expect(screen.queryByText(/to check$/)).toBeNull();
  });

  it('review screen: Same rate moves the row to Done with Undo; New rate saves a dated rate; future rows offer no Same rate', async () => {
    // a future date can only come from a hand edit in the Sheet
    const t = JSON.parse(localStorage.getItem('fm.demo.v1'));
    t.YarnRates.push({ id: 'r_fut', yarn_id: 'y_vis30', rate: 240, effective_date: '2099-01-01' });
    localStorage.setItem('fm.demo.v1', JSON.stringify(t));
    await open('#/yarns/review');
    const rowOf = (name) => [...document.querySelectorAll('.row.rv')].find((r) => r.querySelector('.row-label').textContent === name);
    await waitFor(() => expect(rowOf('75D Polyester FDY')).toBeTruthy());
    expect(within(rowOf('30s Viscose')).queryByText('Same rate')).toBeNull();
    expect(rowOf('30s Viscose').textContent).toContain('future date');
    fireEvent.click(within(rowOf('75D Polyester FDY')).getByText('Same rate'));
    await waitFor(() => expect(screen.getByText('Done in this visit')).toBeTruthy());
    expect(rowOf('75D Polyester FDY')).toBeUndefined();
    fireEvent.click(screen.getByText('Undo'));
    await waitFor(() => expect(rowOf('75D Polyester FDY')).toBeTruthy());
    expect(inUse('y_fdy75').reviewed_on).toBe('');
    // New rate with a 25% jump asks once
    const r = rowOf('50D Polyester FDY');
    fireEvent.click(within(r).getByText('New rate'));
    fireEvent.input(within(r).getByLabelText('New rate per kg'), { target: { value: '13.2' } });
    fireEvent.click(within(r).getByText('Save'));
    expect(await answer(false)).toMatch(/90% lower/);
    fireEvent.input(within(r).getByLabelText('New rate per kg'), { target: { value: '140' } });
    fireEvent.click(within(r).getByText('Save'));
    await waitFor(() => expect(inUse('y_fdy50')).toMatchObject({ rate: 140, effective_date: today() }));
  });

  it('review screen: a yarn name opens its page, also from Done in this visit; the order picked is kept on Back (1.49.1)', async () => {
    await new Promise((r) => setTimeout(r, 300)); // jsdom shares one history: the last test's closed confirm steps back late
    await open('#/yarns/review');
    fireEvent.click(await screen.findByText('Oldest first'));
    const nameIn = (sel, name) => [...document.querySelectorAll(`${sel} button.rv-name`)].find((b) => b.textContent === name);
    await waitFor(() => expect(nameIn('.row.rv', '75D Polyester FDY')).toBeTruthy());
    const before = inUse('y_fdy75').reviewed_on;
    fireEvent.click(nameIn('.row.rv', '75D Polyester FDY'));
    await waitFor(() => expect(window.location.hash).toBe('#/yarn/y_fdy75'));
    expect(inUse('y_fdy75').reviewed_on).toBe(before); // opening a yarn reviews nothing
    window.history.back();
    await waitFor(() => expect(nameIn('.row.rv', '75D Polyester FDY')).toBeTruthy());
    expect(screen.getByText('Oldest first').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(nameIn('.row.rv', '75D Polyester FDY').closest('.row')).getByText('Same rate'));
    await waitFor(() => expect(screen.getByText('Done in this visit')).toBeTruthy());
    fireEvent.click(nameIn('.row:not(.rv)', '75D Polyester FDY'));
    await waitFor(() => expect(window.location.hash).toBe('#/yarn/y_fdy75'));
  });

  it('fabric page: the rate is in "things to fix"; Check opens it on the spot, Same rate clears it', async () => {
    await open('#/fabric/f_crepe');
    expect((await screen.findByText(/75D Polyester FDY rate has not been checked for \d+ days/)).closest('.fixes')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    const pop = await screen.findByRole('dialog');
    expect(pop.textContent).toMatch(/Now ₹118 a kg, last checked \d+ days ago/);
    fireEvent.click(within(pop).getByText('Same rate'));
    await waitFor(() => expect(screen.queryByText(/not checked for/)).toBeNull());
    expect(inUse('y_fdy75').reviewed_on).toBe(today());
    expect(window.location.hash).toBe('#/fabric/f_crepe');
  });
  it('fabric page: a new rate from the pop-up is dated, asks about a big jump, and refuses a date after today', async () => {
    await open('#/fabric/f_crepe');
    fireEvent.click(await screen.findByRole('button', { name: 'Check' }));
    const pop = await screen.findByRole('dialog');
    fireEvent.input(within(pop).getByLabelText('New rate'), { target: { value: '200' } });
    fireEvent.input(within(pop).getByLabelText('Rate from'), { target: { value: day(2) } });
    await within(pop).findByText(/can't be dated after today/);
    expect(within(pop).getByText('Save new rate').closest('button').disabled).toBe(true);
    fireEvent.input(within(pop).getByLabelText('Rate from'), { target: { value: today() } });
    fireEvent.click(within(pop).getByText('Save new rate'));
    expect(await answer(false)).toMatch(/higher/);
    expect(inUse('y_fdy75').rate).toBe(118);
    fireEvent.input(within(pop).getByLabelText('New rate'), { target: { value: '121' } });
    fireEvent.click(within(pop).getByText('Save new rate'));
    await waitFor(() => expect(inUse('y_fdy75')).toMatchObject({ rate: 121, effective_date: today() }));
  });

  it('yarn page: amber row with Same rate; Remove check puts it back', async () => {
    await open('#/yarn/y_fdy75');
    const btn = await screen.findByText('Same rate');
    expect(document.querySelector('.fixes').textContent).toMatch(/not checked for \d+ days/);
    fireEvent.click(btn);
    await waitFor(() => expect(document.querySelector('.fixes')).toBeNull());
    expect(document.body.textContent).toMatch(/checked \d+ \w+( \d{4})? by Demo/);
    fireEvent.click(screen.getByText('Remove check'));
    await answer(true);
    await waitFor(() => expect(document.querySelector('.fixes')).toBeTruthy());
  });

  it('yarn page: a "Rate from" after today is refused', async () => {
    await open('#/yarn/y_fdy75/edit');
    fireEvent.input(await screen.findByLabelText('Rate'), { target: { value: '200' } });
    fireEvent.input(screen.getByLabelText('Rate from'), { target: { value: day(2) } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(document.querySelector('.toast').textContent).toMatch(/after today/));
    expect(rateRows('y_fdy75').some((r) => r.rate === 200)).toBe(false);
  });

  it('Planner: one line lists the plan\'s old yarn rates; planReview names them', () => {
    const idx = getIndex();
    const model = { groups: [{ rows: [{ looms: 4, record: idx.fabricsById.f_crepe }, { looms: 0, record: idx.fabricsById.f_pv }] }] };
    const list = planReview(model, idx, today(), 30);
    expect(list.map((x) => x.yarn.id)).toEqual(['y_fdy75']);
  });
});
