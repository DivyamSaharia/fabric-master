// Helpers for agent A's card tests (F, O, C): build a card through resolveQuestion from a canned question.
import { checkQuestion } from '../keys.js';
import { masterIndex } from './index.js';
import { newQDraft, resolveQuestion } from './answer.js';
import { tablesB, TODAY } from './cards.b.fixture.js';

export function ask(type, slots, { tables = tablesB(), answers = {}, extras = {}, owner = true } = {}) {
  const mi = masterIndex(tables);
  const qd = { ...newQDraft(checkQuestion({ ...slots, type }), '', extras), answers };
  return resolveQuestion(qd, { mi, aliases: [], now: TODAY, reviewDays: 30, lastSync: '2026-12-12T04:11:00Z', owner, planner: null, at: '2026-12-12T05:00:00Z' });
}
export const cardOf = (type, slots, opt) => {
  const r = ask(type, slots, opt);
  if (r.type !== 'answer') throw new Error(`${type}: ${JSON.stringify(r).slice(0, 300)}`);
  return r.card;
};
export const kvRow = (c, label) => c.blocks.filter((b) => b.kind === 'kv').flatMap((b) => b.rows).find((r) => r.label === label);
export const sideRow = (c, label) => c.blocks.filter((b) => b.kind === 'side').flatMap((b) => b.rows).find((r) => r.label === label);
export const msg = (c) => c.blocks.filter((b) => b.kind === 'message').map((b) => b.text).join(' | ');
