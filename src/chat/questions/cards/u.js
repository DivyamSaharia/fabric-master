// Chatbot questions U1–U7: units, looms, TFO and reeds (build spec 5.4). Pure builders (s, mi, x) → card | { ask }.
// Read only: units, loom groups, TFO types, speeds and reed stock are never written from here.
import { isTpm, num, truthy } from '../../../calc.js';
import { typeCapacity } from '../../../machines.js';
import { reedUse, tfoUnits } from '../../../planner.js';
import { stockByWidth } from '../../../reeds.js';
import { speedPath } from '../../../screens/fabrics.jsx';
import { T, card, kv, list, message, table } from '../model.js';
import { latestPlan, planUnit } from '../slots.js';
import { ask, info, unitChoice } from './_shared.js';
import { baseYarnText, speedUnits } from './y.js';

const unitTo = (u) => `/unit/${u.id}`;
const unitLink = (u) => ({ label: `Open ${u.name}`, to: unitTo(u) });
const byName = (a, b) => String(a.name).localeCompare(String(b.name), 'en', { numeric: true });
const low = (v) => String(v ?? '').trim().toLowerCase();
const hasTfo = (u, mi) => truthy(u.has_tfo) && (mi.tfoTypesByUnit[u.id] || []).length > 0;
const allUnits = (mi) => Object.values(mi.unitsById).sort(byName);
const needUnit = (mi, x) => unitChoice(allUnits(mi), x);

// ---------- U1 Unit settings ----------
function U1(s, mi, x) {
  let u = s.unit;
  if (!u) {
    const p = needUnit(mi, x);
    if (p.ask) return p;
    u = p.unit;
  }
  const tfo = truthy(u.has_tfo);
  return card('U1', {
    title: `Unit settings: ${u.name}`,
    blocks: [kv([
      { label: 'Type', value: u.type || '—' },
      { label: 'Cost per pick', value: T.pick(num(u.cost_per_pick)) },
      { label: 'Loom efficiency', value: T.pct(num(u.loom_eff_pct)) },
      { label: 'TFO division', value: tfo ? 'Yes' : 'No' },
      tfo ? { label: 'TFO default efficiency', value: T.pct(num(u.tfo_default_eff)) } : null,
    ])],
    links: [unitLink(u)],
  });
}

// ---------- U2 Looms of a unit ----------
function U2(s, mi) {
  const units = s.unit ? [s.unit] : allUnits(mi);
  const sh = low(s.shedding);
  const make = low(s.words);
  const rows = [];
  const byWidth = new Map();
  const byUnit = [];
  for (const u of units) {
    const groups = (mi.loomGroupsByUnit[u.id] || []).slice().sort((a, b) => (num(a.reed_width_cm) ?? 0) - (num(b.reed_width_cm) ?? 0) || String(a.shedding || '').localeCompare(String(b.shedding || '')));
    if (!groups.length) { rows.push([u.name, 'No loom groups entered yet.', '', '', '']); continue; }
    let n = 0;
    for (const g of groups) {
      const w = num(g.reed_width_cm);
      if (s.width !== null && s.width !== undefined && w !== s.width) continue;
      if (sh && low(g.shedding) !== sh) continue;
      if (make && !make.split(/\s+/).every((m) => low(g.make).includes(m))) continue;
      const looms = num(g.looms);
      rows.push([u.name, g.make || '—', w === null ? '—' : `${T.int(w)} cm`, g.shedding || '—', T.int(looms)]);
      byWidth.set(w, (byWidth.get(w) || 0) + (looms ?? 0));
      n += looms ?? 0;
    }
    byUnit.push([u.name, n]);
  }
  const looms = [...byWidth.values()].reduce((a, b) => a + b, 0);
  const filters = [s.width ? `${T.int(s.width)} cm` : '', sh ? sh : '', make ? `make "${s.words}"` : ''].filter(Boolean);
  const blocks = [];
  if (rows.length) blocks.push(table(['Unit', 'Make', 'Width', 'Shedding', 'Looms'], rows, { align: ['l', 'l', 'r', 'l', 'r'] }));
  else blocks.push(message('No loom group matches.'));
  if (byWidth.size) blocks.push(table(['Width', 'Looms'], [...byWidth.entries()].sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0)).map(([w, n]) => [w === null ? 'No width' : `${T.int(w)} cm`, T.int(n)]), { align: ['l', 'r'], total: ['Total', T.int(looms)], title: 'Looms per width' }));
  if (units.length > 1 && byUnit.some(([, n]) => n)) blocks.push(table(['Unit', 'Looms'], byUnit.map(([name, n]) => [name, T.int(n)]), { align: ['l', 'r'], total: ['Total', T.int(looms)], title: 'Looms per unit' }));
  return card('U2', {
    title: s.unit ? `Looms: ${s.unit.name}` : 'Looms',
    blocks,
    notes: [filters.length ? `Only ${filters.join(', ')}.` : ''],
    links: units.map(unitLink).slice(0, 6),
  });
}

