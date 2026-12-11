// Reeds (1.43.0, backend v18; design claude/2026-12-11_reed-stock-design.md). Pure helpers, no store.
// A reed is a reed count as the plant writes it (80, 88, 96: dents per 2 inches by the master, labelled "Reed count")
// and an ends per dent kept as text ("3", "1234"). Neither enters any calculation.
// A fabric's reeds live in FabricReeds, one of them the default; Fabrics.reed keeps the default reed's text.
// The rows win: a fabric with rows shows its default row's text; a fabric with text and no rows has that one reed.
import { num, truthy } from './calc.js';

export const REED_MIN = 20;
export const REED_MAX = 200;

// A whole reed count from 20 to 200, or null.
export function reedCount(v) {
  const s = String(v ?? '').trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= REED_MIN && n <= REED_MAX ? n : null;
}

// Reed text → { count, epd, slash } or null when it does not start with a readable reed count.
// "80/3" → 80, "3"; "96" → 96, ""; 96 (a number) → 96, "". slash: the text gave an ends per dent.
export function parseReed(text) {
  if (text === null || text === undefined) return null;
  const s = String(text).trim();
  const m = /^(\d+)\s*(?:\/\s*(.*?))?\s*$/.exec(s);
  if (!m) return null;
  const count = reedCount(m[1]);
  if (count === null) return null;
  const epd = (m[2] || '').trim();
  return { count, epd, slash: epd !== '' };
}

export const reedText = (count, epd) => {
  const e = String(epd ?? '').trim();
  return count === null || count === undefined || count === '' ? '' : e ? `${count}/${e}` : String(count);
};

// Rows of one fabric, default first, then the saved order. Exactly one is_default in what comes back.
export function sortReeds(rows) {
  const list = (rows || []).slice().sort((a, b) => Number(truthy(b.is_default)) - Number(truthy(a.is_default)) || (num(a.sort) ?? 0) - (num(b.sort) ?? 0) || (num(a.reed_count) ?? 0) - (num(b.reed_count) ?? 0));
  return list;
}

// The fabric's reeds as the app uses them: [{ id, reed_count, ends_per_dent, is_default, fromText }], default first.
// From its rows when it has any; else the one reed its text names (fromText); else none.
export function reedsOf(fabricId, idx) {
  const rows = (idx.reedsByFabric && idx.reedsByFabric[fabricId]) || [];
  if (rows.length) return rows.map((r, i) => ({ id: r.id, reed_count: num(r.reed_count), ends_per_dent: String(r.ends_per_dent ?? ''), is_default: i === 0, fromText: false }));
  const f = idx.fabricsById[fabricId];
  const p = f ? parseReed(f.reed_sheet !== undefined ? f.reed_sheet : f.reed) : null;
  return p ? [{ id: null, reed_count: p.count, ends_per_dent: p.epd, is_default: true, fromText: true }] : [];
}

// The default reed text of a fabric's rows ('' when there are none).
export const rowsText = (rows) => {
  const list = sortReeds(rows);
  return list.length ? reedText(num(list[0].reed_count), list[0].ends_per_dent) : '';
};

// The Sheet's text and the default row disagree (a hand edit, or a save by an app older than 1.43.0).
// Returns { sheet, rows } texts, or null when they agree or the fabric has no rows.
export function reedMismatch(fabricId, idx) {
  const rows = (idx.reedsByFabric && idx.reedsByFabric[fabricId]) || [];
  const f = idx.fabricsById[fabricId];
  if (!rows.length || !f) return null;
  const mine = rowsText(rows);
  const sheetRaw = String(f.reed_sheet ?? '').trim();
  const a = parseReed(sheetRaw);
  const b = parseReed(mine);
  const same = a && b ? a.count === b.count && a.epd === b.epd : sheetRaw === mine;
  return same ? null : { sheet: sheetRaw, rows: mine };
}

