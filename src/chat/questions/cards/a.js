// Chatbot questions A1–A4: help with the app (build spec 5.4). Pure builders (s, mi, x) → card | { ask }.
// They read the app's own places, the Guide and this device's sync state; nothing here reads people or settings.
import { WHATS_NEW, WORDS, searchTopics, topicById, wordFor } from '../../../guide/topics.js';
import { buildSearchIndex, searchPlaces } from '../../../search.js';
import { tidy } from '../../resolver.js';
import { card, kv, list, message } from '../model.js';
import { ask, info } from './_shared.js';

const GUIDE = { label: 'Open the Guide', to: '/guide' };
const STOP = new Set(['where', 'how', 'do', 'i', 'the', 'a', 'to', 'is', 'find', 'see', 'kaha', 'kaise', 'kya', 'hai', 'karu']);
const plain = (t) => String(t || '').replace(/\*\*|\[\[|\]\]/g, '');
const words = (text) => String(text || '').toLowerCase().replace(/[?!.,]/g, ' ').split(/\s+/).filter(Boolean);

// ---------- A1 Where is it ----------
// What's new holds every release note, so it matches almost any words: it is left out unless "new" is asked for
// (A3 answers that).
export function placesFor(text, mi) {
  const wantsNew = /\b(new|naya|naye)\b/i.test(String(text || ''));
  const items = buildSearchIndex(mi, null).filter((it) => wantsNew || it.id !== 'g:new');
  let hits = searchPlaces(items, text, 5);
  if (hits.length) return hits;
  const rest = words(text).filter((w) => !STOP.has(w));
  if (!rest.length) return [];
  hits = searchPlaces(items, rest.join(' '), 5);
  if (hits.length) return hits;
  const out = [];
  for (const w of rest) {
    for (const it of searchPlaces(items, w, 5)) if (!out.some((o) => o.id === it.id)) out.push(it);
  }
  return out.slice(0, 5);
}

function A1(s, mi) {
  const text = String(s.words || '').trim();
  if (!text) return ask(info('What are you looking for? Ask again like "where do I enter reed stock".'));
  const hits = placesFor(text, mi);
  return card('A1', {
    blocks: [hits.length
      ? list(hits.map((it) => ({ label: it.label, sub: [it.kind, plain(it.sub)].filter(Boolean).join(' · '), to: it.go })))
      : message(`Nothing matches "${text}". Try the search on Fabrics, or the Guide.`)],
    links: [GUIDE],
  });
}

// ---------- A2 What it means ----------
export function meaningOf(text) {
  const exact = wordFor(String(text || '').trim());
  if (exact) return { word: exact };
  const t = tidy(text);
  const inside = WORDS.filter(([w]) => t && (` ${t} `.includes(` ${tidy(w)} `) || tidy(w).includes(t))).sort((a, b) => b[0].length - a[0].length);
  if (inside.length) return { word: inside[0] };
  const rest = words(text).filter((w) => !STOP.has(w) && !['what', 'means', 'mean', 'meaning', 'matlab', 'of', 'per'].includes(w));
  const topics = rest.length ? searchTopics(rest.join(' ')) : [];
  return topics.length ? { topic: topics[0] } : {};
}

function A2(s) {
  const text = String(s.words || '').trim();
  if (!text) return ask(info('Which word or figure? Ask again like "what is VATAV".'));
  const m = meaningOf(text);
  const wordsTopic = topicById('words');
  if (m.word) {
    return card('A2', {
      title: `What it means: ${m.word[0]}`,
      blocks: [message(`${m.word[0]}: ${plain(m.word[1])}`)],
      links: [wordsTopic ? { label: wordsTopic.title, to: `/guide/${wordsTopic.id}` } : GUIDE],
    });
  }
  if (m.topic) {
    return card('A2', {
      title: `What it means: ${text}`,
      blocks: [message(`${m.topic.title}: ${plain(m.topic.purpose)}`)],
      notes: ['The Guide topic that covers it.'],
      links: [{ label: `Open ${m.topic.title}`, to: `/guide/${m.topic.id}` }],
    });
  }
  return card('A2', {
    title: `What it means: ${text}`,
    blocks: [message(`No meaning of "${text}" is in the Guide.`)],
    links: [wordsTopic ? { label: wordsTopic.title, to: `/guide/${wordsTopic.id}` } : GUIDE],
  });
}

// ---------- A3 What's new ----------
function A3() {
  return card('A3', {
    blocks: [list(WHATS_NEW.slice(0, 5).map(([v, text]) => ({ label: v, sub: plain(text) })))],
    links: [{ label: "Settings · What's new", to: '/guide/new' }],
  });
}

// ---------- A4 Is the data up to date ----------
const when = (v) => {
  const d = new Date(v);
  return isNaN(d.getTime()) ? String(v) : d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
};

function A4(s, mi, x) {
  return card('A4', {
    blocks: [kv([
      { label: 'Last sync', value: x.lastSync ? when(x.lastSync) : 'Never' },
      { label: 'Last full load', value: x.copyAt ? `Saved copy on this device, ${when(x.copyAt)}` : 'Not saved yet' },
      { label: 'App version', value: String(x.appVersion || '—') },
      { label: 'Script version', value: x.backend === null || x.backend === undefined || x.backend === '' ? '—' : String(x.backend) },
      { label: 'Connection', value: x.statusError ? `No connection: ${x.statusError}` : 'Connected', tone: x.statusError ? 'amber' : '' },
      { label: 'Saves', value: 'Every save goes to the Sheet first; none wait on this device.' },
    ])],
    notes: ['To load everything again, open Settings and tap Reload from the Sheet.'],
    links: [{ label: 'Open Settings', to: '/settings' }],
  });
}

export const BUILDERS = { A1, A2, A3, A4 };
