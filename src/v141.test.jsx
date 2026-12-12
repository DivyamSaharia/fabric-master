// 1.41.0: the Compare screen (several fabrics side by side for one unit × loom width × TFO type).
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/preact';
import { App } from './app.jsx';
import { sampleTables } from './sampleData.js';
import { buildIndex, compareStart, compareWidths, fabricCalc, loomRealisationForUnit, realisationPerTpmKg, spindleCompare, spindleRequirement } from './calc.js';
import { compareState } from './screens/compare.jsx';
import { comparePath } from './screens/fabrics.jsx';
import { parse } from './router.js';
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

// Same loom groups as the 1.40.0 tests: a dobby and a plain Toyota 190 group (merged) and a plain 280 group.
function tables(mod) {
  const t = sampleTables();
  t.LoomGroups = [
    { id: 'lg1', unit_id: 'u_2', make: 'Toyota', reed_width_cm: 190, shedding: 'Dobby', looms: 24 },
    { id: 'lg1b', unit_id: 'u_2', make: 'Toyota', reed_width_cm: 190, shedding: 'Plain', looms: 16 },
    { id: 'lg2', unit_id: 'u_2', make: 'Toyota', reed_width_cm: 280, shedding: 'Plain', looms: 40 },
  ];
  if (mod) mod(t);
  return t;
}
const u2 = (idx) => idx.unitsById.u_2;
const cmp = (idx, id, width, typeId) => {
  const f = idx.fabricsById[id];
  return spindleCompare(fabricCalc(f, idx), f, u2(idx), idx, { width, typeId });
};

