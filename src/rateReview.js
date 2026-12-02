// Yarn rate review list (1.36.0). Pure: tables in, groups out. Rules R1–R13 of the design doc
// (claude/2026-12-02_yarn-rate-review-design.md); the status of one yarn is calc.rateReview.
import { isTpm, rateReview } from './calc.js';

// What a base yarn's rate reaches: fabrics using it directly, and fabrics using one of its TPM yarns.
export function rateReach(baseId, idx) {
  const tpm = Object.values(idx.yarnsById).filter((y) => isTpm(y) && y.base_yarn_id === baseId);
  const tpmIds = new Set(tpm.map((y) => y.id));
  const direct = new Set();
  const through = new Set();
  const usedTpm = new Set();
  for (const l of idx.tables.FabricYarns || []) {
    if (!idx.fabricsById[l.fabric_id]) continue;
    if (l.yarn_id === baseId) direct.add(l.fabric_id);
    else if (tpmIds.has(l.yarn_id)) {
      through.add(l.fabric_id);
      usedTpm.add(l.yarn_id);
    }
  }
  const all = new Set([...direct, ...through]);
  return { fabrics: all.size, fabricIds: all, direct: direct.size, through: through.size, tpmYarns: tpm.length, usedTpmYarns: usedTpm.size };
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// "Moves 20 fabrics" or, when only TPM yarns made from it are used, "9 fabrics through 1 TPM yarn".
export function reachText(reach) {
  if (!reach.fabrics) return 'Used in no fabric';
  if (!reach.direct) return `${plural(reach.fabrics, 'fabric', 'fabrics')} through ${plural(reach.usedTpmYarns, 'TPM yarn', 'TPM yarns')}`;
  return `Moves ${plural(reach.fabrics, 'fabric', 'fabrics')}`;
}

// Sort key for "how long unchecked": no date and future date count as the longest.
const age = (r) => (r.status === 'future' || r.status === 'nodate' ? Infinity : r.days ?? 0);

// Groups of base yarns. toReview counts (R13); noRate and unused are listed but not counted.
// order: 'used' (most used first, ties by longest unchecked) or 'oldest'.
export function reviewList(idx, today, days, { order = 'used', fabricId = null } = {}) {
  const toReview = [];
  const noRate = [];
  const unused = [];
  const only = fabricId ? fabricBaseIds(fabricId, idx) : null;
  for (const y of Object.values(idx.yarnsById)) {
    if (isTpm(y)) continue;
    if (only && !only.has(y.id)) continue;
    const r = rateReview(y, idx, today, days);
    const reach = rateReach(y.id, idx);
    const item = { ...r, reach };
    if (r.status === 'norate') noRate.push(item);
    else if (!r.needs) continue;
    else if (!reach.fabrics) unused.push(item);
    else toReview.push(item);
  }
  const byUse = (a, b) => b.reach.fabrics - a.reach.fabrics || age(b) - age(a) || String(a.yarn.name).localeCompare(String(b.yarn.name));
  const byAge = (a, b) => age(b) - age(a) || b.reach.fabrics - a.reach.fabrics || String(a.yarn.name).localeCompare(String(b.yarn.name));
  toReview.sort(order === 'oldest' ? byAge : byUse);
  unused.sort(byAge);
  noRate.sort((a, b) => b.reach.fabrics - a.reach.fabrics || String(a.yarn.name).localeCompare(String(b.yarn.name)));
  return { toReview, noRate, unused, count: toReview.length };
}

// The count on the Yarns tab and in the sidebar (R13): base yarns needing review that are used in a fabric.
export function reviewCount(idx, today, days) {
  return reviewList(idx, today, days).count;
}

// Base yarns of one fabric (direct, or the base of a TPM yarn it uses).
export function fabricBaseIds(fabricId, idx) {
  const out = new Set();
  for (const l of idx.linesByFabric[fabricId] || []) {
    const y = idx.yarnsById[l.yarn_id];
    if (!y) continue;
    if (isTpm(y)) {
      if (y.base_yarn_id) out.add(y.base_yarn_id);
    } else out.add(y.id);
  }
  return out;
}

// Fabrics (ids) that use at least one base yarn whose rate needs review.
export function fabricsToReview(idx, today, days) {
  const flagged = new Set();
  for (const y of Object.values(idx.yarnsById)) {
    if (isTpm(y)) continue;
    const r = rateReview(y, idx, today, days);
    if (r.needs) flagged.add(y.id);
  }
  const out = new Set();
  for (const f of Object.keys(idx.fabricsById)) {
    for (const b of fabricBaseIds(f, idx)) if (flagged.has(b)) out.add(f);
  }
  return out;
}

// The 25% typo question for a new rate (R7 / 5.1). Returns the question text or null.
export function bigChange(oldRate, newRate) {
  if (!oldRate || !newRate) return null;
  const pct = ((newRate - oldRate) / oldRate) * 100;
  if (Math.abs(pct) <= 25) return null;
  const f = (v) => `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  return `${f(oldRate)} → ${f(newRate)} is ${Math.round(Math.abs(pct))}% ${pct < 0 ? 'lower' : 'higher'}. Save it?`;
}

// Base yarns whose rate needs review among the fabrics of a Planner plan (rows with looms entered).
export function planReview(model, idx, today, days) {
  const ids = new Set();
  for (const g of (model && model.groups) || []) {
    for (const r of g.rows || []) if (r.looms > 0 && r.record) for (const b of fabricBaseIds(r.record.id, idx)) ids.add(b);
  }
  const out = [];
  for (const id of ids) {
    const y = idx.yarnsById[id];
    const r = y ? rateReview(y, idx, today, days) : null;
    if (r && r.needs) out.push(r);
  }
  return out.sort((a, b) => String(a.yarn.name).localeCompare(String(b.yarn.name)));
}

// "Uses 9 yarn rates not checked in 30 days" (Planner strip and the ₹ version of its files)
export function planReviewText(list, days) {
  if (!list.length) return '';
  return `Uses ${list.length} yarn ${list.length === 1 ? 'rate' : 'rates'} not checked in ${days} days`;
}
