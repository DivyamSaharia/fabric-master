// 1.40.0: Spindle requirement section (matrix of loom width per make × TFO type, warp and weft) and its removals.
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/preact';
import { App } from './app.jsx';
import { sampleTables } from './sampleData.js';
import { buildIndex, fabricCalc, spindleRequirement } from './calc.js';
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

// Georgette (TPM warp 60D 2400 and TPM weft 60D 2400) at Unit 2: a dobby and a plain Toyota 190 group (merged), a 280 group.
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
const unit = (idx) => idx.unitsById.u_2;

// the figure worked out from the raw master values, not through calc.js's helpers
function expected(idx, f, speedRpm, tpm, denier, effPct, side, widthCm) {
  const c = fabricCalc(f, idx);
  const rpm = widthCm >= 250 ? Number(f.loom_rpm_dp) : Number(f.loom_rpm);
  const panna = (c.rs * 2.54 * 2) <= widthCm + 1.27 ? 2 : 1; // two reed spaces fit (+0.5″ = 1.27 cm)
  const m = ((rpm * 1440 * (Number(idx.unitsById.u_2.loom_eff_pct) / 100)) / (c.ppi * 39.37)) * panna;
  const line = c.tpmLines.filter((x) => x.line.side === side);
  const kg = line.reduce((s, x) => s + (m * x.gpm) / 1000, 0);
  const perSpindle = (speedRpm / tpm) * 1440 * (effPct / 100) * (denier / 9000000);
  return kg / perSpindle;
}

describe('spindleRequirement', () => {
  it('merges dobby and plain of one make and width; one row per width; looms add up', () => {
    const idx = buildIndex(tables());
    const f = idx.fabricsById.f_geo;
    const r = spindleRequirement(fabricCalc(f, idx), f, unit(idx), idx);
    expect(r.rows.map((x) => [x.make, x.width, x.sheddings, x.looms])).toEqual([['Toyota', 190, ['Dobby', 'Plain'], 40], ['Toyota', 280, ['Plain'], 40]]);
  });

  it('works each cell out on its own, warp and weft, and matches a recompute from the master values', () => {
    const idx = buildIndex(tables());
    const f = idx.fabricsById.f_geo;
    const c = fabricCalc(f, idx);
    const r = spindleRequirement(c, f, unit(idx), idx);
    const row = r.rows[0];
    expect(row.cells.length).toBe(2);
    for (const cell of row.cells) {
      const sp = idx.speedsByUnit.u_2.find((s) => s.tfo_type_id === cell.type.id && s.yarn_id === 'y_tpm60');
      const eff = Number(sp.efficiency);
      for (const side of ['warp', 'weft']) {
        expect(cell[side].state).toBe('value');
        const den = c.tpmLines.find((x) => x.line.side === side).denier;
        expect(cell[side].value).toBeCloseTo(expected(idx, f, Number(sp.rpm), 2400, den, eff, side, 190), 9);
      }
      // warp + weft are separate cells: each equals its own kg ÷ kg per spindle (no total)
      expect(cell.total).toBeUndefined();
    }
  });

  it('YouTube 67 check chain: 76.05 kg ÷ (60.3 ÷ 252) = 318 and 40.11 ÷ (77.4 ÷ 252) = 131', () => {
    expect(Math.round(76.05 / (60.3 / 252))).toBe(318);
    expect(Math.round(40.11 / (77.4 / 252))).toBe(131);
    // 130/72 1300 TPM (135 D) on old machines at 18,000 (stored ×2), 80%: kg per side = 60.3
    const q = (18000 / 1300) * 1440 * 0.8 * (135 / 9000000) * 252;
    expect(q).toBeCloseTo(60.3, 1);
    // 150/48 TEX 1200 TPM (160 D) on new machines at 18,000, 80%: 77.4
    expect((18000 / 1200) * 1440 * 0.8 * (160 / 9000000) * 252).toBeCloseTo(77.4, 1);
  });

  it('a side with no TPM yarn is none; a missing speed is "speed" with the yarn to fix; 280 cm with no RPM has no cells', () => {
    const idx = buildIndex(tables((t) => {
      t.TfoSpeeds = t.TfoSpeeds.filter((s) => !(s.tfo_type_id === 'tt2' && s.yarn_id === 'y_tpm60'));
    }));
    const f = idx.fabricsById.f_geo;
    const r = spindleRequirement(fabricCalc(f, idx), f, unit(idx), idx);
    const [tt1, tt2] = [r.rows[0].cells.find((x) => x.type.id === 'tt1'), r.rows[0].cells.find((x) => x.type.id === 'tt2')];
    expect(tt1.warp.state).toBe('value');
    expect(tt2.warp).toMatchObject({ state: 'speed', speedYarn: 'y_tpm60' });
    expect(tt2.weft).toMatchObject({ state: 'speed', speedYarn: 'y_tpm60' });
    expect(r.rows[1].noRpm).toBe('loom_rpm_dp');
    expect(r.rows[1].cells).toEqual([]);
    // a fabric with TPM on the weft only: warp side is none
    const g = buildIndex(tables());
    const c = g.fabricsById.f_crepe;
    const rc = spindleRequirement(fabricCalc(c, g), c, unit(g), g);
    expect(rc.rows[0].cells[0].warp.state).toBe('none');
    expect(rc.rows[0].cells[0].weft.state).toBe('value');
  });

  it('a wide loom uses the double panna RPM (loom_rpm_dp) when it is set', () => {
    const idx = buildIndex(tables((t) => { t.Fabrics.find((x) => x.id === 'f_geo').loom_rpm_dp = 600; }));
    const f = idx.fabricsById.f_geo;
    const r = spindleRequirement(fabricCalc(f, idx), f, unit(idx), idx);
    expect(r.rows[1].noRpm).toBe(false);
    expect(r.rows[1].loom.rpm).toBe(600);
    expect(r.rows[1].cells[0].warp.state).toBe('value');
  });

  it('returns null for a unit with no TFO and for a fabric with no TPM yarn', () => {
    const idx = buildIndex(tables());
    const pv = idx.fabricsById.f_pv;
    expect(spindleRequirement(fabricCalc(pv, idx), pv, unit(idx), idx)).toBeNull();
    const f = idx.fabricsById.f_geo;
    expect(spindleRequirement(fabricCalc(f, idx), f, idx.unitsById.u_caj, idx)).toBeNull();
  });
});

