// Which figures a fabric shows first (1.49.0). No new maths: calc.js works everything out, this only picks the unit.
import { loomRealisationForUnit, num, unitProfit } from './calc.js';
import { unitsOf } from './describe.js';

// "Unit 2" → "U2", "Chinese AJ" → "CA": for tight places only, always explained by the full name nearby.
export const shortUnit = (name) => {
  const w = String(name || '').trim().split(/\s+/);
  return w.length < 2 ? String(name || '') : w.map((x) => (/^\d/.test(x) ? x : x[0].toUpperCase())).join('');
};

// units: every unit the fabric is assigned to, with its profit and its loom realisation per loom width.
// main: the first of them that has a loom figure, else the first one. A fabric in no unit shows the first unit that has
// looms and an efficiency, marked assumed (as before 1.49.0): its loom figures show, but no profit. loom: main's first loom
// width with a figure. keep: the id of the unit already in view, so trying a rate or an RPM never moves to another unit.
export function fabricFigures(calc, fabric, idx, keep) {
  const at = (unit) => ({ unit, profit: unitProfit(calc, unit), looms: loomRealisationForUnit(calc, fabric, unit, idx) });
  const units = unitsOf(fabric.id, idx).map(at);
  let main = units.find((u) => u.unit.id === keep) || units.find((u) => u.looms.some((l) => l.value !== null)) || units[0] || null;
  let assumed = false;
  if (!main) {
    const u = Object.values(idx.unitsById).sort((a, b) => String(a.name).localeCompare(String(b.name)))
      .find((x) => num(x.loom_eff_pct) && (idx.loomGroupsByUnit[x.id] || []).length);
    if (u) { main = at(u); assumed = true; }
  }
  return { units, main, assumed, loom: main ? main.looms.find((l) => l.value !== null) || null : null };
}

// Where each rupee of the sale rate goes: [label, ₹ per sale metre, colour class]. null while a figure is missing.
export function rateParts(c) {
  const out = [['Yarn', c.rmPerSaleM, 'yarn'], ['Warping', c.warpJobPerSaleM, 'warp'], ['Finishing', c.finish === 'RFD' ? c.finishingCost : 0, 'fin'], ['VATAV', c.vatavAmount, 'vat'], ['Realisation', c.realisationNetPerM, 'real']];
  if (c.price === null) return null;
  return out.every(([, v]) => v !== null && v !== undefined) ? out.filter(([, v]) => Math.abs(v) > 0.004) : null;
}

// What a kg of the fabric's warp yarn costs: its warp yarns' rates, weighted by their weight in the warp (shortage in).
// null while a warp yarn has no rate, count or ends.
export function warpYarnRate(c) {
  const g = c.warp.reduce((a, l) => a + (l.gpm || 0), 0);
  return g > 0 && c.warp.every((l) => l.costPerM !== null && l.costPerM !== undefined) ? c.warp.reduce((a, l) => a + l.costPerM, 0) / (g / 1000) : null;
}
// The outside warping charge inside a ready warp rate (yarn and warping together), per kg of warp; kept to 3 decimals,
// as every charge is stored. null while either is missing; zero or less means there is no charge in it.
export const readyCharge = (ready, yarnRate) => (ready === null || yarnRate === null ? null : Math.round((ready - yarnRate) * 1000) / 1000);
