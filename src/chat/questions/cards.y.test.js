// Y1–Y10 cards (agent B): builders called directly; expected values from calc.js, rateReview.js and match.js.
import { describe, it, expect } from 'vitest';
import { NE_TO_DENIER, fmt, rateReview, reviewText, tfoEff, tfoOutput, tpmDelta, yarnCountLabel, yarnDenier, yarnRate } from '../../calc.js';
import { reachText, reviewList } from '../../rateReview.js';
import { spindlesPerSide } from '../../machines.js';
import { matchYarn } from '../match.js';
import { BUILDERS } from './cards/y.js';
import { S, TODAY, X, blocks, items, kvRow, miB } from './cards.b.fixture.js';

const mi = miB();
const x = X();
const Yn = mi.yarnsById;

describe('Y1 yarn rate now', () => {
  it('a base yarn: rate, dates, age and status from rateReview', () => {
    const c = BUILDERS.Y1(S({ yarn: Yn.y_fdy60 }), mi, x);
    const r = rateReview(Yn.y_fdy60, mi, TODAY, 30);
    expect(kvRow(c, 'Rate').value).toBe(`${fmt.rate(yarnRate(Yn.y_fdy60, mi).rate)} / kg`);
    expect(kvRow(c, 'Rate from').value).toBe(fmt.date(r.rateFrom));
    expect(kvRow(c, 'Days old').value).toBe(`${r.days} days`);
    expect(kvRow(c, 'Status')).toMatchObject({ value: reviewText(r), tone: 'amber' });
    expect(kvRow(BUILDERS.Y1(S({ yarn: Yn.y_fdy75 }), mi, x), 'Status')).toMatchObject({ value: 'OK', tone: '' });
  });
  it('a TPM yarn: base rate + delta', () => {
    const c = BUILDERS.Y1(S({ yarn: Yn.y_tpm75 }), mi, x);
    const r = yarnRate(Yn.y_tpm75, mi);
    expect(kvRow(c, 'Rate')).toMatchObject({ value: `${fmt.rate(r.rate)} / kg`, sub: `75D Polyester FDY ${fmt.rate(r.baseRate)} + ${fmt.rate(tpmDelta(Yn.y_tpm75))}` });
  });
  it('no rate', () => {
    expect(blocks(BUILDERS.Y1(S({ yarn: Yn.y_ny20 }), mi, x), 'message')[0].text).toBe('20D Nylon has no rate yet.');
  });
});

describe('Y2 rate history and change', () => {
  it('change since a date, every rate newest first', () => {
    const c = BUILDERS.Y2(S({ yarn: Yn.y_fdy75, date: '2026-09-01' }), mi, x);
    expect(kvRow(c, 'Change')).toMatchObject({ value: '+₹11 (+10.0%)', sub: 'from ₹110 on 1 Sep 2026 to ₹121' });
    expect(kvRow(BUILDERS.Y2(S({ yarn: Yn.y_fdy75, date: '2026-11-01' }), mi, x), 'Change').value).toBe('+₹3 (+2.5%)');
    expect(items(c).map((i) => i.label)).toEqual(mi.ratesByYarn.y_fdy75.map((r) => fmt.rate(r.rate)));
  });
  it('no date: from the first rate; before the first rate: noted; a TPM yarn follows its base', () => {
    expect(kvRow(BUILDERS.Y2(S({ yarn: Yn.y_fdy75 }), mi, x), 'Change').value).toBe('+₹11 (+10.0%)');
    const early = BUILDERS.Y2(S({ yarn: Yn.y_fdy75, date: '2026-01-01' }), mi, x);
    expect(early.notes).toContain('No rate before 1 Jan 2026; the first rate is used.');
    const tpm = BUILDERS.Y2(S({ yarn: Yn.y_tpm75 }), mi, x);
    expect(tpm.notes).toContain('75D Polyester FDY 2000 TPM S/Z follows 75D Polyester FDY.');
    expect(blocks(BUILDERS.Y2(S({ yarn: Yn.y_ny20 }), mi, x), 'message')[0].text).toBe('20D Nylon has no rate yet.');
  });
});

describe('Y3 rate on a date', () => {
  it('the rate in use that day (yarnRate with asOf)', () => {
    const c = BUILDERS.Y3(S({ yarn: Yn.y_fdy75, date: '2026-11-15' }), mi, x);
    const r = yarnRate(Yn.y_fdy75, mi, '2026-11-15');
    expect(kvRow(c, 'Rate on 15 Nov 2026').value).toBe(`${fmt.rate(r.rate)} / kg`);
    expect(kvRow(c, 'Rate from').value).toBe(fmt.date(r.date));
    expect(BUILDERS.Y3(S({ yarn: Yn.y_tpm75, date: '2026-11-15' }), mi, x).notes).toContain("The TPM delta is not dated: today's delta is used.");
  });
  it('before the first rate', () => {
    const c = BUILDERS.Y3(S({ yarn: Yn.y_fdy75, date: '2026-07-01' }), mi, x);
    expect(blocks(c, 'message')[0].text).toBe('75D Polyester FDY had no rate on or before 1 Jul 2026. Its first rate is from 1 Aug 2026.');
  });
});

