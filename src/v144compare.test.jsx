// 1.44.0 Compare: a TFO type per fabric for warp and for weft, Total spindles and Total per side realisation
// (spindleCompareSides), the address keeping the choices, and the Chatbot's C2 card showing the same totals.
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/preact';
import { App } from './app.jsx';
import { sampleTables } from './sampleData.js';
import { buildIndex, fabricCalc, loomRealisationForUnit, spindleCompare, spindleCompareSides, totalSpindlesShown } from './calc.js';
import { compareState, sideTypeId } from './screens/compare.jsx';
import { comparePath } from './screens/fabrics.jsx';
import { parse } from './router.js';
import { resetListState } from './listState.js';
import { tablesB } from './chat/questions/cards.b.fixture.js';
import { cardOf, sideRow } from './chat/questions/cards.a.helpers.js';

beforeAll(() => {
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
});
beforeEach(() => {
  cleanup();
  localStorage.clear();
  resetListState();
});

// As in v141: a merged Toyota 190 group (dobby + plain) and a plain 280 group. tt2 gets 240 spindles per side so the
// two types differ in sides as well as speed.
function tables(mod) {
  const t = sampleTables();
  t.LoomGroups = [
    { id: 'lg1', unit_id: 'u_2', make: 'Toyota', reed_width_cm: 190, shedding: 'Dobby', looms: 24 },
    { id: 'lg1b', unit_id: 'u_2', make: 'Toyota', reed_width_cm: 190, shedding: 'Plain', looms: 16 },
    { id: 'lg2', unit_id: 'u_2', make: 'Toyota', reed_width_cm: 280, shedding: 'Plain', looms: 40 },
  ];
  t.TfoTypes.find((x) => x.id === 'tt2').spindles_per_side = 240;
  if (mod) mod(t);
  return t;
}
const u2 = (idx) => idx.unitsById.u_2;
const both = (idx, id, warpTypeId, weftTypeId, width = 190) => {
  const f = idx.fabricsById[id];
  return spindleCompareSides(fabricCalc(f, idx), f, u2(idx), idx, { width, warpTypeId, weftTypeId });
};
const one = (idx, id, typeId, width = 190) => {
  const f = idx.fabricsById[id];
  return spindleCompare(fabricCalc(f, idx), f, u2(idx), idx, { width, typeId });
};
const loomReal = (idx, id, width = 190) => {
  const f = idx.fabricsById[id];
  return loomRealisationForUnit(fabricCalc(f, idx), f, u2(idx), idx).find((x) => x.width === width).value;
};

