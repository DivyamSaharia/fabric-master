// The answer card model (build spec section 5.1): plain JSON, kept with the chat messages as a snapshot. Every value
// in a block is a ready string, formatted as the screens format it. Builders use these helpers; nothing here writes.
import { fmt, reviewText } from '../../calc.js';
import { QTYPES } from './types.js';

export const kv = (rows) => ({ kind: 'kv', rows: rows.filter(Boolean) });
export const table = (head, rows, opt = {}) => ({ kind: 'table', head, rows, align: opt.align, total: opt.total, cap: 10, title: opt.title });
export const list = (items, opt = {}) => ({ kind: 'list', items: items.slice(0, 200), total: items.length, cap: 10, more: opt.more, title: opt.title });
export const side = (head, rows) => ({ kind: 'side', head, rows });
export const message = (text, tone = 'info') => ({ kind: 'message', text, tone });

export function card(type, { title, blocks = [], notes = [], links = [], tries = [] } = {}) {
  const t = QTYPES[type];
  return { v: 1, type, title: title || (t ? t.title : ''), money: !!(t && t.money), blocks: blocks.filter(Boolean), notes, links: links.filter(Boolean), tries: tries.filter(Boolean) };
}

// "Master as of 12 Dec 2026, 9:41 pm" (as Settings shows the last sync), or the copy on this device before any sync.
export function footerText(lastSync) {
  if (!lastSync) return 'Master as of the copy on this device';
  const d = new Date(lastSync);
  if (isNaN(d.getTime())) return 'Master as of the copy on this device';
  return `Master as of ${d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}`;
}

// Adds the footer and the time the card was made; drops empty notes and blocks.
export function finishCard(c, type, x = {}) {
  const at = x.at || new Date().toISOString();
  const blocks = (c.blocks || []).filter(Boolean);
  // amber values (a yarn rate to review) get a one-line legend under the footer; message blocks do not count
  const amber = JSON.stringify(blocks.filter((b) => b.kind !== 'message')).includes('"amber"');
  return {
    ...c,
    legend: amber ? 'Amber: uses a yarn rate to review' : '',
    type: c.type || type,
    notes: (c.notes || []).filter((n) => n && String(n).trim()),
    blocks,
    links: c.links || [],
    tries: c.tries || [],
    footer: footerText(x.lastSync),
    at,
  };
}

// The old-rate line (section 5.2). entries: rateReview results (calc.rateReview / fabricReview / planReview).
// 'Uses a yarn rate to review: 60s VSF (not checked for 43 days).' / 'Uses yarn rates to review: A (no date), B (…).'
export function oldRateNote(entries) {
  const seen = new Set();
  const list = (entries || []).filter((r) => r && r.needs && r.yarn && !seen.has((r.base || r.yarn).id) && seen.add((r.base || r.yarn).id));
  if (!list.length) return '';
  const parts = list.map((r) => `${(r.base || r.yarn).name} (${reviewText(r)})`);
  return list.length === 1 ? `Uses a yarn rate to review: ${parts[0]}.` : `Uses yarn rates to review: ${parts.join(', ')}.`;
}

// "N of these fabrics use yarn rates to review." for many-fabric cards; '' when none.
export function manyOldNote(n) {
  if (!n) return '';
  return `${n} of these ${n === 1 ? 'fabrics uses a yarn rate' : 'fabrics use yarn rates'} to review.`;
}

// ₹ with the sign in front, as the other cards show it: −₹7,231 (fmt.rs alone would give ₹-7,231)
const signed = (f) => (v) => (v === null || v === undefined ? f(v) : v < 0 ? `−${f(-v)}` : f(v));

const pct = (v) => (v === null || v === undefined ? '—' : `${fmt.n(v, Math.abs(v % 1) > 1e-9 ? 1 : 0)}%`);

// Formats, matching the screens.
export const T = {
  pick: signed(fmt.pick), // ₹0.412           realisation and cost per pick
  sPick: fmt.signedPick, // +₹0.012 / −₹0.040 profit per pick
  rs: signed((v) => fmt.rs(v)), // ₹45.00           per metre, per kg costs
  rs0: signed((v) => fmt.rs(v, 0)), // ₹12,345          per day, order totals
  rate: signed(fmt.rate), // ₹118             yarn and sale rates as typed
  spin: fmt.spin, // +₹0.00012        spindle profit
  int: fmt.int, // 6,000            ends, metres per day, spindles, looms
  n1: (v) => fmt.n(v, 1), // GSM, g/m, kg totals
  n2: (v) => fmt.n(v, 2), // kg per loom per day, kg per 100 m
  kg: (v, dp = 1) => (v === null || v === undefined ? '—' : `${fmt.n(v, dp)} kg`),
  m: (v) => (v === null || v === undefined ? '—' : `${fmt.int(v)} m`),
  pct,
  date: fmt.date,
  days: (d) => `${d} ${d === 1 ? 'day' : 'days'}`,
};

// Tone of a signed figure: good above zero, bad below, none at zero or blank.
export const toneOf = (v) => (v === null || v === undefined ? '' : v > 1e-12 ? 'good' : v < -1e-12 ? 'bad' : '');
