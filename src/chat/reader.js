// The basic reader (design section 7): construction texts and typed tables by fixed rules, used when the AI is not
// available. It returns the same fixed form as the AI (A3, via checkProposal), so the resolver takes one shape.
import { WARP_JOB_CHAT, checkProposal, readWarpJob } from './keys.js';
import { isRateLine } from './defaults.js';

// T1: keys accepted at the start of a line, longest first, any case.
const KEYS = [
  // before Warp: "Outside warping: 30/kg" is a job charge, not a warp yarn (1.48.0)
  ...(WARP_JOB_CHAT ? [['warp_job', ['outside warping charge', 'outside warping', 'job warping', 'warping job charge', 'warping job', 'warping charge', 'warping']]] : []),
  ['name', ['quality name', 'quality', 'qlty', 'sort', 'name', 'fabric', 'item']],
  ['warp', ['warp item', 'warp yarn', 'warp', 'tana']],
  ['ends', ['total ends', 'ends', 'end', 'tar']],
  ['reed', ['reed']],
  ['rs', ['reed space', 'r.s.', 'r s', 'rs', 'r.s']],
  ['weft', ['weft item', 'weft yarn', 'weft', 'bana']],
  ['pick', ['picks', 'pick', 'ppi']],
  ['weight', ['weight', 'wet', 'wt']],
  ['border', ['border']],
  ['weave', ['weave']],
  ['greige_width', ['greige width', 'width', 'gw']],
  ['price', ['sale rate', 'rate', 'price']],
  ['loom_rpm', ['rpm']],
  ['finish', ['finish']],
];
const KEY_LIST = KEYS.flatMap(([field, words]) => words.map((w) => [w, field])).sort((a, b) => b[0].length - a[0].length);

// A line → { field, value } when it starts with a key (then an optional separator), else null.
export function splitLine(line) {
  const raw = String(line || '').trim();
  if (!raw) return null;
  const low = raw.toLowerCase();
  for (const [word, field] of KEY_LIST) {
    if (!low.startsWith(word)) continue;
    const rest = raw.slice(word.length);
    // the key must end at a word boundary: "rs" is not the start of "rsx", but "RS-49", "RS: 49", "RS 49" and "RS49" all count
    const m = rest.match(/^(\s*[-:=|\t]\s*|\s+|(?=\d))/);
    if (!m) continue;
    if (/^[a-z]/i.test(rest) && field !== 'rs') continue;
    const value = rest.slice(m[0].length).trim();
    // "Warping: 75D FDY" or "Warping 6000 ends" is not a job charge: only one with its unit, or "in-house", is
    if (word === 'warping' && !((readWarpJob(value) || {}).basis)) continue;
    return { field, value, key: word };
  }
  return null;
}

// T3/T4/T5: one side's text → lines [{ yarn, number }] (weft) or [{ yarn, ends }] (warp).
// "12 VSF=25.63, 50 VSF=17.37" | "24/1 sd poly mono 6000" | "80s vsf 2"
export function splitYarns(text, side) {
  // a "/" is part of a yarn name (20/1, 70/24, 2/60), never a separator (T1)
  const parts = String(text || '').split(/\s*[,;]\s*|\s+\+\s+|\s+and\s+/i).map((s) => s.trim()).filter(Boolean);
  return parts.map((p) => {
    // a number after = or : is the line's number; a trailing number of 2+ digits after a space is too (ends, or a weft number)
    let m = p.match(/^(.*?)\s*[=:]\s*([0-9][0-9.,]*)\s*(ends|picks?|%)?$/i);
    if (!m) m = p.match(/^(.+?)\s+([0-9][0-9.,]*)\s*(ends|picks?|%)?$/i);
    // the yarn part must look like a yarn: letters, or a count with a slash ("2/60", "160/216")
    if (m && m[1] && /[a-z]|\d\/\d/i.test(m[1])) return side === 'warp' ? { yarn: m[1].trim(), ends: m[2] } : { yarn: m[1].trim(), number: m[2] + (m[3] === '%' ? '%' : '') };
    return side === 'warp' ? { yarn: p, ends: '' } : { yarn: p, number: '' };
  });
}