// A reed text applied to a fabric's reeds, by the Chatbot rules (design section 9). current: reedsOf(...).
// Returns the new list, or null when the text does not start with a reed count (then the rows stay as they are).
// - no reeds yet: one default reed;
// - the default's count: its ends per dent changes when the text gives one;
// - a count the fabric has as another reed: that reed becomes the default (ends per dent replaced when given);
// - a new count: the default row changes to it (ends per dent as given, else blank). Other reeds are kept.
export function textToReeds(text, current) {
  const p = parseReed(text);
  if (!p) return null;
  const list = (current || []).map((r) => ({ ...r }));
  if (!list.length) return [{ id: null, reed_count: p.count, ends_per_dent: p.epd, is_default: true }];
  const def = list.find((r) => r.is_default) || list[0];
  const other = list.find((r) => r !== def && r.reed_count === p.count);
  if (def.reed_count === p.count) {
    if (p.slash) def.ends_per_dent = p.epd;
  } else if (other) {
    if (p.slash) other.ends_per_dent = p.epd;
    for (const r of list) r.is_default = r === other;
  } else {
    def.reed_count = p.count;
    def.ends_per_dent = p.epd;
  }
  return list.sort((a, b) => Number(b.is_default) - Number(a.is_default));
}

// Checks a reed list before it is saved; returns an error text or ''.
export function reedListError(list) {
  const seen = new Set();
  for (const r of list || []) {
    const raw = String(r.reed_count ?? '').trim();
    if (!raw) return 'Enter a reed count, or remove the empty reed';
    const n = reedCount(raw);
    if (n === null) return /^\d+(\.\d+)?$/.test(raw) && !/^\d+$/.test(raw) ? 'A reed count is a whole number' : `A reed count is a whole number from ${REED_MIN} to ${REED_MAX}`;
    if (seen.has(n)) return `Reed ${n} is already on this fabric`;
    seen.add(n);
  }
  return '';
}

// A unit's reed stock: { [width]: [{ id, reed_count, qty }] }, lowest count first.
export function stockByWidth(unitId, idx) {
  const out = {};
  for (const r of (idx.reedStockByUnit && idx.reedStockByUnit[unitId]) || []) {
    const w = num(r.width_cm);
    const c = num(r.reed_count);
    if (w === null || c === null) continue;
    (out[w] ||= []).push({ id: r.id, reed_count: c, qty: num(r.qty) ?? 0 });
  }
  for (const k of Object.keys(out)) out[k].sort((a, b) => a.reed_count - b.reed_count);
  return out;
}

// "76 × 4 · 80 × 16 · 88 × 15"
export const stockLine = (rows) => rows.map((r) => `${r.reed_count}\u00a0×\u00a0${r.qty}`).join(' · ');

// Loom widths a unit has (from its loom groups), lowest first.
export function unitWidths(groups) {
  return [...new Set((groups || []).map((g) => num(g.reed_width_cm)).filter((w) => w !== null))].sort((a, b) => a - b);
}

// Look-alike digits the reader mixes up (design section 8).
const LOOK = { 3: ['8'], 8: ['3', '0'], 5: ['6'], 6: ['5'], 0: ['8'], 1: ['7'], 7: ['1'] };

// Every reading the look-alike swaps can make of a number (the number itself left out).
export function lookAlikes(count) {
  const s = String(count);
  let out = [''];
  for (const ch of s) out = out.flatMap((head) => [head + ch, ...(LOOK[ch] || []).map((x) => head + x)]);
  return [...new Set(out.map(Number))].filter((n) => n !== Number(s));
}

// A REED cell reading checked against the reeds known for that row (the quality's reeds + the unit's stock at that
// width). Returns { count, read, amber, note } or null when nothing was read.
// - a known reed: taken; amber only when the reader was unsure and nothing is known yet;
// - not known, and one look-alike swap gives exactly one known reed: that reed, amber;
// - not known otherwise: taken as read, amber (never silently).
export function snapReed(reading, known, confidence = 100) {
  const p = parseReed(reading);
  if (!p) return null;
  const k = [...new Set((known || []).filter((n) => n !== null && n !== undefined))];
  if (!k.length) return { count: p.count, read: p.count, amber: confidence < 70, note: confidence < 70 ? `Read as ${p.count} with low confidence. Check it.` : '' };
  if (k.includes(p.count)) return { count: p.count, read: p.count, amber: false, note: '' };
  const hits = lookAlikes(p.count).filter((n) => k.includes(n));
  if (hits.length === 1) return { count: hits[0], read: p.count, amber: true, note: `Read as ${p.count}, no such reed here: taken as ${hits[0]}. Check it.` };
  return { count: p.count, read: p.count, amber: true, note: `Read as ${p.count}: not a reed of this fabric or in stock. Check it.` };
}