describe('spindleCompareSides', () => {
  it('a side\'s own type changes only that side; same type on both = spindleCompare', () => {
    const idx = buildIndex(tables());
    const a = one(idx, 'f_geo', 'tt1');
    const b = one(idx, 'f_geo', 'tt2');
    const mix = both(idx, 'f_geo', 'tt1', 'tt2');
    expect(mix.state).toBe('ok');
    expect(mix.spindles.warp.value).toBeCloseTo(a.spindles.warp.value, 12);
    expect(mix.spindles.weft.value).toBeCloseTo(b.spindles.weft.value, 12);
    expect(mix.sideReal.warp.value).toBeCloseTo(a.sideReal.warp.value, 12);
    expect(mix.sideReal.weft.value).toBeCloseTo(b.sideReal.weft.value, 12);
    expect([mix.warpType.id, mix.weftType.id, mix.perSides.warp, mix.perSides.weft]).toEqual(['tt1', 'tt2', 252, 240]);
    expect(b.spindles.weft.value).not.toBeCloseTo(a.spindles.weft.value, 3);
    const same = both(idx, 'f_geo', 'tt1', 'tt1');
    expect(same.spindles.warp.value).toBe(a.spindles.warp.value);
    expect(same.sideReal.weft.value).toBe(a.sideReal.weft.value);
  });

  it('totals: spindles = warp + weft (each on its type); per side = loom realisation ÷ total sides = weighted average by sides', () => {
    const idx = buildIndex(tables());
    const r = both(idx, 'f_geo', 'tt1', 'tt2');
    const w = r.spindles.warp.value, f = r.spindles.weft.value;
    expect(r.total.spindles.value).toBeCloseTo(w + f, 12);
    expect(totalSpindlesShown(r.total.spindles, 1)).toBe(Math.round(w) + Math.round(f));
    expect(totalSpindlesShown(r.total.spindles, 40)).toBe(Math.round(w * 40) + Math.round(f * 40));
    const sides = w / 252 + f / 240; // unrounded spindles
    const lr = loomReal(idx, 'f_geo');
    expect(r.total.perSide.value).toBeCloseTo(lr / sides, 6);
    const sw = w / 252, sf = f / 240;
    expect(r.total.perSide.value).toBeCloseTo((r.sideReal.warp.value * sw + r.sideReal.weft.value * sf) / (sw + sf), 6);
    // the owner's own form, with one spindles-per-side figure: loom realisation ÷ total spindles × spindles per side
    const one252 = both(idx, 'f_geo', 'tt1', 'tt1');
    expect(one252.total.perSide.value).toBeCloseTo((lr / one252.total.spindles.value) * 252, 6);
    // it lies between the two sides' figures, and does not depend on the loom width
    const lo = Math.min(r.sideReal.warp.value, r.sideReal.weft.value), hi = Math.max(r.sideReal.warp.value, r.sideReal.weft.value);
    expect(r.total.perSide.value).toBeGreaterThan(lo);
    expect(r.total.perSide.value).toBeLessThan(hi);
    const wide = buildIndex(tables((t) => { t.Fabrics.find((x) => x.id === 'f_geo').loom_rpm_dp = 650; }));
    const w280 = both(wide, 'f_geo', 'tt1', 'tt2', 280);
    expect(w280.total.perSide.value).toBeCloseTo(r.total.perSide.value, 9);
    expect(w280.total.perSide.value).toBeCloseTo(loomReal(wide, 'f_geo', 280) / (w280.spindles.warp.value / 252 + w280.spindles.weft.value / 240), 6);
  });

  it('check value (an identity on the owner\'s figures, not live data): 318 @ ₹5,798 + 131 @ ₹7,445, 252 a side → 449, ≈ ₹6,278', () => {
    const sw = 318 / 252, sf = 131 / 252;
    expect(318 + 131).toBe(449);
    // with the rounded spindles and rupees as shown it is ₹6,278.6; ≈ ₹6,278 on the unrounded figures
    expect(Math.abs((5798 * sw + 7445 * sf) / (sw + sf) - 6278)).toBeLessThan(1);
  });

  it('one TPM side: total spindles = that side, total per side realisation = that side\'s; the other side\'s type is ignored', () => {
    const idx = buildIndex(tables());
    for (const [wt, ft] of [['tt1', 'tt1'], ['tt2', 'tt1'], ['tt1', 'tt2']]) {
      const r = both(idx, 'f_crepe', wt, ft);
      expect(r.spindles.warp.state).toBe('none');
      expect(r.total.spindles.value).toBeCloseTo(r.spindles.weft.value, 12);
      expect(r.total.perSide.value).toBeCloseTo(r.sideReal.weft.value, 9);
      expect(r.sideReal.weft.value).toBeCloseTo(one(idx, 'f_crepe', ft).sideReal.weft.value, 12);
    }
  });

  it('gaps: a missing speed on one side makes both totals "Set speed" on that side\'s type; no RPM keeps the per side total; no price → norealisation', () => {
    const idx = buildIndex(tables((t) => { t.TfoSpeeds = t.TfoSpeeds.filter((s) => !(s.tfo_type_id === 'tt2' && s.yarn_id === 'y_tpm60')); }));
    const r = both(idx, 'f_geo', 'tt1', 'tt2');
    expect(r.spindles.warp.state).toBe('value');
    expect(r.spindles.weft).toMatchObject({ state: 'speed', speedYarn: 'y_tpm60', typeId: 'tt2' });
    expect(r.total.spindles).toMatchObject({ state: 'speed', speedYarn: 'y_tpm60', typeId: 'tt2' });
    expect(r.total.perSide).toMatchObject({ state: 'speed', speedYarn: 'y_tpm60', typeId: 'tt2' });
    expect(both(idx, 'f_geo', 'tt1', 'tt1').total.perSide.state).toBe('value');
    const norpm = both(idx, 'f_geo', 'tt1', 'tt1', 280);
    expect(norpm).toMatchObject({ state: 'norpm', rpmField: 'loom_rpm_dp' });
    expect(norpm.total.spindles).toBeNull();
    expect(norpm.total.perSide.state).toBe('value');
    const np = buildIndex(tables((t) => { t.Fabrics.find((x) => x.id === 'f_geo').price = ''; }));
    expect(both(np, 'f_geo', 'tt1', 'tt2').total.perSide.state).toBe('norealisation');
    expect(both(np, 'f_pv', 'tt1', 'tt2').state).toBe('notpm');
  });
});

