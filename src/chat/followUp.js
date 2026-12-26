// What he types while a card for something already in the master is open (1.49.2): "pick 74" after the menu's Edit a
// fabric, "190 from 5 Dec" after Change a yarn rate, "make it 90" while a Changes card is open. Fixed code only.
import { readWarpJob, silentPick } from './keys.js';
import { readText, splitLine } from './reader.js';
import { fullConstruction, labelOf, newDraft, tidy } from './resolver.js';

const NUMBER = /^(?:₹|rs\.?\s)?\s*\d+(?:\.\d+)?\s*(?:"|″|''|%|inch(?:es)?|in\.?|ends|picks?|rpm|d)?$/i;
const NUMBERS = ['pick', 'rs', 'price', 'loom_rpm', 'ends'];
const FIELD = { warp: 'warp_yarn', weft: 'weft_yarn' };

// one part, "pick 74" or "change the pick to 74" → a change, or null when it is not surely one
function onePart(part, item) {
  const s = part.trim().replace(/^(?:make|set|change)\s+(?:the\s+|its\s+)?/i, '');
  const vatav = s.match(/^vatav\s*(?:to|[:=-])?\s*(\d+(?:\.\d+)?)\s*%?$/i);
  if (vatav) return { item, field: 'vatav', how: 'set', value: vatav[1], side: '' };
  const kv = splitLine(s);
  if (!kv) return null;
  const value = kv.value.replace(/^(?:to|is)\s+/i, '').trim();
  const { field } = kv;
  if (!value || ['weight', 'border', 'greige_width'].includes(field)) return null;
  if (NUMBERS.includes(field) && !NUMBER.test(value)) return null;
  if (field === 'warp_job' && !(readWarpJob(value) || {}).basis) return null;
  if (FIELD[field] && /[,;=]|\s\+\s/.test(value)) return null; // several yarns: the assistant or the editor
  return { item, field: FIELD[field] || field, how: 'set', value, side: '' };
}

// "pick 74, reed 88" or one a line → changes for that item; null when any part is not surely a change
export function editLines(message, item) {
  const read = (parts) => {
    const list = parts.filter((p) => p.trim()).map((p) => onePart(p, item));
    return list.length && list.every(Boolean) ? list : null;
  };
  const text = String(message || '');
  return read(text.split(/\n/)) || read(text.split(/[,;\n]/));
}

// "190", "₹190/kg", "190 from 5 Dec" → { rate, date }
export function rateLine(message) {
  const m = String(message || '').trim().match(/^(?:₹|rs\.?)?\s*(\d+(?:\.\d+)?)\s*(?:\/|per)?\s*(?:kg)?(?:\s+(?:from|on|since)\s+(.+))?$/i);
  return m ? { rate: m[1], date: m[2] || '' } : null;
}

// a whole construction, or lines with another quality's name on top: a new request, never changes to the item of the open card
const ownRequest = (message, changes) => {
  const p = readText(message);
  if (p.action === 'fabric' && p.fabrics.some(fullConstruction)) return true;
  return changes.some((c) => c.field === 'name') && !/^\s*(?:(?:change|set|make)\s+(?:the\s+|its\s+)?)?(?:re)?name\b/i.test(message);
};

// the item an open Changes card is about, as he or the master words it
export function draftItem(draft, idx) {
  if (!draft || draft.kind !== 'changes') return '';
  const picked = idx.fabricsById[draft.raw._pickFabric];
  if (picked) return labelOf(picked);
  return ((draft.raw.changes || [])[0] || {}).item || '';
}

const idOf = (text, idx) => {
  const f = silentPick(text, 'fabric', Object.values(idx.fabricsById)) || silentPick(text, 'yarn', Object.values(idx.yarnsById));
  return f ? f.id : '';
};

// true when the message's edit names something other than what the open draft is about, so it is a new request
export function namesAnother(draft, changes, idx) {
  const names = [...new Set((changes || []).map((c) => tidy(c.item)).filter(Boolean))];
  if (!names.length) return false;
  if (draft.kind === 'fabric') { // a construction card: only another fabric of the master counts, yarn names belong to the card
    const r = draft.raw || {};
    const own = [tidy(r.name), tidy(`${r.name} ${r.rs}`)];
    return names.some((n) => {
      if (own.includes(n)) return false;
      const f = silentPick(n, 'fabric', Object.values(idx.fabricsById));
      return !!f && f.id !== draft._target && tidy(f.base_name || f.name) !== own[0];
    });
  }
  if (draft.kind !== 'changes') return true;
  const item = draftItem(draft, idx);
  return names.some((n) => n !== tidy(item) && idOf(n, idx) !== (idOf(item, idx) || 'none'));
}

// the open Changes card with the new values in it: a field typed again replaces the earlier value
export function addToChanges(draft, changes, idx) {
  const item = draftItem(draft, idx);
  const mine = changes.map((c) => ({ ...c, item }));
  const kept = (draft.raw.changes || []).filter((o) => !mine.some((n) => n.field === o.field && (n.side || '') === (o.side || '')));
  const raw = { ...draft.raw, action: 'draft', changes: [...kept, ...mine] };
  delete raw._pickFabric;
  return newDraft('changes', raw, draft.answers.item ? { answers: { item: draft.answers.item } } : {});
}

// An answer in words to a card that asks for one: the next draft, or null when the words need the assistant.
// basic: no assistant now, so an open Changes card takes plain lines too.
export function answerInWords(draft, message, idx, { basic = false } = {}) {
  if (!draft) return null;
  if (draft.kind === 'rates' && draft.raw._pickYarn) {
    const r = rateLine(message);
    const yarn = idx.yarnsById[draft.raw._pickYarn];
    return r && yarn ? newDraft('rates', { rates: [{ yarn: yarn.name, ...r }], changes: [] }) : null;
  }
  if (draft.kind === 'changes' && (draft.raw._pickFabric || basic) && draftItem(draft, idx)) {
    const changes = editLines(message, draftItem(draft, idx));
    return changes && !ownRequest(message, changes) ? addToChanges(draft, changes, idx) : null;
  }
  return null;
}
