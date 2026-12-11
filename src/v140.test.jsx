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
  render(<App />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
}

describe('the section on the fabric page', () => {
  it('sits right after Units · profit per pick; table has warp and weft columns per TFO type and no total', async () => {
    await open('#/fabric/f_geo', tables());
    await screen.findByText('Units · profit per pick');
    const sections = [...document.querySelectorAll('section.section')];
    const i = sections.findIndex((s) => s.id === 'sec-units');
    expect(sections[i + 1].id).toBe('sec-spindles');
    const sec = sections[i + 1];
    expect(sec.querySelector('h2').textContent).toBe('Spindle requirement · per loom per day');
    expect(sec.textContent).toContain('252 spindles per side · shortage included');
    const heads = [...sec.querySelectorAll('thead th')].map((x) => x.textContent);
    expect(heads).toEqual(['Loom', 'M/C 1–12', 'M/C 13–16', 'Warp', 'Weft', 'Warp', 'Weft']);
    const rows = [...sec.querySelectorAll('tbody tr')];
    expect(rows.length).toBe(2);
    expect(rows[0].querySelector('th').textContent).toContain('Toyota 190 cm · Dobby, Plain');
    expect(rows[0].querySelector('th').textContent).toContain('40 looms · single panna · 700 RPM');
    expect(rows[0].querySelectorAll('td').length).toBe(4);
    // no RPM on 280 cm: one line with the link
    expect(rows[1].querySelectorAll('td').length).toBe(1);
    const link = within(rows[1]).getByRole('button', { name: /Set double panna RPM/ });
    fireEvent.click(link);
    await waitFor(() => expect(location.hash).toBe('#/fabric/f_geo/edit?focus=rpm_dp'));
    expect(sec.querySelector('.sreq-card')).toBeNull();
  });

  it('shows "Set speed ›" in that cell only', async () => {
    const t = tables((x) => { x.TfoSpeeds = x.TfoSpeeds.filter((s) => !(s.tfo_type_id === 'tt2' && s.yarn_id === 'y_tpm60')); });
    await open('#/fabric/f_geo', t);
    await screen.findByText('Units · profit per pick');
    const cells = [...document.querySelectorAll('#sec-spindles tbody tr:first-child td')];
    expect(cells.map((c) => (c.querySelector('.fix-link') ? 'link' : 'num'))).toEqual(['num', 'num', 'link', 'link']);
    fireEvent.click(cells[2].querySelector('.fix-link'));
    await waitFor(() => expect(location.hash).toBe('#/unit/u_2?speedYarn=y_tpm60&speedType=tt2'));
  });

  it('the TFO per side tiles and the unit cards no longer carry spindles', async () => {
    await open('#/fabric/f_geo', tables());
    await screen.findByText('Units · profit per pick');
    expect(document.body.textContent).not.toContain('Spindles one loom needs');
    expect(document.querySelector('.t-spin')).toBeNull();
    const units = document.querySelector('#sec-units');
    expect(units.querySelector('.spin-grid')).toBeNull();
    expect(units.textContent).not.toContain('Single panna');
    expect(units.textContent).not.toContain('Spindles are per loom');
    // spindle profitability stays
    expect(screen.getByText('Spindle profitability')).toBeTruthy();
  });

  it('on a phone each loom row is a card with the TFO types side by side', async () => {
    const real = window.matchMedia;
    window.matchMedia = (q) => ({ matches: /max-width: 520px/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
    try {
      await open('#/fabric/f_geo', tables());
      await screen.findByText('Units · profit per pick');
      const sec = document.querySelector('#sec-spindles');
      expect(sec.querySelector('table')).toBeNull();
      const cards = sec.querySelectorAll('.sreq-card');
      expect(cards.length).toBe(2);
      expect(cards[0].textContent).toContain('Toyota 190 cm · Dobby, Plain');
      expect(cards[0].querySelectorAll('.spin').length).toBe(2);
      expect(cards[1].textContent).toContain('Set double panna RPM');
    } finally {
      window.matchMedia = real;
    }
  });

  it('is absent for a fabric with no TPM yarn', async () => {
    await open('#/fabric/f_pv', tables());
    await screen.findByText('Units · profit per pick');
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

  it('page: the figure moves from the card header into each type\'s column header', async () => {
    await open('#/fabric/f_geo', differ());
    await screen.findByText('Units · profit per pick');
    const sec = document.querySelector('#sec-spindles');
    expect(sec.querySelector('.unit-head .row-sub').textContent).toBe('shortage included');
    const types = [...sec.querySelectorAll('thead .sr-type')].map((x) => x.textContent);
    expect(types).toEqual(['M/C 1–12252 spindles per side', 'M/C 13–16256 spindles per side']);
  });

  it('page: with one shared figure the header keeps it and the column headers stay plain', async () => {
    await open('#/fabric/f_geo', tables());
    await screen.findByText('Units · profit per pick');
    const sec = document.querySelector('#sec-spindles');
    expect(sec.querySelector('.unit-head .row-sub').textContent).toBe('252 spindles per side · shortage included');
    expect(sec.querySelector('thead .sr-type .sr-sub')).toBeNull();
  });
});
