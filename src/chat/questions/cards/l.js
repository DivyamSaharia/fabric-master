// Chatbot questions L1–L11: lists and filters of fabrics (build spec 5.4). Pure builders (s, mi, x) → card | { ask }.
// mi is the master-only index: no temporary rate is ever read. Nothing here writes.
import { TFO_CLASSES, daysBetween, fabricCalc, fabricReview, fmt, groupPanna, isTpm, num, reviewText, unitHasTfo, weftShares } from '../../../calc.js';
import { fabricsToReview } from '../../../rateReview.js';
import { reedMismatch, reedsOf } from '../../../reeds.js';
import { beamRowsOf, groupLabel, slotLabelIn } from '../../../machines.js';
import { unitsOf } from '../../../describe.js';
import { groupOptions, plannerUnits, qualities } from '../../../planner.js';
import { computeRows, defaultFilters, rpmPath, speedPath } from '../../../screens/fabrics.jsx';
import { T, card, kv, list, manyOldNote, message, table } from '../model.js';
import { ask, choice, dayOf, info, unitChoice } from './_shared.js';

const fabricTo = (f) => `/fabric/${f.id}`;
const byLabel = (a, b) => String(a.label).localeCompare(String(b.label), 'en', { numeric: true });
const fabricsLink = (unit) => ({ label: 'Open Fabrics', to: unit ? `/fabrics?unit=${unit.id}` : '/fabrics' });
const onUnit = (f, unit, mi) => !unit || unitsOf(f.id, mi).some((u) => u.id === unit.id);
const allFabrics = (mi) => Object.values(mi.fabricsById);
const rsShown = (rs) => (rs === null || rs === undefined ? '—' : fmt.n(rs, rs % 1 ? 1 : 0));

// ---------- L1 Fabrics using a yarn ----------
function L1(s, mi) {
  const y = s.yarn;
  if (!y) return ask(info('Which yarn? Ask again with the yarn name, like "fabrics using 75D Polyester FDY".'));
  const tpm = isTpm(y) ? [] : Object.values(mi.yarnsById).filter((t) => isTpm(t) && t.base_yarn_id === y.id);
  const ids = new Set([y.id, ...tpm.map((t) => t.id)]);
  const side = s.side === 'warp' || s.side === 'weft' ? s.side : '';
  const items = [];
  for (const f of allFabrics(mi)) {
    const lines = mi.linesByFabric[f.id] || [];
    const share = weftShares(lines.filter((l) => l.side === 'weft'));
    const hits = lines.filter((l) => ids.has(l.yarn_id) && (!side || l.side === side));
    if (!hits.length) continue;
    const parts = hits.map((l) => {
      const through = l.yarn_id !== y.id ? ` · through ${(mi.yarnsById[l.yarn_id] || {}).name || 'a TPM yarn'}` : '';
      if (l.side === 'warp') {
        const ends = num(l.ends);
        return `Warp · ${ends === null ? 'no' : T.int(ends)} ends${through}`;
      }
      return `Weft · ${Math.round(share(l) * 100)}% of picks${through}`;
    });
    items.push({ label: f.name, sub: parts.join('; '), to: fabricTo(f) });
  }
  items.sort(byLabel);
  const where = side ? ` on the ${side}` : '';
  return card('L1', {
    blocks: [items.length ? list(items) : message(`No fabric uses ${y.name}${where}.`)],
    notes: [tpm.length ? `Counts fabrics that use ${y.name} through its TPM yarns too.` : ''],
    links: [{ label: `Open ${y.name}`, to: `/yarn/${y.id}` }],
  });
}

// ---------- L2 / L11: filters as the Fabrics list reads them ----------
const WEAVE = { plain: 'Plain', cam: 'Cam', dobby: 'Dobby' };
const CLASS = { non_tpm: TFO_CLASSES[0], warp_tpm: TFO_CLASSES[1], weft_tpm: TFO_CLASSES[2], tpm_x_tpm: TFO_CLASSES[3] };
const low = (v) => String(v ?? '').trim().toLowerCase();
const squash = (v) => low(v).replace(/[\s-]+/g, '');

// A single value ("GSM 80") is read as that value at the precision the screens show it.
const NEAR = { tpm: 0, gsm: 0.05, realisation: 0.0005 };
function bounds(r) {
  if (r.min !== null && r.min !== undefined && (r.max === null || r.max === undefined || r.max === r.min)) {
    const d = NEAR[r.field] ?? 0;
    return [r.min - d, r.min + d];
  }
  return [r.min ?? '', r.max ?? ''];
}