describe('the address', () => {
  it('wt / ft round-trip; stale fabric or type ids are dropped; an old address has no own types and the same figures', () => {
    const p = comparePath({ f: 'f_geo,f_crepe', unit: 'u_2', width: '190', type: 'tt1', looms: 1, wt: { f_geo: 'tt2' }, ft: { f_crepe: 'tt2' } });
    expect(p).toBe('/fabrics/compare?f=f_geo%2Cf_crepe&unit=u_2&width=190&type=tt1&wt=f_geo%3Att2&ft=f_crepe%3Att2');
    const idx = buildIndex(tables());
    const s = compareState(parse(`#${p}`).query, idx);
    expect([s.warpTypes, s.weftTypes]).toEqual([{ f_geo: 'tt2' }, { f_crepe: 'tt2' }]);
    expect([sideTypeId(s, 'f_geo', 'warp'), sideTypeId(s, 'f_geo', 'weft'), sideTypeId(s, 'f_crepe', 'weft')]).toEqual(['tt2', 'tt1', 'tt2']);
    const bad = compareState({ f: 'f_geo', unit: 'u_2', type: 'tt1', wt: 'f_geo:nope,f_crepe:tt2,junk', ft: 'f_geo:tt2' }, idx);
    expect([bad.warpTypes, bad.weftTypes]).toEqual([{}, { f_geo: 'tt2' }]);
    const old = compareState(parse('#/fabrics/compare?f=f_geo&unit=u_2&width=190&type=tt2').query, idx);
    expect([old.warpTypes, old.weftTypes]).toEqual([{}, {}]);
    const r = both(idx, 'f_geo', sideTypeId(old, 'f_geo', 'warp'), sideTypeId(old, 'f_geo', 'weft'));
    expect(r.spindles.warp.value).toBe(one(idx, 'f_geo', 'tt2').spindles.warp.value);
    expect(comparePath({ f: 'f_geo', wt: {}, ft: '' })).toBe('/fabrics/compare?f=f_geo');
  });
});

