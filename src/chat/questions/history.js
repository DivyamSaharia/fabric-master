// The history rule for questions (build spec section 3, catalogue rule 5): what the next AI call may see.
// A question's bubble is a fixed line made only from the type's title and the fabric or yarn names asked about (both
// already in the names list the AI is sent). Cards (kind 'answer') are never sent; no unit, plan, person, date, typed
// number or figure is ever in the line.
import { labelOf } from '../resolver.js';
import { TITLE } from './types.js';

const FABRIC_LINE = /^(F\d+|O\d+|C1|C2|P8|H1|H3)$/;
const YARN_LINE = /^(L1|C6|F8|F10|F19|O3|Y\d+|U4|H1|H3)$/;

export function questionLine(type, s = {}) {
  const title = TITLE[type] || 'Answer';
  let subject = '';
  if (FABRIC_LINE.test(type) && s.fabrics && s.fabrics.length) subject = s.fabrics.map((f) => labelOf(f)).join(' · ');
  else if (YARN_LINE.test(type) && s.yarn) subject = String(s.yarn.name || '');
  let line = subject ? `${title}: ${subject}` : title;
  line = line.replace(/₹\s*[\d,.]+/g, '').replace(/\s+/g, ' ').trim();
  return line.slice(0, 120);
}

// What the AI is sent as history: his typed messages and the assistant's fixed `say` lines, never a card, last 7.
export function historyFor(msgs) {
  return (msgs || [])
    .filter((m) => m && ((m.role === 'user' && m.text) || (m.role === 'assistant' && m.kind === 'say' && m.text && !('card' in m))))
    .slice(-7)
    .map((m) => ({ role: m.role, text: m.text }));
}