// The loom type as written ("airjet", "Air jet") → a unit type of the master, else as written (matches nothing).
function loomType(text, mi) {
  const t = squash(text);
  if (!t) return '';
  const types = [...new Set(Object.values(mi.unitsById).map((u) => String(u.type || '').trim()).filter(Boolean))];
  return types.find((x) => squash(x) === t) || types.find((x) => squash(x).includes(t) || t.includes(squash(x))) || String(text).trim();
}

export function fabricFilters(s, mi) {
  const f = s.filters || {};
  const out = defaultFilters();
  const given = [];
  if (WEAVE[low(f.weave)]) { out.weaves = [WEAVE[low(f.weave)]]; given.push(WEAVE[low(f.weave)]); }
  if (CLASS[low(f.tfo_class)]) { out.classes = [CLASS[low(f.tfo_class)]]; given.push(CLASS[low(f.tfo_class)]); }
  if (low(f.finish) === 'greige' || low(f.finish) === 'rfd') { out.finish = low(f.finish) === 'rfd' ? 'RFD' : 'Greige'; given.push(out.finish); }
  if (String(f.loom_type || '').trim()) { out.loomType = loomType(f.loom_type, mi); given.push(out.loomType); }
  if (String(f.end_use || '').trim()) { out.endUse = String(f.end_use).trim(); given.push(`end use "${out.endUse}"`); }
  if (s.yarn) { out.yarnId = s.yarn.id; given.push(s.yarn.name); }
  let realisation = false;
  for (const r of s.ranges || []) {
    if ((r.min === null || r.min === undefined) && (r.max === null || r.max === undefined)) continue;
    const [lo, hi] = bounds(r);
    if (r.field === 'tpm') { out.tpmMin = lo; out.tpmMax = hi; given.push(rangeText('TPM', r)); }
    else if (r.field === 'gsm') { out.gsmMin = lo; out.gsmMax = hi; given.push(rangeText('GSM', r)); }
    else if (r.field === 'realisation') { out.rMin = lo; out.rMax = hi; realisation = true; given.push(rangeText('realisation', r, true)); }
  }
  if (s.unit) given.push(s.unit.name);
  return { filters: out, given, realisation, any: given.length > 0 };
}

function rangeText(name, r, money = false) {
  const v = (n) => (money ? T.pick(n) : fmt.n(n, n % 1 ? 1 : 0));
  if (r.single && r.value !== null && r.value !== undefined) return `${name} ${v(r.value)}`;
  const hasMin = r.min !== null && r.min !== undefined;
  const hasMax = r.max !== null && r.max !== undefined;
  if (hasMin && (!hasMax || r.max === r.min)) return `${name} ${v(r.min)}`;
  if (hasMin && hasMax) return `${name} ${v(r.min)} to ${v(r.max)}`;
  if (hasMin) return `${name} from ${v(r.min)}`;
  return `${name} up to ${v(r.max)}`;
}

function L2(s, mi, x) {
  const { filters, given, realisation, any } = fabricFilters(s, mi);
  if (!any) return ask(info('Name a weave, finish, unit, yarn or range.'));
  const review = fabricsToReview(mi, dayOf(x), x.reviewDays);
  const rows = computeRows(mi, { unitId: s.unit ? s.unit.id : 'all', filters, review });
  const items = rows.map((r) => ({
    label: r.fabric.name,
    sub: [`RS ${rsShown(r.calc.rs)}`, r.fabric.weave || null, r.calc.finish].filter(Boolean).join(' · '),
    value: realisation ? T.pick(r.calc.realisationNetPerPick) : undefined,
    tone: realisation && r.oldRates ? 'amber' : undefined,
    to: fabricTo(r.fabric),
  }));
  return card('L2', {
    blocks: [items.length ? list(items) : message('No fabric matches all of these.')],
    notes: [`Matches: ${given.join(', ')}.`, realisation ? manyOldNote(rows.filter((r) => r.oldRates).length) : ''],
    links: [fabricsLink(s.unit)],
  });
}