const blankFabric = () => ({ name: '', rs: '', pick: '', reed: '', weave: '', finish: '', greige_width: '', price: '', loom_rpm: '', weight: '', border: '', warp_job: '', warp: [], weft: [], unplaced: [], _ends: '', _seen: {} });

// The whole text → the fixed form. Several qualities (T6) become several entries in fabrics.
export function readText(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const fabrics = [];
  let cur = null;
  let lastSide = null;
  let blankBefore = false;
  const start = () => { cur = blankFabric(); fabrics.push(cur); lastSide = null; };
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) { blankBefore = true; lastSide = null; continue; }
    // "VATAV 3%", "Weft shortage 12%": a rate of the fabric, never a yarn (the resolver reads it)
    if (cur && isRateLine(line)) { cur.unplaced.push(line); blankBefore = false; lastSide = null; continue; }
    const kv = splitLine(line);
    if (kv) {
      // a second Quality key, or a blank line followed by a key, starts the next quality (T6)
      if (!cur || (kv.field === 'name' && cur._seen.name) || (blankBefore && cur._seen.name && kv.field === 'name')) start();
      else if (blankBefore && Object.keys(cur._seen).length >= 3 && kv.field === 'name') start();
      blankBefore = false;
      if (kv.field === 'warp' || kv.field === 'weft') {
        cur[kv.field].push(...splitYarns(kv.value, kv.field));
        lastSide = kv.field;
        cur._seen[kv.field] = 1;
        continue;
      }
      lastSide = null;
      if (kv.field === 'ends') {
        if (cur._seen.ends) cur.unplaced.push(line);
        else { cur._ends = kv.value; cur._seen.ends = 1; }
        continue;
      }
      // a second value for a field already set is not used (T7)
      if (cur._seen[kv.field]) { cur.unplaced.push(line); continue; }
      cur[kv.field] = kv.value;
      cur._seen[kv.field] = 1;
      continue;
    }
    blankBefore = false;
    // a line with no key directly under Warp or Weft: more yarns of that side (T3, the picture's merged WEFT cell);
    // "Colour: red" (an unknown key, letters only before the separator) is not a yarn and goes under Not used (T7)
    const unknownKey = /^[a-z][a-z .]*\s*[:=-]\s*\S/i.test(line) && !/\d/.test(line.split(/[:=-]/)[0]);
    if (cur && lastSide && !unknownKey && /[a-z0-9]/i.test(line)) { cur[lastSide].push(...splitYarns(line, lastSide)); continue; }
    if (unknownKey) lastSide = null;
    if (!cur) start();
    cur.unplaced.push(line);
  }
  const got = fabrics.filter((f) => Object.keys(f._seen).length || f.warp.length || f.weft.length);
  // T5: an Ends line with one warp yarn is that yarn's ends; with several and no per-yarn ends it stays as the total
  for (const f of got) {
    if (f._ends) {
      if (f.warp.length === 1 && !f.warp[0].ends) f.warp[0].ends = f._ends;
      else if (!f.warp.length) f.warp.push({ yarn: '', ends: f._ends });
      else f.unplaced.push(`Ends: ${f._ends}`);
    }
    delete f._ends;
    delete f._seen;
  }
  const useful = got.filter((f) => f.name || f.rs || f.pick || f.warp.length || f.weft.length);
  if (!useful.length) return checkProposal({ action: 'unclear', say: 'I could not find a construction in that. Use the menu below, or type it as Quality / Warp / Ends / RS / Weft / Pick lines.' }).proposal;
  return checkProposal({ action: 'fabric', fabrics: useful, say: useful.length > 1 ? `${useful.length} qualities read. Check each card.` : 'Read as a construction. Check the card.' }).proposal;
}

