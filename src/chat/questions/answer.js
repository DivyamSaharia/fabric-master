// Answering a question (build spec 4.3, 5.1): the checked question → its slots → its card builder → a finished card
// and the fixed history line. Builders come from ./cards/*.js (each exports BUILDERS), gathered here so the files of
// the two app agents never meet. Nothing here writes: no master row, no temporary rate, no learned name.
import { checkQuestion } from '../keys.js';
import { newId } from '../../schema.js';
import { QTYPES, OFF_MENU_SAY, OFFLINE_SAY, OWNER_SAY, BROKEN_SAY } from './types.js';
import { resolveSlots } from './slots.js';
import { card, finishCard, message } from './model.js';
import { questionLine } from './history.js';

const mods = import.meta.glob('./cards/*.js', { eager: true });
export const BUILDERS = Object.assign({}, ...Object.values(mods).map((m) => (m && m.BUILDERS) || {}));

// Change log lines a question may show (I10, section 5.2): an allow-list of types, never Access or Settings lines.
export const LOG_TYPES = ['Fabric', 'Yarn', 'Unit', 'TFO plan'];
export const allowedLog = (entries) => (entries || []).filter((e) => e && LOG_TYPES.includes(e.type));

export function newQDraft(raw, message, extras = {}) {
  return { id: newId('q'), kind: 'question', raw, answers: {}, extras, message: message || '' };
}

export function answerQ(qdraft, id, value) {
  return { ...qdraft, answers: { ...qdraft.answers, [id]: value } };
}

const step = (s) => ({ type: 'question', ...s });

// → a question step (same shape as the edit resolver's) or { type: 'answer', line, card } or { type: 'offmenu' }
export function resolveQuestion(qdraft, qctx) {
  const raw = qdraft.raw || {};
  const type = raw.type;
  const meta = QTYPES[type];
  if (!type || !meta || !BUILDERS[type]) return { type: 'offmenu', line: OFF_MENU_SAY };
  if (meta.owner && !qctx.owner) return step({ id: 'q:owner', kind: 'info', title: OWNER_SAY });
  const extras = qdraft.extras || {};
  for (const n of meta.needs) if (!extras[n]) return step({ id: 'q:offline', kind: 'info', title: OFFLINE_SAY });
  const x = {
    now: qctx.now, reviewDays: qctx.reviewDays, lastSync: qctx.lastSync, copyAt: qctx.copyAt, statusError: qctx.statusError,
    backend: qctx.backend, appVersion: qctx.appVersion, owner: !!qctx.owner, planner: qctx.planner || null,
    log: allowedLog(extras.log), deleted: extras.deleted || [], answers: qdraft.answers || {}, aliases: qctx.aliases || [], at: qctx.at,
  };
  let r;
  let s = null;
  try {
    r = resolveSlots(qdraft, type, qctx);
    if (r.type === 'question') return r;
    s = r.s;
    r = BUILDERS[type](s, qctx.mi, x);
  } catch (e) {
    if (typeof console !== 'undefined' && qctx.debug) console.error(e);
    return { type: 'answer', line: questionLine(type, s || {}), card: finishCard(card(type, { blocks: [message(BROKEN_SAY, 'amber')] }), type, x), broken: true };
  }
  if (r && r.ask) return r.ask.type === 'question' ? r.ask : step(r.ask);
  if (!r || !r.blocks) return { type: 'answer', line: questionLine(type, s), card: finishCard(card(type, { blocks: [message(BROKEN_SAY, 'amber')] }), type, x), broken: true };
  const c = finishCard({ ...r, notes: [...(r.notes || []), ...((s && s.notes) || [])] }, type, x);
  return { type: 'answer', line: questionLine(type, s), card: c };
}

// A drill-down (H6) or any fixed-code run of a type from raw AI-shape slots: checked like an AI answer, then resolved.
export function answerDirect(type, rawSlots, qctx, extras = {}) {
  const raw = checkQuestion({ ...(rawSlots || {}), type });
  const qdraft = newQDraft(raw, '', extras);
  return { qdraft, step: resolveQuestion(qdraft, qctx) };
}