// ---------- L3 Fabrics by a construction range ----------
const L3_FIELDS = { pick: 'Pick', rs: 'RS', ends: 'Ends', epi: 'Ends per inch', greige_width: 'Greige width' };
function L3(s, mi) {
  const ranges = (s.ranges || []).filter((r) => L3_FIELDS[r.field] && ((r.min !== null && r.min !== undefined) || (r.max !== null && r.max !== undefined)));
  if (!ranges.length) return ask(info('Give a pick, RS, ends, ends per inch or greige width, like "pick 60 to 70".'));
  const items = [];
  for (const f of allFabrics(mi)) {
    if (!onUnit(f, s.unit, mi)) continue;
    const c = fabricCalc(f, mi);
    const epi = c.totalEnds && c.rs ? c.totalEnds / c.rs : null;
    const val = { pick: c.ppi, rs: c.rs, ends: c.totalEnds, epi, greige_width: c.width };
    const ok = ranges.every((r) => {
      const v = val[r.field];
      if (v === null || v === undefined) return false;
      const single = r.min !== null && r.min !== undefined && (r.max === null || r.max === undefined || r.max === r.min);
      if (single) return r.field === 'rs' ? Math.abs(v - r.min) <= 0.5 : r.field === 'epi' ? Math.round(v) === Math.round(r.min) : v === r.min;
      return (r.min === null || r.min === undefined || v >= r.min) && (r.max === null || r.max === undefined || v <= r.max);
    });
    if (!ok) continue;
    const sub = [`Pick ${c.ppi ?? '—'}`, `RS ${rsShown(c.rs)}`, `${T.int(c.totalEnds)} ends`, `${epi === null ? '—' : T.int(epi)} EPI`, `GW ${c.width === null ? '—' : `${rsShown(c.width)}″`}`].join(' · ');
    items.push({ label: f.name, sub, to: fabricTo(f) });
  }
  items.sort(byLabel);
  return card('L3', {
    blocks: [items.length ? list(items) : message('No fabric is in that range.')],
    notes: [`Matches: ${ranges.map((r) => rangeText(L3_FIELDS[r.field], r)).join(', ')}${s.unit ? ` at ${s.unit.name}` : ''}.`, ranges.some((r) => r.field === 'epi') ? 'Ends per inch = total ends ÷ reed space (worked out).' : ''],
    links: [fabricsLink(s.unit)],
  });
}

// ---------- L4 Fabrics on a reed ----------
function L4(s, mi) {
  const reed = num(s.reed);
  if (reed === null) return ask(info('A reed count is a whole number from 20 to 200.'));
  const items = [];
  for (const f of allFabrics(mi)) {
    for (const r of reedsOf(f.id, mi)) {
      if (r.reed_count !== reed || (s.defaultOnly && !r.is_default)) continue;
      const epd = String(r.ends_per_dent || '').trim();
      items.push({ label: f.name, sub: `${r.is_default ? 'default reed' : 'other reed'}${epd ? ` · ${epd} ends per dent` : ''}`, to: fabricTo(f) });
    }
  }
  items.sort(byLabel);
  return card('L4', {
    title: `Fabrics on reed ${reed}`,
    blocks: [items.length ? list(items) : message(`No fabric ${s.defaultOnly ? 'has reed ' + reed + ' as its default' : 'runs on reed ' + reed}.`)],
    links: [fabricsLink(null)],
  });
}

// ---------- L5 Find by code or note ----------
function L5(s, mi) {
  const text = String(s.words || '').trim();
  const words = low(text).split(/\s+/).filter(Boolean);
  if (!words.length) return ask(info('Which code or words? Ask again like "which fabric is 5404".'));
  const fields = [['Design note', 'design_note'], ['End use', 'end_use'], ['Notes', 'notes']];
  const items = [];
  for (const f of allFabrics(mi)) {
    const all = fields.map(([, k]) => String(f[k] || '')).join(' \n ').toLowerCase();
    if (!words.every((w) => all.includes(w))) continue;
    const hit = fields.filter(([, k]) => words.some((w) => String(f[k] || '').toLowerCase().includes(w)));
    const sub = hit.map(([label, k]) => `${label}: ${String(f[k]).trim()}`).join(' · ');
    items.push({ label: f.name, sub: sub.length > 80 ? `${sub.slice(0, 79)}…` : sub, to: fabricTo(f) });
  }
  items.sort(byLabel);
  return card('L5', {
    blocks: [items.length ? list(items) : message(`No fabric has "${text}" in its design note, code or end use.`)],
    links: [fabricsLink(null)],
  });
}