describe('calc', () => {
  it('compareWidths: one entry per make × width, looms added, narrowest first; the key is the width', () => {
    const idx = buildIndex(tables());
    expect(compareWidths(u2(idx), idx).map((w) => [w.key, w.make, w.sheddings, w.looms])).toEqual([['190', 'Toyota', ['Dobby', 'Plain'], 40], ['280', 'Toyota', ['Plain'], 40]]);
    // two makes on one width: the key carries the make
    const two = buildIndex(tables((t) => t.LoomGroups.push({ id: 'lg9', unit_id: 'u_2', make: 'Picanol', reed_width_cm: 190, shedding: 'Plain', looms: 6 })));
    expect(compareWidths(u2(two), two).map((w) => w.key)).toEqual(['190-Picanol', '190-Toyota', '280']);
  });

  it('realisation per kg of TPM yarn = realisation per pick with VATAV × PPI ÷ kg of TPM yarn per metre (warp and weft together)', () => {
    const idx = buildIndex(tables());
    const c = fabricCalc(idx.fabricsById.f_geo, idx);
    // recompute from the master values: 7,200 ends and 96 × 60 picks of 60 D, 3% shortage each side
    const warpGpm = (7200 * 60) / 9000 * 1.03;
    const weftGpm = (96 * 60 * 60) / 9000 * 1.03;
    expect(c.tpmLines.length).toBe(2);
    expect(realisationPerTpmKg(c)).toBeCloseTo((c.realisationNetPerPick * 96) / ((warpGpm + weftGpm) / 1000), 9);
    // no TPM yarn, or no realisation: null
    const pv = fabricCalc(idx.fabricsById.f_pv, idx);
    expect(realisationPerTpmKg(pv)).toBeNull();
    const noPrice = buildIndex(tables((t) => { t.Fabrics.find((x) => x.id === 'f_geo').price = ''; }));
    expect(realisationPerTpmKg(fabricCalc(noPrice.fabricsById.f_geo, noPrice))).toBeNull();
  });

  it('spindles are the fabric page matrix figures; per side realisation = per kg × kg one side twists, and with one TPM yarn equals loom realisation ÷ sides one loom needs', () => {
    const idx = buildIndex(tables());
    for (const id of ['f_geo', 'f_crepe']) {
      const f = idx.fabricsById[id];
      const c = fabricCalc(f, idx);
      const req = spindleRequirement(c, f, u2(idx), idx);
      for (const tile of req.tiles) {
        const r = cmp(idx, id, 190, tile.type.id);
        expect(r.state).toBe('ok');
        const cell = req.rows[0].cells.find((x) => x.type.id === tile.type.id);
        expect(r.spindles.warp).toEqual(cell.warp);
        expect(r.spindles.weft).toEqual(cell.weft);
        for (const side of ['warp', 'weft']) {
          const y = c.tpmLines.find((x) => x.line.side === side);
          if (!y) { expect(r.sideReal[side].state).toBe('none'); continue; }
          const kgSide = tile.yarns.find((o) => o.yarn.id === y.yarn.id).kgPerSide;
          expect(r.sideReal[side].value).toBeCloseTo(realisationPerTpmKg(c) * kgSide, 6);
        }
      }
    }
    // f_crepe has one TPM yarn (weft): per side realisation × sides needed = loom realisation per day
    const f = idx.fabricsById.f_crepe;
    const c = fabricCalc(f, idx);
    const r = cmp(idx, 'f_crepe', 190, 'tt1');
    const loomReal = loomRealisationForUnit(c, f, u2(idx), idx).find((x) => x.width === 190).value;
    const sides = r.spindles.weft.value / r.perSide;
    expect(r.sideReal.weft.value * sides).toBeCloseTo(loomReal, 6);
    // and it does not depend on the loom: 280 cm with an RPM gives the same per side realisation
    const wide = buildIndex(tables((t) => { t.Fabrics.find((x) => x.id === 'f_crepe').loom_rpm_dp = 500; }));
    expect(cmp(wide, 'f_crepe', 280, 'tt1').sideReal.weft.value).toBeCloseTo(r.sideReal.weft.value, 9);
  });

  it('gaps: no double panna RPM → norpm (per side realisation still shown); missing speed → speed with the yarn; no price → norealisation', () => {
    const idx = buildIndex(tables((t) => { t.TfoSpeeds = t.TfoSpeeds.filter((s) => !(s.tfo_type_id === 'tt2' && s.yarn_id === 'y_tpm60')); }));
    const wide = cmp(idx, 'f_geo', 280, 'tt1');
    expect(wide).toMatchObject({ state: 'norpm', rpmField: 'loom_rpm_dp' });
    expect(wide.sideReal.warp.state).toBe('value');
    const ns = cmp(idx, 'f_geo', 190, 'tt2');
    expect(ns.spindles.warp).toMatchObject({ state: 'speed', speedYarn: 'y_tpm60' });
    expect(ns.sideReal.warp).toMatchObject({ state: 'speed', speedYarn: 'y_tpm60' });
    const np = buildIndex(tables((t) => { t.Fabrics.find((x) => x.id === 'f_geo').price = ''; }));
    const r = cmp(np, 'f_geo', 190, 'tt1');
    expect(r.state).toBe('ok');
    expect(r.realisationPerPick).toBeNull();
    expect(r.sideReal.warp.state).toBe('norealisation');
    // a fabric with no TPM yarn, and a dobby fabric on a width with plain looms only
    expect(cmp(np, 'f_pv', 190, 'tt1').state).toBe('notpm');
    const dob = buildIndex(tables((t) => { t.Fabrics.find((x) => x.id === 'f_geo').weave = 'Dobby'; }));
    expect(cmp(dob, 'f_geo', 280, 'tt1')).toMatchObject({ state: 'noloom', reason: 'Dobby fabric: no dobby looms of this width' });
  });

  it('compareStart: the unit, its first loom width with an RPM for the fabric, its first TFO type', () => {
    const idx = buildIndex(tables((t) => { t.Fabrics.find((x) => x.id === 'f_geo').loom_rpm = ''; t.Fabrics.find((x) => x.id === 'f_geo').loom_rpm_dp = 600; }));
    const f = idx.fabricsById.f_geo;
    expect(compareStart(fabricCalc(f, idx), f, u2(idx), idx)).toEqual({ unit: 'u_2', width: '280', type: 'tt1' });
    const all = buildIndex(tables());
    const g = all.fabricsById.f_geo;
    expect(compareStart(fabricCalc(g, all), g, u2(all), all)).toEqual({ unit: 'u_2', width: '190', type: 'tt1' });
  });

  it('the address round-trips; stale or repeated ids are dropped and choices fall back to the first', () => {
    const p = comparePath({ f: 'f_geo,f_crepe', unit: 'u_2', width: '280', type: 'tt2', looms: 40 });
    expect(p).toBe('/fabrics/compare?f=f_geo%2Cf_crepe&unit=u_2&width=280&type=tt2&looms=40');
    expect(comparePath({ f: 'f_geo', looms: 1 })).toBe('/fabrics/compare?f=f_geo');
    const idx = buildIndex(tables());
    const s = compareState(parse(`#${p}`).query, idx);
    expect([s.ids, s.unit.id, s.width.key, s.type.id, s.looms]).toEqual([['f_geo', 'f_crepe'], 'u_2', '280', 'tt2', 40]);
    const bad = compareState({ f: 'f_geo,nope,f_geo', unit: 'gone', width: '999', type: 'x', looms: '-3' }, idx);
    expect([bad.ids, bad.unit.id, bad.width.key, bad.type.id, bad.looms]).toEqual([['f_geo'], 'u_2', '190', 'tt1', 1]);
  });
});