// ---------- U3 TFO types and capacity ----------
function tfoUnit(s, mi, x) {
  if (s.unit) return { unit: s.unit };
  if (s.tfoType) return { unit: mi.unitsById[s.tfoType.unit_id] };
  const list = tfoUnits(mi);
  if (!list.length) return { none: true };
  return unitChoice(list, x);
}

function U3(s, mi, x) {
  const p = tfoUnit(s, mi, x);
  if (p.ask) return p;
  if (p.none) return card('U3', { blocks: [message('No unit has a TFO division.')], links: [{ label: 'Open Units', to: '/units' }] });
  const u = p.unit;
  if (!hasTfo(u, mi)) return card('U3', { title: `TFO: ${u.name}`, blocks: [message(`${u.name} has no TFO division.`)], links: [unitLink(u)] });
  const types = (mi.tfoTypesByUnit[u.id] || []).filter((t) => !s.tfoType || t.id === s.tfoType.id);
  const caps = types.map((t) => ({ t, c: typeCapacity(t) }));
  const sum = (k) => (caps.every(({ c }) => c[k] !== null) ? caps.reduce((a, { c }) => a + c[k], 0) : null);
  const eff = (t) => (num(t.efficiency) !== null ? T.pct(num(t.efficiency)) : `${T.pct(num(u.tfo_default_eff))} (unit)`);
  return card('U3', {
    title: `TFO: ${u.name}`,
    blocks: [table(['Type', 'Machines', 'Sides', 'Spindles per side', 'Spindles', 'Efficiency'], caps.map(({ t, c }) => [t.name, T.int(c.machines), T.int(c.sides), T.int(c.perSide), T.int(c.spindles), eff(t)]), {
      align: ['l', 'r', 'r', 'r', 'r', 'r'],
      total: caps.length > 1 ? ['Total', T.int(sum('machines')), T.int(sum('sides')), '', T.int(sum('spindles')), ''] : undefined,
    })],
    notes: ['A machine has 2 sides.'],
    links: [unitLink(u)],
  });
}

// ---------- U4 TFO speed ----------
function U4(s, mi) {
  const y = s.yarn;
  if (!y) return ask(info('Which TPM yarn? Ask again with its name.'));
  if (!isTpm(y)) return card('U4', { blocks: [message(baseYarnText(y, mi))], links: [{ label: `Open ${y.name}`, to: `/yarn/${y.id}` }] });
  const units = speedUnits(s, y, mi);
  const rows = [];
  const links = [];
  const blocks = [];
  for (const u of units) {
    if (!hasTfo(u, mi)) { blocks.push(message(`${u.name} has no TFO division.`)); continue; }
    for (const type of mi.tfoTypesByUnit[u.id] || []) {
      if (s.tfoType && s.tfoType.id !== type.id) continue;
      const sp = (mi.speedsByUnit[u.id] || []).find((r) => r.tfo_type_id === type.id && r.yarn_id === y.id) || null;
      const label = `${u.name} · ${type.name}`;
      const eff = num(sp && sp.efficiency) ?? num(type.efficiency) ?? num(u.tfo_default_eff);
      rows.push(sp ? [label, T.int(num(sp.rpm)), T.pct(eff)] : [label, 'No speed', '—']);
      links.push({ label: `${sp ? 'Speed' : 'Set speed'}: ${label}`, to: speedPath(u.id, y.id, type.id) });
    }
  }
  if (!units.length) blocks.push(message('No unit has a TFO division with TFO types entered.'));
  if (rows.length) blocks.unshift(table(['Unit · type', 'RPM', 'Efficiency'], rows, { align: ['l', 'r', 'r'] }));
  return card('U4', {
    title: `TFO speed: ${y.name}`,
    blocks,
    notes: ['RPM as stored (already × 2).'],
    links: links.slice(0, 8),
  });
}