// ---------- L6 Fabrics missing a field (also F26's checks, H6's counts) ----------
export const L6_FIELDS = {
  sale_rate: { label: 'Fabrics with no sale rate', set: 'Set sale rate' },
  sale_date: { label: 'Fabrics with no sale date', set: 'Set sale date' },
  rpm_190: { label: 'Fabrics with no 190 cm RPM', set: 'Set 190 cm RPM' },
  rpm_280: { label: 'Fabrics with no 280 cm RPM', set: 'Set 280 cm RPM' },
  greige_width: { label: 'Fabrics with no greige width', set: 'Set greige width' },
  warp_shortage: { label: 'Fabrics with no warp shortage', set: 'Set warp shortage' },
  weft_shortage: { label: 'Fabrics with no weft shortage', set: 'Set weft shortage' },
  rfd_shortage: { label: 'RFD fabrics with no RFD shortage', set: 'Set RFD shortage' },
  unit: { label: 'Fabrics on no unit', set: 'Add to a unit' },
  reed: { label: 'Fabrics with no reed', set: 'Set reed' },
  beam_length: { label: 'Fabrics with no beam length', set: 'Set beam length' },
  yarn_rate: { label: 'Fabrics with a yarn that has no rate', set: 'Set yarn rate' },
  tfo_speed: { label: 'Fabrics with a TPM yarn that has no TFO speed', set: 'Set TFO speed' },
};

// TPM yarns of a fabric with no speed on a TFO type of a unit it is assigned to: [{ unit, type, yarn }].
export function missingSpeedsOf(f, c, mi) {
  const out = [];
  for (const u of unitsOf(f.id, mi)) {
    if (!unitHasTfo(c, u, mi)) continue;
    for (const type of mi.tfoTypesByUnit[u.id] || []) {
      const seen = new Set();
      for (const x of c.tpmLines) {
        if (seen.has(x.yarn.id)) continue;
        seen.add(x.yarn.id);
        if (!(mi.speedsByUnit[u.id] || []).some((sp) => sp.tfo_type_id === type.id && sp.yarn_id === x.yarn.id)) out.push({ unit: u, type, yarn: x.yarn });
      }
    }
  }
  return out;
}

// One gap of one fabric: null, or { sub, to } (the "Set …" link of F26).
export function fabricGap(field, f, c, mi) {
  const edit = `/fabric/${f.id}/edit`;
  switch (field) {
    case 'sale_rate': return num(f.price) === null ? { sub: 'No selling price', to: edit } : null;
    case 'sale_date': return String(f.sale_date || '').trim() ? null : { sub: num(f.price) === null ? 'No sale rate either' : `Sale rate ${T.rs(num(f.price))}`, to: edit };
    case 'rpm_190': return num(f.loom_rpm) === null ? { sub: 'No 190 cm (single panna) loom RPM', to: rpmPath(f.id, 'loom_rpm') } : null;
    case 'rpm_280': return num(f.loom_rpm_dp) === null ? { sub: 'No 280 cm (double panna) loom RPM', to: rpmPath(f.id, 'loom_rpm_dp') } : null;
    case 'greige_width': return num(f.greige_width_in) === null ? { sub: 'No greige width', to: edit } : null;
    case 'warp_shortage': return num(f.warp_shortage_pct) === null ? { sub: 'No warp shortage %', to: edit } : null;
    case 'weft_shortage': return num(f.weft_shortage_pct) === null ? { sub: 'No weft shortage %', to: edit } : null;
    case 'rfd_shortage': return f.finish === 'RFD' && num(f.rfd_shortage_pct) === null ? { sub: 'No RFD shortage %', to: edit } : null;
    case 'unit': return unitsOf(f.id, mi).length ? null : { sub: 'Not assigned to any unit', to: fabricTo(f) };
    case 'reed': return reedsOf(f.id, mi).length ? null : { sub: 'No reed', to: `${edit}?focus=reed` };
    case 'beam_length': {
      const gaps = beamRowsOf(f.id, mi).filter((r) => r.length === null);
      return gaps.length ? { sub: gaps.map((r) => slotLabelIn(r.unit, r)).join(', '), to: edit } : null;
    }
    case 'yarn_rate': {
      if (!c.missing.includes('yarn rate')) return null;
      const bases = [...c.warp, ...c.weft].map((x) => (x.yarn && isTpm(x.yarn) ? mi.yarnsById[x.yarn.base_yarn_id] : x.yarn)).filter(Boolean);
      const none = [...new Map(bases.filter((y) => !(mi.ratesByYarn[y.id] || []).some((r) => num(r.rate) !== null)).map((y) => [y.id, y])).values()];
      return { sub: none.length ? `No rate: ${none.map((y) => y.name).join(', ')}` : 'A yarn has no rate', to: none.length ? `/yarn/${none[0].id}` : fabricTo(f) };
    }
    case 'tfo_speed': {
      const gaps = missingSpeedsOf(f, c, mi);
      return gaps.length ? { sub: gaps.map((g) => `${g.yarn.name} on ${g.type.name}`).join(', '), to: speedPath(gaps[0].unit.id, gaps[0].yarn.id, gaps[0].type.id) } : null;
    }
    default: return null;
  }
}