describe('Y4 rates changed in a period', () => {
  it('old → new with ₹ and %, a first rate apart', () => {
    const c = BUILDERS.Y4(S({ period: { from: '2026-12-01', to: TODAY, label: 'This month' } }), mi, x);
    expect(items(c)).toEqual([{ label: '75D Polyester FDY', value: '₹118 → ₹121', sub: '+₹3 (+2.5%) · from 5 Dec 2026', tone: 'bad', to: '/yarn/y_fdy75' }]);
    const since = BUILDERS.Y4(S({ date: '2026-09-15' }), mi, x);
    expect(items(since).map((i) => i.label).sort()).toEqual(Object.values(Yn).filter((y) => y.kind === 'base' && (mi.ratesByYarn[y.id] || []).some((r) => r.effective_date >= '2026-09-15')).map((y) => y.name).sort());
    expect(items(since).find((i) => i.label === '30s PV')).toMatchObject({ value: '₹185', sub: 'first rate · from 1 Oct 2026' });
  });
  it('defaults to this month; none', () => {
    const c = BUILDERS.Y4(S(), mi, X({ now: '2026-11-20' }));
    expect(c.notes).toContain('This month');
    expect(blocks(c, 'message')[0].text).toBe('No yarn rate changed in this period.');
  });
});

describe('Y5 rates due for review', () => {
  it('equals reviewList, most used first', () => {
    const c = BUILDERS.Y5(S(), mi, x);
    const L = reviewList(mi, TODAY, 30);
    expect(kvRow(c, 'To review').value).toBe(String(L.count));
    expect(kvRow(c, 'Review after').value).toBe('30 days');
    expect(items(c).map((i) => [i.label, i.value, i.sub])).toEqual(L.toReview.map((r) => [r.yarn.name, reviewText(r), reachText(r.reach)]));
  });
});

describe('Y6 yarns with no rate, or unused', () => {
  it('both lists by default', () => {
    const c = BUILDERS.Y6(S(), mi, x);
    expect(items(c, 0).map((i) => i.label)).toEqual(reviewList(mi, TODAY, 30).noRate.map((r) => r.yarn.name));
    expect(items(c, 1).map((i) => i.label)).toEqual(['20D Nylon', '50D TPM 2200 S/Z']);
    expect(blocks(BUILDERS.Y6(S({ which: 'not_used' }), mi, x), 'list').length).toBe(1);
  });
});

describe('Y7 yarn details', () => {
  it('count, costing denier and Ne', () => {
    const c = BUILDERS.Y7(S({ yarn: Yn.y_fdy75 }), mi, x);
    expect(kvRow(c, 'Count').value).toBe(yarnCountLabel(Yn.y_fdy75, mi));
    expect(kvRow(c, 'Costing denier').value).toBe(fmt.n(yarnDenier(Yn.y_fdy75, mi), 1));
    expect(kvRow(c, 'Ne').value).toBe(`≈${fmt.n(NE_TO_DENIER / 75, 1)}`);
    const ne = BUILDERS.Y7(S({ yarn: Yn.y_vis30 }), mi, x);
    expect(kvRow(ne, 'Ne').value).toBe('30');
    const tpm = BUILDERS.Y7(S({ yarn: Yn.y_tpm60 }), mi, x);
    expect(kvRow(tpm, 'Base yarn').value).toBe('60D Polyester FDY');
    expect(kvRow(tpm, 'TPM').value).toBe('2,400');
  });
});

describe('Y8 TPM yarns of a base yarn', () => {
  it('TPM, twist, delta and rate; old-rate line for the base', () => {
    const c = BUILDERS.Y8(S({ yarn: Yn.y_fdy60 }), mi, x);
    expect(blocks(c, 'table')[0].rows).toEqual([['60D Polyester FDY 2400 TPM S/Z', '2,400', 'S/Z', fmt.rate(tpmDelta(Yn.y_tpm60)), fmt.rate(yarnRate(Yn.y_tpm60, mi).rate)]]);
    expect(c.notes.join(' ')).toMatch(/Uses a yarn rate to review: 60D Polyester FDY/);
    expect(blocks(BUILDERS.Y8(S({ yarn: Yn.y_ny40 }), mi, x), 'message')[0].text).toBe('No TPM yarns are made from 40D Nylon.');
  });
});

describe('Y9 TFO output of a TPM yarn', () => {
  it('kg per spindle, side and machine from the stored speed', () => {
    const c = BUILDERS.Y9(S({ yarn: Yn.y_tpm75 }), mi, x);
    const u = mi.unitsById.u_2;
    const type = mi.tfoTypesByUnit.u_2[0];
    const sp = mi.speedsByUnit.u_2.find((r) => r.tfo_type_id === type.id && r.yarn_id === 'y_tpm75');
    const q = tfoOutput(sp.rpm, Yn.y_tpm75.tpm, tfoEff(sp, type, u), yarnDenier(Yn.y_tpm75, mi));
    expect(blocks(c, 'table')[0].rows[0]).toEqual([`Unit 2 · ${type.name}`, '18,000', '90%', fmt.n(q, 3), fmt.n(q * spindlesPerSide(type), 1), fmt.n(q * spindlesPerSide(type) * 2, 1)]);
    expect(c.notes).toContain('RPM as stored (already × 2).');
  });
  it('a base yarn names its TPM yarns; no speed', () => {
    expect(blocks(BUILDERS.Y9(S({ yarn: Yn.y_fdy75 }), mi, x), 'message')[0].text).toBe('75D Polyester FDY is a base yarn. Its TPM yarns: 75D Polyester FDY 2000 TPM S/Z.');
    expect(blocks(BUILDERS.Y9(S({ yarn: Yn.y_tpm50 }), mi, x), 'table')[0].rows[0][1]).toBe('No speed');
  });
});

describe('Y10 yarns of a count', () => {
  it('the matcher\'s list', () => {
    const c = BUILDERS.Y10(S({ words: '30s' }), mi, x);
    expect(items(c).map((i) => [i.label, i.sub])).toEqual(matchYarn('30s', Object.values(Yn), '', []).options.map((o) => [o.yarn.name, o.why]));
    expect(blocks(BUILDERS.Y10(S({ words: 'viscose' }), mi, x), 'message')[0].text).toBe('Give a count, like 60s or 75D.');
  });
});
