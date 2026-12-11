// Small helpers shared by the L, Y, U, P, H and A card builders: the ask steps a builder may return, today's date
// and the plan a P-type question is about. No builders here (the card loader reads every file of this folder).
import { todayIst } from '../../../planner.js';

export const BUILDERS = {};

// A question step, the same shape as the edit resolver's (chat.jsx draws it).
export const step = (q) => ({ type: 'question', ...q });
export const info = (title, text) => step({ id: 'q:info', kind: 'info', title, ...(text ? { text } : {}) });
export const choice = (id, title, options) => step({ id, kind: 'choice', title, options });
export const ask = (s) => ({ ask: s });

// Today as yyyy-mm-dd (India), from x.now (a day, an ISO time or a Date).
export function dayOf(x) {
  const n = x && x.now;
  if (typeof n === 'string' && /^\d{4}-\d\d-\d\d$/.test(n)) return n;
  const d = n ? new Date(n) : new Date();
  return todayIst(isNaN(d.getTime()) ? new Date() : d);
}

// One unit of a list: the only one, the one picked in answer to "Which unit?", or { ask } for a pick list.
export function unitChoice(units, x, title = 'Which unit?') {
  if (units.length === 1) return { unit: units[0] };
  const ans = x && x.answers && x.answers['q:unit'];
  const hit = units.find((u) => u.id === ans);
  if (hit) return { unit: hit };
  return ask(choice('q:unit', title, units.map((u) => ({ value: u.id, label: u.name }))));
}