export function missingRows(field, unit, mi) {
  const out = [];
  for (const f of allFabrics(mi)) {
    if (!onUnit(f, unit, mi)) continue;
    const gap = fabricGap(field, f, fabricCalc(f, mi), mi);
    if (gap) out.push({ label: f.name, sub: gap.sub, value: L6_FIELDS[field].set, to: gap.to });
  }
  return out.sort(byLabel);
}

function L6(s, mi) {
  const field = L6_FIELDS[s.field] ? s.field : '';
  if (!field) return ask(info('Which field? Ask again like "fabrics with no 280 cm RPM" or "fabrics with no sale date".'));
  const items = missingRows(field, s.unit, mi);
  return card('L6', {
    title: `${L6_FIELDS[field].label}${s.unit ? ` at ${s.unit.name}` : ''}`,
    blocks: [items.length ? list(items) : message(`None. Every fabric${s.unit ? ` at ${s.unit.name}` : ''} has it.`)],
    links: [fabricsLink(s.unit)],
  });
}

// ---------- L7 Old sale rates ----------
function L7(s, mi, x) {
  const days = s.num && s.num.days !== null && s.num.days !== undefined ? Math.round(s.num.days) : null;
  if (days === null || days < 0) return ask(info('How many days? Ask again like "sale rates older than 60 days".'));
  const today = dayOf(x);
  const old = [];
  const noDate = [];
  for (const f of allFabrics(mi)) {
    if (!onUnit(f, s.unit, mi)) continue;
    const d = String(f.sale_date || '').slice(0, 10);
    if (/^\d{4}-\d\d-\d\d$/.test(d)) {
      const n = daysBetween(d, today);
      if (n > days) old.push({ label: f.name, value: T.days(n), sub: T.date(d), to: fabricTo(f), n });
    } else if (num(f.price) !== null) noDate.push({ label: f.name, sub: `Sale rate ${T.rs(num(f.price))}, no sale date`, to: fabricTo(f) });
  }
  old.sort((a, b) => b.n - a.n || byLabel(a, b));
  noDate.sort(byLabel);
  return card('L7', {
    title: `Sale rates older than ${T.days(days)}${s.unit ? ` at ${s.unit.name}` : ''}`,
    blocks: [
      old.length ? list(old.map(({ n, ...it }) => it), { title: `Older than ${T.days(days)}` }) : message(`No sale rate is older than ${T.days(days)}.`),
      noDate.length ? list(noDate, { title: 'No sale date' }) : null,
    ],
    links: [fabricsLink(s.unit)],
  });
}

// ---------- L8 Fabrics on old yarn rates ----------
function L8(s, mi, x) {
  const today = dayOf(x);
  const ids = fabricsToReview(mi, today, x.reviewDays);
  const items = [];
  for (const id of ids) {
    const f = mi.fabricsById[id];
    if (!f || !onUnit(f, s.unit, mi)) continue;
    const rev = fabricReview(fabricCalc(f, mi), mi, today, x.reviewDays);
    items.push({ label: f.name, sub: rev.map((r) => `${(r.base || r.yarn).name} (${reviewText(r)})`).join(', '), tone: 'amber', to: fabricTo(f) });
  }
  items.sort(byLabel);
  return card('L8', {
    blocks: [items.length ? list(items) : message(`No fabric${s.unit ? ` at ${s.unit.name}` : ''} uses a yarn rate to review.`)],
    notes: [`A rate counts as old after ${T.days(x.reviewDays)}.`, manyOldNote(items.length)],
    links: [{ label: 'Yarn rates to review', to: '/yarns/review' }, fabricsLink(s.unit)],
  });
}

// ---------- L9 Not on any unit ----------
function L9(s, mi) {
  const items = allFabrics(mi).filter((f) => !unitsOf(f.id, mi).length).map((f) => ({ label: f.name, sub: [f.weave, f.finish === 'RFD' ? 'RFD' : 'Greige'].filter(Boolean).join(' · '), to: fabricTo(f) })).sort(byLabel);
  return card('L9', {
    blocks: [items.length ? list(items) : message('Every fabric is on a unit.')],
    links: [fabricsLink(null)],
  });
}