// ---------- U5 Missing TFO speeds (also H6's count) ----------
// [{ unit, type, yarns: [yarn] }] for every TFO unit (or the one given) and type. inUse: TPM yarns of fabrics on the unit.
export function missingSpeeds(mi, { unit = null, type = null, inUse = true } = {}) {
  const units = unit ? [unit] : tfoUnits(mi);
  const out = [];
  for (const u of units) {
    if (!hasTfo(u, mi)) continue;
    let yarns;
    if (inUse) {
      const ids = new Set();
      for (const a of mi.assignmentsByUnit[u.id] || []) {
        if (!mi.fabricsById[a.fabric_id]) continue;
        for (const l of mi.linesByFabric[a.fabric_id] || []) if (isTpm(mi.yarnsById[l.yarn_id])) ids.add(l.yarn_id);
      }
      yarns = [...ids].map((id) => mi.yarnsById[id]);
    } else yarns = Object.values(mi.yarnsById).filter(isTpm);
    yarns.sort(byName);
    for (const t of mi.tfoTypesByUnit[u.id] || []) {
      if (type && type.id !== t.id) continue;
      const speeds = (mi.speedsByUnit[u.id] || []).filter((sp) => sp.tfo_type_id === t.id);
      out.push({ unit: u, type: t, yarns: yarns.filter((y) => !speeds.some((sp) => sp.yarn_id === y.id)) });
    }
  }
  return out;
}

function U5(s, mi) {
  const inUse = s.inUseOnly !== false;
  if (s.unit && !hasTfo(s.unit, mi)) return card('U5', { blocks: [message(`${s.unit.name} has no TFO division.`)], links: [unitLink(s.unit)] });
  const groups = missingSpeeds(mi, { unit: s.unit, type: s.tfoType, inUse });
  if (!groups.length) return card('U5', { blocks: [message('No unit has a TFO division with TFO types entered.')], links: [{ label: 'Open Units', to: '/units' }] });
  const blocks = groups.map((g) => (g.yarns.length
    ? list(g.yarns.map((y) => ({ label: y.name, value: 'Set speed ›', to: speedPath(g.unit.id, y.id, g.type.id) })), { title: `${g.unit.name} · ${g.type.name}` })
    : message(`Every TPM yarn ${inUse ? 'in use ' : ''}has a speed on ${g.type.name}${groups.some((o) => o.unit.id !== g.unit.id) ? ` at ${g.unit.name}` : ''}.`)));
  const units = [...new Map(groups.map((g) => [g.unit.id, g.unit])).values()];
  return card('U5', {
    blocks,
    notes: [inUse ? 'TPM yarns used by fabrics on the unit.' : 'Every TPM yarn in the master.'],
    links: units.map(unitLink),
  });
}