async function open(hash, t) {
  if (t) localStorage.setItem('fm.demo.v1', JSON.stringify(t));
  window.location.hash = hash;
  await new Promise((r) => setTimeout(r, 20)); // jsdom fires hashchange a moment later
  render(<App />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
}

describe('the section on the fabric page', () => {
  it('sits on the Production tab under the looms; one column per TFO type, warp and weft apart, no total', async () => {
    await open('#/fabric/f_geo/production', tables());
    const sec = await waitFor(() => { const s = document.querySelector('#sec-spindles'); expect(s).toBeTruthy(); return s; });
    expect(sec.querySelector('h2').textContent).toBe('Spindles for one loom');
    expect(sec.textContent).toContain('shortage included, 252 spindles a side');
    const heads = [...sec.querySelectorAll('thead th')].map((x) => x.textContent);
    expect(heads).toEqual(['Loom', 'M/C 1–12', 'M/C 13–16']);
    const rows = [...sec.querySelectorAll('tbody tr')];
    expect(rows.length).toBe(2);
    expect(rows[0].querySelector('td').textContent).toBe('Toyota 190 cmDobby, Plain');
    expect([...rows[0].querySelectorAll('.ln')].map((x) => x.textContent.replace(/[\d,]+/, 'N'))).toEqual(['Nwarp', 'Nweft', 'Nwarp', 'Nweft']);
    // the cells are the calculation's own figures
    const idx = buildIndex(tables()), geo = idx.fabricsById.f_geo;
    const want = spindleRequirement(fabricCalc(geo, idx), geo, unit(idx), idx).rows[0].cells.flatMap((c) => [c.warp.value, c.weft.value]).map((v) => Math.round(v).toLocaleString('en-IN'));
    expect([...rows[0].querySelectorAll('.ln')].map((x) => x.childNodes[0].textContent)).toEqual(want);
    // no RPM on 280 cm: one line with the link, which sets it on the spot
    expect(rows[1].querySelectorAll('td').length).toBe(2);
    fireEvent.click(within(rows[1]).getByRole('button', { name: /Set the 280 cm RPM/ }));
    await screen.findByRole('dialog', { name: 'RPM on 280 cm looms' });
    expect(location.hash).toBe('#/fabric/f_geo/production');
  });

  it('shows "Set speed" in that TFO type only', async () => {
    const t = tables((x) => { x.TfoSpeeds = x.TfoSpeeds.filter((s) => !(s.tfo_type_id === 'tt2' && s.yarn_id === 'y_tpm60')); });
    await open('#/fabric/f_geo/production', t);
    await waitFor(() => expect(document.querySelector('#sec-spindles')).toBeTruthy());
    const cells = [...document.querySelectorAll('#sec-spindles tbody tr:first-child .ln')];
    expect(cells.map((c) => (c.querySelector('button') ? 'link' : 'num'))).toEqual(['num', 'num', 'link', 'link']);
    fireEvent.click(cells[2].querySelector('button'));
    const sheet = await screen.findByRole('dialog', { name: 'Add speed' });
    expect([within(sheet).getByLabelText('TPM yarn').value, within(sheet).getByLabelText('TFO type').value]).toEqual(['y_tpm60', 'tt2']);
  });

  it('the units on Overview and the TFO list carry no spindles per loom; profit for each spindle stays', async () => {
    await open('#/fabric/f_geo', tables());
    await screen.findByText('What each unit earns');
    expect(document.querySelector('#sec-units').textContent).not.toMatch(/spindle/i);
    cleanup();
    await open('#/fabric/f_geo/production');
    await screen.findByText('What one TFO side twists a day');
    expect(document.querySelector('#sec-spindles').textContent).toMatch(/Profit per pick for each spindle: [+−]?₹0\.\d+, [\d,]+ spindles on /);
  });

  it('phone and laptop show the same table', async () => {
    const real = window.matchMedia;
    const read = async () => { await open('#/fabric/f_geo/production', tables()); await waitFor(() => expect(document.querySelector('#sec-spindles')).toBeTruthy()); return document.querySelector('#sec-spindles table').textContent; };
    const phone = await read();
    cleanup();
    window.matchMedia = (q) => ({ matches: !/max-width/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
    try {
      expect(await read()).toBe(phone);
    } finally {
      window.matchMedia = real;
    }
  });

  it('is absent for a fabric with no TPM yarn', async () => {
    await open('#/fabric/f_pv/production', tables());
    await screen.findByText(/^For one loom at/);
    expect(document.querySelector('#sec-spindles')).toBeNull();
  });
});

// 1.40.1: the "spindles per side" figure follows the unit's TFO types, not the first type alone.
describe('spindles per side when the TFO types differ (1.40.1)', () => {
  const differ = () => tables((t) => { t.TfoTypes = t.TfoTypes.map((x) => (x.id === 'tt2' ? { ...x, spindles_per_side: 256 } : x)); });

  it('calc: one shared figure gives perSide; two figures give perSide null and each tile keeps its own; a blank type defaults to 252', () => {
    const same = buildIndex(tables());
    expect(spindleRequirement(fabricCalc(same.fabricsById.f_geo, same), same.fabricsById.f_geo, unit(same), same).perSide).toBe(252);
    const idx = buildIndex(differ());
    const f = idx.fabricsById.f_geo;
    const r = spindleRequirement(fabricCalc(f, idx), f, unit(idx), idx);
    expect(r.perSide).toBeNull();
    expect(r.tiles.map((t) => [t.type.id, t.perSide])).toEqual([['tt1', 252], ['tt2', 256]]);
    // the 256 type's cells divide by 256: same kg per side ÷ 256 spindles means more spindles per loom for the same yarn
    const cell = (id) => r.rows[0].cells.find((x) => x.type.id === id).warp.value;
    const sp = (id) => idx.speedsByUnit.u_2.find((s) => s.tfo_type_id === id && s.yarn_id === 'y_tpm60');
    const den = fabricCalc(f, idx).tpmLines.find((x) => x.line.side === 'warp').denier;
    // `expected` is per spindle, so it does not depend on spindles per side: both cells must match it
    expect(cell('tt2')).toBeCloseTo(expected(idx, f, Number(sp('tt2').rpm), 2400, den, Number(sp('tt2').efficiency), 'warp', 190), 9);
    expect(cell('tt1')).toBeCloseTo(expected(idx, f, Number(sp('tt1').rpm), 2400, den, Number(sp('tt1').efficiency), 'warp', 190), 9);
    // and the tt2 cell is not what a 252 divisor would give
    const r252 = spindleRequirement(fabricCalc(same.fabricsById.f_geo, same), same.fabricsById.f_geo, unit(same), same);
    expect(r.tiles[1].yarns[0].kgPerSide / 256).toBeCloseTo(r252.tiles[1].yarns[0].kgPerSide / 252, 12);
    expect(r.tiles[1].yarns[0].kgPerSide).toBeCloseTo(r252.tiles[1].yarns[0].kgPerSide * 256 / 252, 9);
    const blank = buildIndex(tables((t) => { t.TfoTypes = t.TfoTypes.map((x) => ({ ...x, spindles_per_side: '' })); }));
    expect(spindleRequirement(fabricCalc(blank.fabricsById.f_geo, blank), blank.fabricsById.f_geo, unit(blank), blank).perSide).toBe(252);
  });

  it("page: the figure moves from the note into each type's column header", async () => {
    await open('#/fabric/f_geo/production', differ());
    const sec = await waitFor(() => { const s = document.querySelector('#sec-spindles'); expect(s).toBeTruthy(); return s; });
    expect(sec.querySelector('.note').textContent).not.toMatch(/spindles a side/);
    expect([...sec.querySelectorAll('thead th')].slice(1).map((x) => x.textContent)).toEqual(['M/C 1–12252 a side', 'M/C 13–16256 a side']);
  });

  it('page: with one shared figure the note has it and the column headers stay plain', async () => {
    await open('#/fabric/f_geo/production', tables());
    const sec = await waitFor(() => { const s = document.querySelector('#sec-spindles'); expect(s).toBeTruthy(); return s; });
    expect(sec.querySelector('.note').textContent).toMatch(/252 spindles a side/);
    expect(sec.querySelector('thead th small')).toBeNull();
  });
});