// ---------- L10 Fabrics a loom group can run ----------
function L10(s, mi, x) {
  let group = s.group || null;
  let unit = s.unit || (group ? mi.unitsById[group.unit_id] : null);
  if (!unit) {
    const units = plannerUnits(mi);
    if (!units.length) return card('L10', { blocks: [message('No unit has loom groups entered yet.')] });
    const picked = unitChoice(units, x, 'Which unit?');
    if (picked.ask) return picked;
    unit = picked.unit;
  }
  if (!group) {
    const all = (mi.loomGroupsByUnit[unit.id] || []).slice().sort((a, b) => (num(a.reed_width_cm) ?? 0) - (num(b.reed_width_cm) ?? 0));
    if (!all.length) return card('L10', { blocks: [message(`No loom groups entered for ${unit.name} yet.`)] });
    const sh = low(s.shedding);
    const fit = all.filter((g) => (s.width === null || s.width === undefined || num(g.reed_width_cm) === s.width) && (!sh || low(g.shedding) === sh));
    if (!fit.length) return ask(info(`${unit.name} has no such loom group.`, `Its loom groups: ${all.map((g) => groupLabel(g)).join('; ')}.`));
    const ans = x.answers && x.answers['q:group'];
    group = fit.length === 1 ? fit[0] : fit.find((g) => g.id === ans) || null;
    if (!group) return ask(choice('q:group', 'Which loom group?', fit.map((g) => ({ value: g.id, label: groupLabel(g), sub: `${T.int(num(g.looms))} looms` }))));
  }
  const opts = groupOptions(qualities(mi), group, mi);
  const want = s.panna === 1 || s.panna === 2 ? s.panna : 0;
  const item = (q, tpm) => {
    const p = groupPanna(q.fabric.reed_space_in, group);
    return { q, p, it: { label: q.label, sub: `${p === 2 ? 'double' : 'single'} panna${tpm ? ' · TPM' : ''}`, to: fabricTo(q.fabric) } };
  };
  const rows = [...opts.tpm.map((q) => item(q, true)), ...opts.other.map((q) => item(q, false))].filter((r) => !want || r.p === want);
  return card('L10', {
    title: `Fabrics for ${unit.name} · ${groupLabel(group)}`,
    blocks: [rows.length ? list(rows.map((r) => r.it)) : message(`No fabric fits ${groupLabel(group)}${want ? ` ${want === 2 ? 'double' : 'single'} panna` : ''}.`)],
    notes: [want ? `${want === 2 ? 'Double' : 'Single'} panna only.` : '', 'Dobby fabrics run only on dobby looms.', 'TPM fabrics first, as the Planner lists them.'],
    links: [{ label: 'Open the Planner', to: '/planner' }],
  });
}

// ---------- L11 Fabric count ----------
function L11(s, mi, x) {
  const { filters, given } = fabricFilters(s, mi);
  const rows = computeRows(mi, { unitId: s.unit ? s.unit.id : 'all', filters, review: fabricsToReview(mi, dayOf(x), x.reviewDays) });
  const count = (pred) => rows.filter(pred).length;
  const t = (head, pairs) => table(head, pairs.map(([k, n]) => [k, T.int(n)]), { align: ['l', 'r'] });
  const units = Object.values(mi.unitsById);
  return card('L11', {
    blocks: [
      kv([{ label: 'Fabrics', value: T.int(rows.length), sub: given.length ? `Matching ${given.join(', ')}` : 'In the master' }]),
      t(['Finish', 'Fabrics'], [['Greige', count((r) => r.calc.finish === 'Greige')], ['RFD', count((r) => r.calc.finish === 'RFD')]]),
      t(['Weave', 'Fabrics'], [...['Plain', 'Cam', 'Dobby'].map((w) => [w, count((r) => r.fabric.weave === w)]), ['No weave', count((r) => !['Plain', 'Cam', 'Dobby'].includes(r.fabric.weave))]]),
      t(['TFO class', 'Fabrics'], TFO_CLASSES.map((k) => [k, count((r) => r.calc.tfoClass === k)])),
      t(['Unit', 'Fabrics'], [...units.map((u) => [u.name, count((r) => r.units.some((v) => v.id === u.id))]), ['No unit', count((r) => !r.units.length)]]),
    ],
    notes: ['A fabric on two units counts under each.'],
    links: [fabricsLink(s.unit)],
  });
}

export const BUILDERS = { L1, L2, L3, L4, L5, L6, L7, L8, L9, L10, L11 };