async function open(hash, t) {
  if (t) localStorage.setItem('fm.demo.v1', JSON.stringify(t));
  window.location.hash = hash;
  await new Promise((r) => setTimeout(r, 20)); // jsdom fires hashchange a moment later
  render(<App />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  await screen.findByText('Compare spindles');
}
// 1.49.0 names the rows in plainer words; the labels below are the 1.44.0 ones
const NOW = { 'Warp TFO': 'Warp runs on', 'Weft TFO': 'Weft runs on', 'Total per side realisation': 'Earned per TFO side' };
const rowOf = (label) => [...document.querySelectorAll('.cmp tbody tr')].find((r) => r.querySelector('th').childNodes[0].textContent === (NOW[label] || label));
const texts = (label) => [...rowOf(label).querySelectorAll('td')].map((x) => x.textContent.trim());
const rs0 = (v) => `₹${Number(v).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
const int = (v) => Math.round(v).toLocaleString('en-IN');

describe('the screen', () => {
  it('own types: pickers per side ("no TPM" with no TPM yarn), totals from them, address updated; the default keeps own choices', async () => {
    const t = tables();
    await open('#/fabrics/compare?f=f_geo,f_crepe&unit=u_2&width=190&type=tt1&wt=f_geo%3Att2', t);
    const idx = buildIndex(t);
    let geo = both(idx, 'f_geo', 'tt2', 'tt1');
    const crepe = both(idx, 'f_crepe', 'tt1', 'tt1');
    expect(screen.getByLabelText(/Warp TFO for Georgette/).value).toBe('tt2');
    expect(screen.getByLabelText(/Weft TFO for Georgette/).value).toBe('tt1');
    expect(screen.queryByLabelText(/Warp TFO for Poly Crepe/)).toBeNull();
    expect(texts('Warp TFO')[1]).toBe('no TPM');
    expect(texts('Warp spindles')[0]).toBe(int(geo.spindles.warp.value));
    expect(texts('Total spindles')).toEqual([int(Math.round(geo.spindles.warp.value) + Math.round(geo.spindles.weft.value)), int(crepe.spindles.weft.value)]);
    expect(texts('Total per side realisation')).toEqual([`${rs0(geo.total.perSide.value)}`, `${rs0(crepe.sideReal.weft.value)}`]);
    expect(rowOf('Total per side realisation').querySelector('th').textContent).toContain('loom realisation ÷ sides');
    // weft of Georgette onto tt2
    fireEvent.change(screen.getByLabelText(/Weft TFO for Georgette/), { target: { value: 'tt2' } });
    await waitFor(() => expect(location.hash).toBe('#/fabrics/compare?f=f_geo%2Cf_crepe&unit=u_2&width=190&type=tt1&wt=f_geo%3Att2&ft=f_geo%3Att2'));
    geo = both(idx, 'f_geo', 'tt2', 'tt2');
    await waitFor(() => expect(texts('Weft spindles')[0]).toBe(int(geo.spindles.weft.value)));
    // the screen's type changes the others; Georgette keeps tt2 on both sides
    fireEvent.change(screen.getByLabelText('TFO type'), { target: { value: 'tt2' } });
    await waitFor(() => expect(location.hash).toContain('type=tt2&wt=f_geo%3Att2&ft=f_geo%3Att2'));
    fireEvent.change(screen.getByLabelText('TFO type'), { target: { value: 'tt1' } });
    await waitFor(() => expect(location.hash).toContain('type=tt1&wt=f_geo%3Att2&ft=f_geo%3Att2'));
    expect(screen.getByLabelText(/Weft TFO for Georgette/).value).toBe('tt2');
    // picking the screen's type again drops the own choice; ✕ drops a fabric's own choices
    fireEvent.change(screen.getByLabelText(/Weft TFO for Georgette/), { target: { value: 'tt1' } });
    await waitFor(() => expect(location.hash).toBe('#/fabrics/compare?f=f_geo%2Cf_crepe&unit=u_2&width=190&type=tt1&wt=f_geo%3Att2'));
    fireEvent.click(screen.getByRole('button', { name: /Remove Georgette/ }));
    await waitFor(() => expect(location.hash).toBe('#/fabrics/compare?f=f_crepe&unit=u_2&width=190&type=tt1'));
  });

  it('Looms multiplies Total spindles but not Total per side realisation; a missing speed links to that side\'s type', async () => {
    const t = tables((x) => { x.TfoSpeeds = x.TfoSpeeds.filter((s) => !(s.tfo_type_id === 'tt2' && s.yarn_id === 'y_tpm60')); });
    await open('#/fabrics/compare?f=f_geo,f_crepe&unit=u_2&width=190&type=tt1&looms=40', t);
    const idx = buildIndex(t);
    const geo = both(idx, 'f_geo', 'tt1', 'tt1');
    expect(texts('Total spindles')[0]).toBe(int(Math.round(geo.spindles.warp.value * 40) + Math.round(geo.spindles.weft.value * 40)));
    expect(texts('Total per side realisation')[0]).toBe(`${rs0(geo.total.perSide.value)}`);
    fireEvent.change(screen.getByLabelText(/Weft TFO for Georgette/), { target: { value: 'tt2' } });
    await waitFor(() => expect(rowOf('Total per side realisation').querySelector('td button')).not.toBeNull());
    expect(texts('Total spindles')[0]).toContain('Set speed');
    fireEvent.click(rowOf('Total per side realisation').querySelector('td button'));
    const sheet = await screen.findByRole('dialog', { name: 'Add speed' });
    expect(within(sheet).getByLabelText('TFO type').value).toBe('tt2');
  });

  it('no double panna RPM: one link across the three spindle rows; the per side total still shows', async () => {
    const t = tables();
    await open('#/fabrics/compare?f=f_geo&unit=u_2&width=280&type=tt1', t);
    const span = rowOf('Warp spindles').querySelector('td[rowspan="3"]');
    expect(span.textContent).toContain('Set 280 cm RPM');
    expect(rowOf('Total spindles').querySelectorAll('td').length).toBe(0);
    expect(texts('Total per side realisation')[0]).toBe(`${rs0(both(buildIndex(t), 'f_geo', 'tt1', 'tt1', 280).total.perSide.value)}`);
  });
});

describe('Chatbot C2 card', () => {
  it('has the two total rows, equal to the Compare screen its link opens', async () => {
    const c = cardOf('C2', { fabrics: ['Poly Crepe', 'Georgette'] });
    const tb = tablesB();
    const i = buildIndex(tb);
    const f = i.fabricsById.f_geo;
    const r = spindleCompareSides(fabricCalc(f, i), f, i.unitsById.u_2, i, { width: 190, make: 'Toyota', warpTypeId: 'tt1', weftTypeId: 'tt1' });
    expect(sideRow(c, 'Total spindles').values[1]).toBe(int(totalSpindlesShown(r.total.spindles, 1)));
    expect(sideRow(c, 'Total per side realisation').values[1]).toBe(`${rs0(r.total.perSide.value)} / side / day`);
    expect(c.blocks[0].rows.map((x) => x.label).filter((l) => l.startsWith('Per side realisation'))).toEqual([]); // 1.44.1
    const card = { spin: sideRow(c, 'Total spindles').values, per: sideRow(c, 'Total per side realisation').values };
    const to = c.links.find((l) => l.label === 'Open Compare').to;
    await open(`#${to}`, tb);
    expect(texts('Total spindles')).toEqual(card.spin);
    expect(texts('Total per side realisation')).toEqual(card.per.map((x) => x.replace(' / side / day', '')));
  });
});