async function open(hash, t) {
  if (t) localStorage.setItem('fm.demo.v1', JSON.stringify(t));
  window.location.hash = hash;
  render(<App />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
}
const colTexts = (row) => [...row.querySelectorAll('td')].map((x) => x.textContent.trim());
// 1.44.0 added the Warp TFO / Weft TFO picker rows and two total rows: the old rows are found by their label
const OLD_ROWS = ['Warp spindles', 'Weft spindles', 'Realisation per pick', 'Per side realisation · warp', 'Per side realisation · weft', 'Warp TPM yarn', 'Weft TPM yarn'];
const bodyRows = () => {
  const all = [...document.querySelectorAll('.cmp-table tbody tr')];
  return OLD_ROWS.map((l) => all.find((r) => r.querySelector('th .sr-name').textContent === l));
};

describe('the screen', () => {
  it('"Compare ›" on the fabric page unit card opens Compare with that fabric, unit, width and type', async () => {
    await open('#/fabric/f_geo', tables());
    await screen.findByText('Units · profit per pick');
    const card = document.querySelector('#sec-spindles .unit-head');
    fireEvent.click(within(card).getByRole('button', { name: /Compare/ }));
    await waitFor(() => expect(location.hash).toBe('#/fabrics/compare?f=f_geo&unit=u_2&width=190&type=tt1'));
    await screen.findByText('Compare spindle requirement');
  });

  it('shows one column per fabric with spindles, realisation per pick and per side realisation', async () => {
    const t = tables();
    await open('#/fabrics/compare?f=f_geo,f_crepe&unit=u_2&width=190&type=tt1', t);
    await screen.findByText('Compare spindle requirement');
    const idx = buildIndex(t);
    const geo = cmp(idx, 'f_geo', 190, 'tt1');
    const crepe = cmp(idx, 'f_crepe', 190, 'tt1');
    const heads = [...document.querySelectorAll('.cmp-table thead .cmp-name')].map((x) => x.textContent);
    expect(heads.length).toBe(2);
    expect([...document.querySelectorAll('.cmp-table tbody tr')].map((r) => r.querySelector('th .sr-name').textContent)).toEqual(['Warp TFO', 'Weft TFO', 'Warp spindles', 'Weft spindles', 'Total spindles', 'Realisation per pick', 'Per side realisation · warp', 'Per side realisation · weft', 'Total per side realisation', 'Warp TPM yarn', 'Weft TPM yarn']);
    const rows = bodyRows();
    const int = (v) => Math.round(v).toLocaleString('en-IN');
    expect(colTexts(rows[0])).toEqual([int(geo.spindles.warp.value), '—']);
    expect(colTexts(rows[1])).toEqual([int(geo.spindles.weft.value), int(crepe.spindles.weft.value)]);
    expect(colTexts(rows[2])[0]).toBe(`₹${geo.realisationPerPick.toFixed(3)}`);
    expect(colTexts(rows[3])[0]).toBe(`₹${Number(geo.sideReal.warp.value).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`);
    expect(colTexts(rows[4])[1]).toBe(`₹${Number(crepe.sideReal.weft.value).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`);
    expect(document.body.textContent).toContain('Per side realisation = realisation per kg of the fabric’s TPM yarn');
  });

  it('Looms multiplies the spindles only and goes into the address', async () => {
    const t = tables();
    await open('#/fabrics/compare?f=f_geo&unit=u_2&width=190&type=tt1&looms=40', t);
    await screen.findByText('Compare spindle requirement');
    const geo = cmp(buildIndex(t), 'f_geo', 190, 'tt1');
    const rows = bodyRows();
    expect(colTexts(rows[0])).toEqual([Math.round(geo.spindles.warp.value * 40).toLocaleString('en-IN')]);
    expect(rows[0].querySelector('th').textContent).toContain('for 40 looms per day');
    expect(colTexts(rows[2])[0]).toBe(`₹${geo.realisationPerPick.toFixed(3)}`);
    fireEvent.click(screen.getByRole('button', { name: 'One loom' }));
    await waitFor(() => expect(location.hash).toBe('#/fabrics/compare?f=f_geo&unit=u_2&width=190&type=tt1'));
  });

  it('gaps are links: double panna RPM across both spindle rows, Set speed in its cell; ✕ takes a fabric off', async () => {
    const t = tables((x) => { x.TfoSpeeds = x.TfoSpeeds.filter((s) => !(s.tfo_type_id === 'tt2' && s.yarn_id === 'y_tpm60')); });
    await open('#/fabrics/compare?f=f_geo,f_crepe&unit=u_2&width=280&type=tt1', t);
    await screen.findByText('Compare spindle requirement');
    let rows = bodyRows();
    const span = rows[0].querySelector('td[rowspan="3"]');
    expect(span.textContent).toContain('Set double panna RPM');
    fireEvent.click(screen.getByRole('button', { name: /Remove Poly Crepe/ }));
    await waitFor(() => expect(location.hash).toBe('#/fabrics/compare?f=f_geo&unit=u_2&width=280&type=tt1'));
    // switch to 190 and the type with no speed for the TPM yarn
    window.location.hash = '#/fabrics/compare?f=f_geo&unit=u_2&width=190&type=tt2';
    await waitFor(() => expect(bodyRows()[0].querySelector('td:not([rowspan]) .fix-link')).not.toBeNull());
    rows = bodyRows();
    expect(rows[0].querySelector('td[rowspan]')).toBeNull();
    fireEvent.click(rows[0].querySelector('.fix-link'));
    await waitFor(() => expect(location.hash).toBe('#/unit/u_2?speedYarn=y_tpm60&speedType=tt2'));
  });

  it('with no fabrics it asks to add one; the spindle button on Fabrics opens it', async () => {
    await open('#/fabrics', tables());
    fireEvent.click(await screen.findByRole('button', { name: 'Compare spindles' }));
    await waitFor(() => expect(location.hash).toBe('#/fabrics/compare'));
    await screen.findByText('Add fabrics to compare');
  });
});