// The number rules (T2, T4, T5) applied to one proposal fabric, from either reader, so both give the same draft.
// → { rs: { value, note }, pick, reed, ends, greige_width, price, loom_rpm, weight, weftMode: 'picks'|'percent'|'ratio'|'ask'|'none', weft: [{ yarn, share }] }
const UNIT = /\s*(inch(es)?|in\.?|"|″|''|cm|kgs?|kg|g|gms?|m|mtr|ends|picks?)\s*$/i;
export function parseNumber(v) {
  const s = String(v ?? '').replace(/,/g, '').trim();
  if (!s) return { value: null, unit: '' };
  const m = s.match(/^([+-]?\d*\.?\d+)(.*)$/);
  if (!m) return { value: null, unit: '', text: s };
  const unit = m[2].trim().toLowerCase().replace(/^[\s"″']+|\.$/g, '');
  return { value: Number(m[1]), unit };
}

export function rsFrom(v) {
  const n = parseNumber(v);
  if (n.value === null) return { value: null, note: '' };
  if (/^cm$/.test(n.unit)) return { value: Math.round((n.value / 2.54) * 100) / 100, note: `${n.value} cm read as ${Math.round((n.value / 2.54) * 100) / 100}″` };
  return { value: n.value, note: '' };
}

export function weightKgPer100(v) {
  const n = parseNumber(v);
  if (n.value === null) return null;
  if (/^g(ms?)?$/.test(n.unit)) return n.value / 1000;
  return n.value;
}

// T4: numbers against weft yarns.
export function weftMode(weftLines, pick) {
  const nums = weftLines.map((l) => parseNumber(String(l.number || '').replace(/%$/, '')).value);
  if (weftLines.length <= 1 || nums.every((n) => n === null)) return 'none';
  if (nums.some((n) => n === null)) return 'ask';
  const sum = nums.reduce((s, n) => s + n, 0);
  if (weftLines.every((l) => /%$/.test(String(l.number || '')))) return 'percent';
  if (pick !== null && Math.abs(sum - pick) <= 0.5) return 'picks';
  if (Math.abs(sum - 100) <= 1) return 'percent';
  if (nums.every((n) => Number.isInteger(n) && n >= 1 && n <= 12)) return 'ratio';
  return 'ask';
}

// ---------- outside warping while the Chatbot does not take it (WARP_JOB_CHAT off, 1.48.0) ----------
// Said by fixed code, without a call to the AI, so a charge typed in the Chatbot is never misread or dropped in silence.
const WARP_JOB_RE = /\b(?:outside|job)\s+warping\b|\bwarping\s+(?:job|charges?)\b|\b(?:bahar|outside)\b.{0,30}\bwarping\b|\bwarping\b.{0,30}\b(?:bahar|outside|in-?\s?house)\b/i;
// In a message "warping" alone is enough ("X warping rate 30 per kg", "warped outside at 30/kg", "warp bahar se 30/kg"), unless
// it is about the shortage, the ends or the yarn, or asks what the word means.
const WARP_JOB_MSG_RE = /\bwarping\b(?!\s+(?:shortage|ends|yarns?|tar)\b)|\bwarped\b.{0,40}\b(?:outside|bahar|in-?\s?house)\b|\b(?:outside|outsid|outsourced|bahar)\b.{0,30}\bwarp(?:ed)?\b|\bwarp\b.{0,15}\bbahar\b/i;
// A construction line: "Outside warping: 30/kg", or a bare "Warping:" with a charge and its unit ("Warping: 75D FDY" is a yarn).
const isWarpJobLine = (l) => WARP_JOB_RE.test(l) || (/^\W*warping\b/i.test(l) && !!(readWarpJob(String(l).replace(/^\W*warping\W*/i, '')) || {}).basis);
export const WARP_JOB_SAY = "I can't take outside warping yet. Open the fabric, then Outside warping: its charge and history are there, and you can add or change it.";
const isConstruction = (message) => readText(message).fabrics.some((f) => f.warp.length || f.weft.length);
// true: answer with WARP_JOB_SAY and nothing else
export const warpJobOnly = (message) => !WARP_JOB_CHAT && WARP_JOB_MSG_RE.test(String(message || '')) && !/\b(?:means?|meaning|matlab)\b/i.test(message) && !isConstruction(message);
// a construction with such a line keeps its fabric; the line is listed under what was not placed
export function withWarpJobNote(p, message) {
  if (WARP_JOB_CHAT || !p || p.action !== 'fabric' || !p.fabrics.length) return p;
  const line = String(message || '').split(/\n/).map((l) => l.trim()).find(isWarpJobLine);
  if (!line) return p;
  const text = `${line.length > 80 ? 'Outside warping' : line} (add it on the fabric page)`;
  const fabrics = p.fabrics.map((f, i) => (i ? f : { ...f, unplaced: [...(f.unplaced || []).filter((u) => !isWarpJobLine(u)), text] }));
  return { ...p, fabrics };
}