// ---------- U6 Reed stock ----------
function U6(s, mi, x) {
  let u = s.unit;
  if (!u) {
    const p = needUnit(mi, x);
    if (p.ask) return p;
    u = p.unit;
  }
  const stock = stockByWidth(u.id, mi);
  const widths = Object.keys(stock).map(Number).filter((w) => s.width === null || s.width === undefined || w === s.width).sort((a, b) => a - b);
  if (!widths.length) {
    const text = Object.keys(stock).length && s.width ? `No reed stock entered for ${u.name} at ${T.int(s.width)} cm.` : `No reed stock entered for ${u.name}.`;
    return card('U6', { title: `Reed stock: ${u.name}`, blocks: [message(text)], links: [unitLink(u)] });
  }
  return card('U6', {
    title: `Reed stock: ${u.name}`,
    blocks: widths.map((w) => table([`Reed · ${T.int(w)} cm`, 'Reeds'], stock[w].map((r) => [String(r.reed_count), T.int(r.qty)]), { align: ['l', 'r'], total: ['Total', T.int(stock[w].reduce((a, r) => a + r.qty, 0))], title: `${T.int(w)} cm looms` })),
    links: [unitLink(u)],
  });
}

// ---------- U7 Reed use vs stock ----------
// The plan a plan question is about: the one named, else the latest saved plan of the unit. → { ref } | card | { ask }
export function planFor(s, mi, type) {
  if (s.plan) return noLooms(s.plan, mi, type) || { ref: s.plan };
  const u = planUnit(s, mi);
  if (u && u.ask) return u;
  const ref = latestPlan(u.id, mi);
  if (!ref) return { card: card(type, { blocks: [message((mi.tables.TfoBalancePlans || []).length ? `No plan is saved for ${u.name} yet.` : 'No plans are saved yet.')], links: [{ label: 'Open the Planner', to: '/planner' }] }) };
  return noLooms(ref, mi, type) || { ref };
}

// A plan of a unit with no loom groups (Weavelon 1, Hanuman Polyester today) has nothing to work out.
function noLooms(ref, mi, type) {
  if ((mi.loomGroupsByUnit[ref.unitId] || []).length) return null;
  const u = mi.unitsById[ref.unitId];
  return { card: card(type, { blocks: [message(`No loom groups entered for ${u ? u.name : 'this unit'} yet, so its plans have nothing to work out.`)], links: [{ label: 'Open the Planner', to: '/planner' }] }) };
}

export const PLAN_NOTE = 'Open it from Saved plans in the Planner.';

function U7(s, mi) {
  const p = planFor(s, mi, 'U7');
  if (p.ask) return p;
  if (p.card) return p.card;
  const ref = p.ref;
  const unit = mi.unitsById[ref.unitId];
  const use = reedUse(ref.plan, mi);
  const blocks = [];
  for (const w of use.widths) {
    if (!w.lines.length && !w.noReed) continue;
    if (w.lines.length) {
      blocks.push(table(['Reed', 'Used', 'Stock', 'Left'], w.lines.map((l) => [
        String(l.count),
        T.int(l.used),
        l.stock === null ? '—' : T.int(l.stock),
        l.noStock ? 'not in stock' : l.short ? `short by ${T.int(l.used - l.stock)}` : T.int(l.left),
      ]), { align: ['l', 'r', 'r', 'r'], title: `${T.int(w.width)} cm looms` }));
    }
    if (w.noReed) blocks.push(message(`${T.int(w.width)} cm · No reed: ${T.int(w.noReed.looms)} looms (${w.noReed.qualities.join(', ')})`, 'amber'));
  }
  const short = use.widths.flatMap((w) => w.lines.filter((l) => l.short || l.noStock));
  return card('U7', {
    blocks: blocks.length ? blocks : [message('This plan has no looms entered.')],
    notes: [`${ref.label}${unit ? ` · ${unit.name}` : ''}`, short.length ? `${short.length} ${short.length === 1 ? 'reed is' : 'reeds are'} short or not in stock. A warning only: the plan is not blocked.` : '', ref.saved ? PLAN_NOTE : ''],
    links: [{ label: 'Open the Planner', to: '/planner' }, unit ? unitLink(unit) : null],
  });
}

export const BUILDERS = { U1, U2, U3, U4, U5, U6, U7 };
