// Two backends with the same interface:
// - demo: data kept on this phone (localStorage + IndexedDB), seeded with sample data
// - sheet: your Google Sheet through the Apps Script web app in backend/Code.gs
import { local, blobs } from './storage.js';
import { sampleTables } from './sampleData.js';
import { emptyTables, TABLE_NAMES } from './schema.js';
import { WARP_JOB_CHAT, checkProposal, fabricKeyText, yarnKey } from './chat/keys.js';
import { readText } from './chat/reader.js';

const DEMO_KEY = 'fm.demo.v1';
const NAMES_KEY = 'fm.sheetNames.v1';
const DEMO_REVIEW_KEY = 'fm.demo.reviewDays.v1';
const DEMO_DELETED_KEY = 'fm.demo.deleted.v1';
const DEMO_CHAT_NAMES_KEY = 'fm.demo.chatNames.v1';
const DEMO_AI_KEY = 'fm.demo.ai.v1';
export const BACKEND_VERSION = 17; // demo mode: features are switched by mode, not by this number

// Same checks as backend v16 (Code.gs checkSave_ / reviewer_), so the demo behaves like the Sheet.
function localDay(offset = 0) {
  const d = new Date(Date.now() + offset * 86400000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function checkRateSave(tables, ops) {
  const limit = localDay(1);
  const blank = (v) => v === '' || v === null || v === undefined;
  const ids = new Set((tables.YarnRates || []).map((r) => r.id));
  for (const op of ops) {
    if (op.op !== 'upsert' || op.table !== 'YarnRates') continue;
    for (const r of op.rows || []) {
      for (const h of ['effective_date', 'reviewed_on']) {
        const d = blank(r[h]) ? '' : String(r[h]).slice(0, 10);
        if (/^\d{4}-\d\d-\d\d$/.test(d) && d > limit) throw new Error(`A yarn rate can't be dated after today (${d}).`);
      }
      if (r.id && !ids.has(r.id) && (blank(r.yarn_id) || blank(r.rate))) throw new Error('That rate no longer exists.');
    }
  }
}

// Same checks as backend v17 checkSave_ (B1, S9, S10), so the demo refuses what the Sheet refuses.
const CHAT_TABLES = new Set(['Yarns', 'YarnRates', 'TfoSpeeds', 'Fabrics', 'FabricYarns', 'Assignments', 'SaleRates', 'FabricReeds', 'WarpJobs']);

// Same reed checks as backend v18 checkReeds_ (1.43.0): whole reed counts 20–200, whole stock of 0 or more, one row per
// fabric and reed count and per unit, width and reed count, judged on the tables as they will be after the request.
function checkReedSave(tables, up, del) {
  const spec = [
    ['FabricReeds', (r) => `${r.fabric_id}#${Number(r.reed_count)}`, 'This reed is already on the fabric: '],
    ['ReedStock', (r) => `${r.unit_id}#${Number(r.width_cm)}#${Number(r.reed_count)}`, 'This reed is already in the stock of that loom width: '],
  ];
  for (const [tab, keyOf, msg] of spec) {
    const rows = up[tab] || [];
    if (!rows.length) continue;
    for (const r of rows) {
      if ('reed_count' in r) {
        const n = Number(r.reed_count);
        if (r.reed_count === '' || r.reed_count === null || !Number.isInteger(n) || n < 20 || n > 200) throw new Error(`A reed count is a whole number from 20 to 200 (${r.reed_count}).`);
      }
      if (tab === 'ReedStock' && 'qty' in r) {
        const q = Number(r.qty);
        if (r.qty === '' || r.qty === null || !Number.isInteger(q) || q < 0) throw new Error(`Reeds in stock is a whole number of 0 or more (${r.qty}).`);
      }
    }
    const byId = new Map((tables[tab] || []).map((r) => [String(r.id), r]));
    for (const id of del[tab] || []) byId.delete(id);
    for (const r of rows) byId.set(String(r.id), { ...(byId.get(String(r.id)) || {}), ...r });
    const seen = new Set();
    for (const r of byId.values()) {
      if (r.reed_count === '' || r.reed_count === null || r.reed_count === undefined) continue;
      const k = keyOf(r);
      if (seen.has(k)) throw new Error(`${msg}${r.reed_count}.`);
      seen.add(k);
    }
  }
}
// Same checks as backend v21 checkWarpJobs_ (1.48.0): a known basis, a rate above zero (none for in-house), a date that is
// there and not after today, and a fabric that exists.
function checkWarpJobSave(tables, up) {
  const rows = up.WarpJobs || [];
  if (!rows.length) return;
  const limit = localDay(1);
  const byId = new Map((tables.WarpJobs || []).map((r) => [String(r.id), r]));
  const fabs = new Set([...(tables.Fabrics || []), ...(up.Fabrics || [])].map((f) => String(f.id)));
  for (const r of rows) {
    const m = { ...(byId.get(String(r.id)) || {}), ...r };
    if (!['kg', 'metre', 'in-house'].includes(m.basis)) throw new Error('An outside warping charge is per kg, per metre or in-house.');
    if (m.basis !== 'in-house' && !(Number(m.rate) > 0)) throw new Error('An outside warping charge is a number above zero.');
    const d = String(m.effective_date || '').slice(0, 10);
    if (!/^\d{4}-\d\d-\d\d$/.test(d)) throw new Error('An outside warping charge needs the date it starts from.');
    if (d > limit) throw new Error(`An outside warping charge can't be dated after today (${d}).`);
    if (!fabs.has(String(m.fabric_id || ''))) throw new Error('That fabric no longer exists.');
  }
}
const fabricLabelDemo = (f) => {
  const rs = Number(f.reed_space_in);
  const head = String(f.name || '').trim();
  const tail = Number.isFinite(rs) && !new RegExp(`\\s${Math.round(rs)}$`).test(head) ? ` ${Math.round(rs)}` : '';
  return `${head}${tail}${String(f.finish).toUpperCase() === 'RFD' ? ' (RFD)' : ''}`;
};
export function checkSaveV17(tables, ops, { via, expect } = {}) {
  checkRateSave(tables, ops);
  const blank = (v) => v === '' || v === null || v === undefined;
  const up = {}, del = {};
  for (const op of ops) {
    if (!['upsert', 'delete'].includes(op.op)) throw new Error(`Unknown op ${op.op}`);
    if (!TABLE_NAMES.includes(op.table)) throw new Error(`Unknown table ${op.table}`);
    if (via === 'chat' && !CHAT_TABLES.has(op.table)) throw new Error(`The chat can't change ${op.table}.`);
    if (op.op === 'upsert') { for (const r of op.rows || []) if (!r || !r.id) throw new Error(`Row without id in ${op.table}`); up[op.table] = [...(up[op.table] || []), ...(op.rows || [])]; }
    else del[op.table] = [...(del[op.table] || []), ...(op.ids || []).map(String)];
  }
  if (via === 'chat') for (const t of Object.keys(del)) if (t !== 'FabricYarns' && t !== 'Assignments') throw new Error(`The chat can't remove rows from ${t}.`);
  checkReedSave(tables, up, del);
  checkWarpJobSave(tables, up);
  const yarnById = Object.fromEntries((tables.Yarns || []).map((y) => [y.id, y]));
  const fabById = Object.fromEntries((tables.Fabrics || []).map((f) => [f.id, f]));
  for (const e of expect || []) {
    const cur = e.table === 'Yarns' ? yarnById[e.id] : fabById[e.id];
    if (!cur) throw new Error(`That ${e.table === 'Yarns' ? 'yarn' : 'fabric'} no longer exists. Look again.`);
    if (String(cur.updated_at || '') !== String(e.updated_at || '')) throw new Error('Changed on another device. Look again.');
  }
  const yKeys = new Map((tables.Yarns || []).filter((y) => y.name).map((y) => [yarnKey(y.name), y]));
  const seenY = new Set();
  for (const r of up.Yarns || []) {
    const cur = yarnById[r.id];
    const renamed = cur && 'name' in r && String(r.name || '').trim() !== String(cur.name || '').trim();
    if (cur && !renamed) continue;
    if (!('name' in r) || blank(r.name)) { if (!cur) throw new Error('A yarn needs a name.'); continue; }
    const k = yarnKey(r.name);
    const other = yKeys.get(k);
    if (other && other.id !== r.id) throw new Error(`This yarn is already in the master: ${other.name}`);
    if (seenY.has(k)) throw new Error(`The same yarn is added twice: ${r.name}`);
    seenY.add(k);
  }
  const fKeys = new Map((tables.Fabrics || []).filter((f) => f.name).map((f) => [fabricKeyText(f.name, f.reed_space_in, f.finish), f]));
  const seenF = new Set();
  const normv = (v) => (blank(v) ? '' : String(Number.isFinite(Number(v)) && String(v).trim() !== '' ? Number(v) : v));
  for (const r of up.Fabrics || []) {
    const cur = fabById[r.id];
    const merged = cur ? { ...cur, ...r } : r;
    if (cur && ['name', 'reed_space_in', 'finish'].every((h) => !(h in r) || normv(r[h]) === normv(cur[h]))) continue;
    if (blank(merged.name)) { if (!cur) throw new Error('A fabric needs a name.'); continue; }
    const k = fabricKeyText(merged.name, merged.reed_space_in, merged.finish);
    const other = fKeys.get(k);
    if (other && other.id !== r.id) throw new Error(`This fabric is already in the master: ${fabricLabelDemo(other)}`);
    if (seenF.has(k)) throw new Error(`The same fabric is added twice: ${fabricLabelDemo(merged)}`);
    seenF.add(k);
  }
  const newY = new Set((up.Yarns || []).map((r) => r.id)), newF = new Set((up.Fabrics || []).map((r) => r.id));
  const yarnThere = (id) => !blank(id) && (yarnById[id] || newY.has(id));
  const fabThere = (id) => !blank(id) && (fabById[id] || newF.has(id));
  const lineById = Object.fromEntries((tables.FabricYarns || []).map((l) => [l.id, l]));
  const speedById = Object.fromEntries((tables.TfoSpeeds || []).map((l) => [l.id, l]));
  const rateById = Object.fromEntries((tables.YarnRates || []).map((l) => [l.id, l]));
  for (const [table, rows, byId] of [['FabricYarns', up.FabricYarns || [], lineById], ['YarnRates', up.YarnRates || [], rateById], ['TfoSpeeds', up.TfoSpeeds || [], speedById]]) {
    for (const r of rows) {
      const cur = byId[r.id];
      if ((!cur || ('yarn_id' in r && String(r.yarn_id || '') !== String(cur.yarn_id || ''))) && 'yarn_id' in r && !yarnThere(r.yarn_id)) throw new Error('That yarn no longer exists.');
      if (table === 'FabricYarns' && (!cur || ('fabric_id' in r && String(r.fabric_id || '') !== String(cur.fabric_id || ''))) && !fabThere(r.fabric_id)) throw new Error('That fabric no longer exists.');
    }
  }
  if (via === 'chat') {
    const saved = new Set((up.Fabrics || []).map((r) => r.id));
    for (const id of del.FabricYarns || []) { const l = lineById[id]; if (l && !saved.has(l.fabric_id)) throw new Error("The chat can't remove yarn lines of another fabric."); }
    for (const id of del.Assignments || []) { const a = (tables.Assignments || []).find((x) => x.id === id); if (a && !saved.has(a.fabric_id)) throw new Error("The chat can't remove unit links of another fabric."); }
  }
  if ((del.Yarns || []).length) {
    const goneLines = new Set(del.FabricYarns || []), goneFabs = new Set(del.Fabrics || []), goneYarns = new Set(del.Yarns || []);
    for (const id of del.Yarns) {
      const y = yarnById[id];
      if (!y) continue;
      const used = (tables.FabricYarns || []).filter((l) => l.yarn_id === id && !goneLines.has(l.id) && fabById[l.fabric_id] && !goneFabs.has(l.fabric_id));
      if (used.length) throw new Error(`${y.name} is still used by ${fabricLabelDemo(fabById[used[0].fabric_id])}${used.length > 1 ? ` and ${used.length - 1} more` : ''}.`);
      const kids = (tables.Yarns || []).filter((t) => t.base_yarn_id === id && !goneYarns.has(t.id));
      if (kids.length) throw new Error(`${y.name} is the base yarn of ${kids[0].name}${kids.length > 1 ? ` and ${kids.length - 1} more` : ''}.`);
    }
  }
}
function fillReviewer(tables, ops, who) {
  const byId = new Map((tables.YarnRates || []).map((r) => [r.id, r]));
  return ops.map((op) => {
    if (op.op !== 'upsert' || op.table !== 'YarnRates') return op;
    return {
      ...op,
      rows: op.rows.map((r) => {
        const { reviewed_by: _ignored, ...row } = r;
        if (!('reviewed_on' in row)) return row;
        const cur = byId.get(row.id);
        if (cur && String(cur.reviewed_on || '') === String(row.reviewed_on || '')) return row;
        return { ...row, reviewed_by: row.reviewed_on ? who : '' };
      }),
    };
  });
}

// Merge confirmed planning-sheet names into a list (same unit + width + text replaces).
export function mergeNames(list, rows) {
  const out = [...list];
  const k = (r) => `${r.unit_id}|${Number(r.width_cm)}|${r.sheet_text}`;
  for (const r of rows) {
    const at = out.findIndex((x) => k(x) === k(r));
    const row = { unit_id: r.unit_id, width_cm: Number(r.width_cm), sheet_text: r.sheet_text, fabric_id: r.fabric_id, fabric_name: r.fabric_name || '' };
    if (at >= 0) out[at] = row;
    else out.push(row);
  }
  return out;
}

export function applyOps(tables, ops) {
  const next = { ...tables };
  for (const op of ops) {
    const rows = next[op.table] ? [...next[op.table]] : [];
    if (op.op === 'upsert') {
      const pos = new Map(rows.map((r, i) => [r.id, i]));
      for (const row of op.rows) {
        if (pos.has(row.id)) rows[pos.get(row.id)] = { ...rows[pos.get(row.id)], ...row };
        else {
          pos.set(row.id, rows.length);
          rows.push(row);
        }
      }
    } else if (op.op === 'delete') {
      const ids = new Set(op.ids);
      for (let i = rows.length - 1; i >= 0; i--) if (ids.has(rows[i].id)) rows.splice(i, 1);
    }
    next[op.table] = rows;
  }
  return next;
}

function stamp(ops) {
  const ts = new Date().toISOString();
  return ops.map((op) => (op.op === 'upsert' ? { ...op, rows: op.rows.map((r) => ({ ...r, updated_at: ts })) } : op));
}

async function notInDemo() {
  throw new Error('Connect your Google Sheet first.');
}

function aiSettings() {
  return { on: true, pictures: true, deletes: true, dailyCap: 60, monthBudget: 20, offFor: [], model: 'demo', modelRetry: 'demo', hasKey: true, promptVersion: 'demo', ...(local.get(DEMO_AI_KEY, {}) || {}) };
}

// Demo mode's canned AI: the basic reader reads constructions; a few plain-word forms are read by rules; the rest is outside.
// Demo mode's canned questions (1.44.0, build spec 8.8). Each message shape maps to one question type with its slots as
// written; checkProposal checks it like a real answer. Returns null when the message is not one of these shapes.
const Q = (type, slots = {}) => checkProposal({ action: 'question', question: { type, ...slots } }).proposal;
export function demoQuestion(m) {
  const t = m.replace(/[?.!]+$/, '').trim();
  let d;
  if (/\band make\b/i.test(t)) return checkProposal({ action: 'question', question: { mixed: 'yes' } }).proposal;
  if (/^weather\b/i.test(t)) return checkProposal({ action: 'outside' }).proposal;
  if (/^average rs of all fabrics$/i.test(t)) return Q('', { outside: '' });
  if (/^pending orders\b/i.test(t)) return Q('', { outside: 'not_in_app' });
  if ((d = t.match(/^realisation of (.+)$/i))) return Q('F1', { fabrics: [d[1]] });
  if ((d = t.match(/^profit of (.+?)(?: at (.+))?$/i))) return Q('F2', { fabrics: [d[1]], unit: d[2] || '' });
  if ((d = t.match(/^gsm of (.+)$/i))) return Q('F16', { fabrics: [d[1]] });
  if (WARP_JOB_CHAT && (d = t.match(/^outside warping of (.+)$/i))) return Q('F28', { fabrics: [d[1]] });
  if ((d = t.match(/^construction of (.+)$/i))) return Q('F15', { fabrics: [d[1]] });
  if ((d = t.match(/^what if (.+?) at (.+)$/i))) return Q('F7', { fabrics: [d[1]], numbers: { rate: d[2] } });
  if ((d = t.match(/^minimum price for (.+)$/i))) return Q('F11', { fabrics: [d[1]] });
  if ((d = t.match(/^rm cost of (.+)$/i))) return Q('F12', { fabrics: [d[1]] });
  if ((d = t.match(/^rates of (.+)$/i))) return Q('F14', { fabrics: [d[1]] });
  if ((d = t.match(/^compare (.+?) and (.+)$/i))) return Q('C1', { fabrics: [d[1], d[2]] });
  if ((d = t.match(/^top (\S+)$/i))) return Q('C3', { numbers: { n: d[1] } });
  if ((d = t.match(/^which fabrics use (.+)$/i))) return Q('L1', { yarn: d[1] });
  if ((d = t.match(/^looms of (.+)$/i))) return Q('U2', { unit: d[1] });
  if (/^latest plan totals$/i.test(t)) return Q('P2', { plans: ['latest'] });
  if ((d = t.match(/^who changed (.+)$/i))) return Q('H1', { fabrics: [d[1]] });
  if ((d = t.match(/^where do i (.+)$/i))) return Q('A1', { words: d[1] });
  if (/^what is new$/i.test(t)) return Q('A3');
  if ((d = t.match(/^(.+?) rate$/i))) return Q('Y1', { yarn: d[1] });
  return null;
}

export function demoProposal(message) {
  const m = String(message || '').trim();
  const low = m.toLowerCase();
  let d;
  const asked = demoQuestion(m);
  if (asked) return asked;
  if ((d = low.match(/^(?:delete|remove)\s+(?:the\s+)?(?:(fabric|yarn)\s+)?(.+)$/))) return checkProposal({ action: d[1] === 'yarn' ? 'delete_yarn' : 'delete_fabric', delete: { kind: d[1] || '', item: d[2] }, say: 'I read this as a delete. Check the card.' }).proposal;
  if ((d = low.match(/^restore\s+(.+)$/))) return checkProposal({ action: 'restore', delete: { kind: '', item: d[1] }, say: 'I read this as a restore.' }).proposal;
  if ((d = m.match(/^(?:make|set|change)\s+(.+?)\s+(pick|ppi|rs|reed|price|weave)\s+(?:to\s+)?(.+)$/i))) return checkProposal({ action: 'draft', changes: [{ item: d[1], field: d[2].toLowerCase() === 'ppi' ? 'pick' : d[2].toLowerCase(), how: 'set', value: d[3] }], say: 'I read this as a change to the open draft.' }).proposal;
  // "<fabric> outside warping 30/kg from 1 Dec", "<fabric> outside warping in-house"
  if (WARP_JOB_CHAT && (d = m.match(/^(.+?)\s+outside warping\s+(.+?)(?:\s+from\s+(.+))?$/i))) return checkProposal({ action: 'draft', changes: [{ item: d[1], field: 'warp_job', how: 'set', value: d[2] }, ...(d[3] ? [{ item: d[1], field: 'warp_job_date', how: 'set', value: d[3] }] : [])], say: '' }).proposal;
  // a short "<fabric> price 62" / "… rpm 650" / "… vatav 3" is read as an edit, as the real assistant sometimes does
  if ((d = m.match(/^(.+?)\s+(price|rpm|vatav)\s+(?:₹\s*)?(\d+(?:\.\d+)?)\s*%?$/i))) return checkProposal({ action: 'draft', changes: [{ item: d[1], field: { price: 'price', rpm: 'loom_rpm', vatav: 'vatav' }[d[2].toLowerCase()], how: 'set', value: d[3] }], say: '' }).proposal;
  if ((d = m.match(/^([+-]\s*\d+(?:\.\d+)?)\s*%?\s+on\s+(.+)$/i))) return checkProposal({ action: 'rates', changes: [{ item: d[2], field: 'rate', how: /%/.test(d[1]) ? 'percent' : 'add', value: d[1].replace(/\s/g, '') }], say: 'I read this as a yarn rate change. Check the card.' }).proposal;
  if ((d = m.match(/^(.+?)\s+(?:is|rate)\s+(?:₹|rs\.?\s*)?(\d+(?:\.\d+)?)(?:\s+from\s+(.+))?$/i))) return checkProposal({ action: 'rates', rates: [{ yarn: d[1], rate: d[2], date: d[3] || '' }], say: 'I read this as a new yarn rate. Check the card.' }).proposal;
  if ((d = m.match(/^add\s+yarn\s+(.+)$/i))) return checkProposal({ action: 'yarn', yarn: { name: d[1] }, say: 'I read this as a new yarn.' }).proposal;
  const read = readText(m);
  if (read.action === 'fabric') return read;
  // a question the canned rules do not know is a question off the menu (type ""), as the real assistant answers it:
  // the app then shows "I can't answer that yet." with its search box. Anything else is outside.
  if (/\?\s*$/.test(m) || /^(what|which|how|who|whose|when|where|why|is|are|does|do|can|show|list|tell|give|kitna|kitne|kitni|kya|kaunsa|kaunse|kaun|kab|kaha|kahan)\b/i.test(m)) return checkProposal({ action: 'question', question: { type: '', outside: '' } }).proposal;
  return checkProposal({ action: 'outside' }).proposal;
}

export function demoBackend() {
  const read = () => {
    const t = local.get(DEMO_KEY);
    if (t) return { ...emptyTables(), ...t };
    const seeded = { ...emptyTables(), ...sampleTables() };
    local.set(DEMO_KEY, seeded);
    return seeded;
  };
  return {
    mode: 'demo',
    async ping() {
      return { ok: true };
    },
    async bootstrap() {
      const ai = aiSettings();
      return { tables: read(), meta: { backend: BACKEND_VERSION, reviewDays: Number(local.get(DEMO_REVIEW_KEY)) || 30, me: { name: 'Demo', role: 'owner' }, ai: { on: ai.on, pictures: ai.pictures, deletes: ai.deletes, left: ai.dailyCap, cap: ai.dailyCap, reason: ai.on ? '' : 'off' } } };
    },
    async batch(ops, extra = {}) {
      const t = read();
      checkSaveV17(t, ops, extra);
      const stamped = stamp(fillReviewer(t, ops, 'Demo'));
      local.set(DEMO_KEY, applyOps(t, stamped));
      return stamped;
    },
    // ---- v17: the Chatbot in demo mode. `ai` answers from the basic reader (never the real API); deletes are kept on this device. ----
    async ai({ message, image, model }) {
      const ai = aiSettings();
      if (!ai.on) return { ok: false, code: 'off', error: 'The assistant is switched off in Settings.' };
      if (image && !ai.pictures) return { ok: false, code: 'off', error: 'Pictures are switched off in Settings.' };
      if (image) return { proposal: checkProposal({ action: 'unclear', say: 'Demo mode cannot read pictures. Type the construction instead.' }).proposal, model: 'demo', left: ai.dailyCap };
      const canned = demoProposal(message);
      return { proposal: canned, model: model === 'retry' ? 'demo-retry' : 'demo', left: ai.dailyCap, usage: { tokensIn: 0, tokensOut: 0 } };
    },
    async chatDelete({ deleteId, kind, id, name, updatedAt, from }) {
      const t = read();
      const table = kind === 'yarn' ? 'Yarns' : 'Fabrics';
      const store = local.get(DEMO_DELETED_KEY, []) || [];
      const entry = store.find((e) => e.deleteId === deleteId);
      if (entry && entry.state === 'restored') throw new Error('This delete was undone, so nothing was deleted.');
      if (entry && entry.state === 'done') return { deleteId, done: true, repeated: true, kind, label: entry.name, counts: entry.counts };
      const item = (t[table] || []).find((r) => r.id === id);
      if (!item) throw new Error(`That ${kind} is not in the master any more.`);
      const label = kind === 'yarn' ? item.name : fabricLabelDemo(item);
      if (from !== 'page' && String(name || '').replace(/\s+/g, ' ').trim().toLowerCase() !== label.replace(/\s+/g, ' ').toLowerCase()) throw new Error(`Type the name exactly as shown: ${label}`);
      if (updatedAt !== undefined && updatedAt !== null && String(item.updated_at || '') !== String(updatedAt || '')) throw new Error('This changed since you looked. Look again.');
      if (kind === 'yarn') {
        const used = (t.FabricYarns || []).filter((l) => l.yarn_id === id && (t.Fabrics || []).some((f) => f.id === l.fabric_id));
        if (used.length) throw new Error(`${label} is used by ${fabricLabelDemo(t.Fabrics.find((f) => f.id === used[0].fabric_id))}. It can't be deleted.`);
        const kids = (t.Yarns || []).filter((y) => y.base_yarn_id === id);
        if (kids.length) throw new Error(`${label} is the base yarn of ${kids[0].name}. It can't be deleted.`);
      }
      const rows = [];
      const take = (tab, pred) => { for (const r of t[tab] || []) if (pred(r)) rows.push({ tab, row: r }); };
      if (kind === 'fabric') { take('FabricYarns', (r) => r.fabric_id === id); take('Assignments', (r) => r.fabric_id === id); take('FabricBeams', (r) => r.fabric_id === id); take('SaleRates', (r) => r.fabric_id === id); take('FabricReeds', (r) => r.fabric_id === id); take('WarpJobs', (r) => r.fabric_id === id); take('Photos', (r) => r.fabric_id === id); }
      else { take('YarnRates', (r) => r.yarn_id === id); take('TfoSpeeds', (r) => r.yarn_id === id); }
      rows.push({ tab: table, row: item });
      const counts = {};
      for (const r of rows) counts[r.tab] = (counts[r.tab] || 0) + 1;
      const ops = Object.entries(rows.reduce((m, r) => { (m[r.tab] ||= []).push(r.row.id); return m; }, {})).map(([tab, ids]) => ({ op: 'delete', table: tab, ids }));
      local.set(DEMO_KEY, applyOps(t, ops));
      local.set(DEMO_DELETED_KEY, [{ deleteId, when: new Date().toISOString(), who: 'Demo', state: 'done', kind, name: label, from: from === 'page' ? 'page' : 'chat', counts, rows }, ...store]);
      return { deleteId, done: true, kind, label, counts };
    },
    async chatRestore({ deleteId }) {
      const store = local.get(DEMO_DELETED_KEY, []) || [];
      const entry = store.find((e) => e.deleteId === deleteId);
      if (!entry) throw new Error('That delete is not in Recently deleted any more.');
      if (entry.state === 'restored') throw new Error('Already restored.');
      const t = read();
      const main = entry.rows.find((r) => r.tab === (entry.kind === 'yarn' ? 'Yarns' : 'Fabrics')).row;
      if (entry.kind === 'yarn') {
        const taken = (t.Yarns || []).find((y) => y.id !== main.id && yarnKey(y.name) === yarnKey(main.name));
        if (taken) throw new Error(`Nothing restored: the yarn master now holds ${taken.name}.`);
        if (main.kind === 'tpm' && !(t.Yarns || []).some((y) => y.id === main.base_yarn_id)) throw new Error('Nothing restored: its base yarn is gone.');
      } else {
        const taken = (t.Fabrics || []).find((f) => f.id !== main.id && fabricKeyText(f.name, f.reed_space_in, f.finish) === fabricKeyText(main.name, main.reed_space_in, main.finish));
        if (taken) throw new Error(`Nothing restored: the master now holds ${fabricLabelDemo(taken)}.`);
        if (entry.rows.some((r) => r.tab === 'FabricYarns' && !(t.Yarns || []).some((y) => y.id === r.row.yarn_id))) throw new Error('Nothing restored: a yarn it uses is gone.');
      }
      const leftOut = [];
      const keep = entry.rows.filter((r) => {
        if (r.tab === 'Assignments' && !(t.Units || []).some((u) => u.id === r.row.unit_id)) { leftOut.push('unit link (unit removed)'); return false; }
        if (r.tab === 'FabricBeams' && !(t.LoomGroups || []).some((g) => g.id === r.row.loom_group_id)) { leftOut.push('beam length (loom group removed)'); return false; }
        return true;
      });
      // stamped in the order they were last saved, so the dated row that was in use stays in use (as the Sheet does)
      const at = Date.now(), rank = [...keep].sort((x, y) => String(x.row.updated_at || '').localeCompare(String(y.row.updated_at || '')));
      const ops = Object.entries(keep.reduce((m, r) => { (m[r.tab] ||= []).push({ ...r.row, updated_at: new Date(at + rank.indexOf(r)).toISOString() }); return m; }, {})).map(([tab, rows]) => ({ op: 'upsert', table: tab, rows }));
      local.set(DEMO_KEY, applyOps(t, ops));
      local.set(DEMO_DELETED_KEY, store.map((e) => (e.deleteId === deleteId ? { ...e, state: 'restored' } : e)));
      return { deleteId, restored: true, kind: entry.kind, label: entry.name, id: main.id, leftOut: [...new Set(leftOut)] };
    },
    async chatDeleted() {
      return (local.get(DEMO_DELETED_KEY, []) || []).map(({ rows, ...e }) => e);
    },
    async chatNames() {
      return local.get(DEMO_CHAT_NAMES_KEY, []) || [];
    },
    async saveChatNames(rows) {
      const list = local.get(DEMO_CHAT_NAMES_KEY, []) || [];
      for (const r of rows || []) {
        const text = String(r.text || '').toUpperCase().replace(/\s+/g, ' ').trim();
        if (!text || !r.target_id) continue;
        const at = list.findIndex((x) => x.kind === r.kind && x.text === text && (x.side || '') === (r.side || ''));
        const row = { id: at >= 0 ? list[at].id : `cn_${Date.now().toString(36)}`, kind: r.kind, text, side: r.side || '', target_id: r.target_id, updated_at: new Date().toISOString(), updated_by: 'Demo' };
        if (at >= 0) list[at] = row;
        else list.push(row);
      }
      local.set(DEMO_CHAT_NAMES_KEY, list);
      return list;
    },
    async setAi(p) {
      const cur = aiSettings();
      const next = { ...cur };
      for (const k of ['on', 'pictures', 'deletes']) if (k in p) next[k] = !!p[k];
      if ('dailyCap' in p) next.dailyCap = Number(p.dailyCap);
      if ('monthBudget' in p) next.monthBudget = Number(p.monthBudget);
      if ('offFor' in p) next.offFor = p.offFor;
      local.set(DEMO_AI_KEY, next);
      return { settings: next };
    },
    async aiStatus() {
      return { settings: aiSettings(), month: localDay().slice(0, 7), usage: {}, monthUsd: 0, today: {} };
    },
    async setReviewDays(days) {
      local.set(DEMO_REVIEW_KEY, days);
      return { reviewDays: days };
    },
    async uploadPhoto({ photo, image, thumb }) {
      await blobs.set(`full:${photo.id}`, image);
      await blobs.set(`thumb:${photo.id}`, thumb);
      const row = { ...photo, file_id: `local:${photo.id}`, thumb_file_id: `local:${photo.id}` };
      const [op] = await this.batch([{ op: 'upsert', table: 'Photos', rows: [row] }]);
      return op.rows[0];
    },
    async getPhoto(photo, size) {
      return blobs.get(`${size}:${photo.id}`);
    },
    async deletePhoto(photo) {
      await blobs.remove(`full:${photo.id}`);
      await blobs.remove(`thumb:${photo.id}`);
      await this.batch([{ op: 'delete', table: 'Photos', ids: [photo.id] }]);
    },
    async saveExport() {
      return null;
    },
    async log() {
      return [];
    },
    // Names confirmed in the planning-sheet photo import; kept on this phone in demo mode.
    async sheetNames() {
      return local.get(NAMES_KEY, []) || [];
    },
    async saveSheetNames(rows) {
      const next = mergeNames(local.get(NAMES_KEY, []) || [], rows);
      local.set(NAMES_KEY, next);
      return next;
    },
    people: notInDemo,
    addPerson: notInDemo,
    renamePerson: notInDemo,
    removePerson: notInDemo,
    reset() {
      local.remove(DEMO_KEY);
      local.remove(DEMO_REVIEW_KEY);
    },
  };
}

// onWrite({ version, prev }): called after every save the Sheet accepted (backend v14 and later).
export function sheetBackend(url, key, { onWrite } = {}) {
  async function call(action, payload = {}, timeoutMs = 0) {
    let res;
    const ctl = timeoutMs && typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    try {
      res = await fetch(url, {
        method: 'POST',
        // text/plain keeps this a "simple" request, so Apps Script needs no CORS preflight
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ key, action, ...payload }),
        redirect: 'follow',
        signal: ctl ? ctl.signal : undefined,
      });
    } catch (e) {
      if (ctl && e && e.name === 'AbortError') { const err = new Error(`No answer in ${Math.round(timeoutMs / 1000)} seconds.`); err.code = 'timeout'; throw err; }
      throw new Error('No connection to your Google Sheet. Check the signal and try again.');
    } finally {
      if (timer) clearTimeout(timer);
    }
    let data;
    try {
      data = await res.json();
    } catch {
      throw new Error('The Sheet sent an unexpected reply. Check the web app URL in Settings.');
    }
    if (!data.ok) {
      const err = new Error(data.error || 'The Sheet refused the request.');
      // 'auth': the key is wrong or its access was removed
      if (data.code) err.code = data.code;
      throw err;
    }
    if (onWrite && data.version && 'prev' in data) onWrite({ version: data.version, prev: data.prev });
    return data;
  }
  const callWithTimeout = (action, payload, ms) => call(action, payload, ms);
  return {
    mode: 'sheet',
    ping: () => call('ping'),
    // The light check: the Sheet's data version only (backend v14; older scripts answer "Unknown action").
    async version() {
      return (await call('version')).version || null;
    },
    async bootstrap() {
      const data = await call('bootstrap');
      const tables = { ...emptyTables() };
      for (const t of TABLE_NAMES) tables[t] = data.tables[t] || [];
      return { tables, meta: data.meta || {}, version: data.version || null };
    },
    async batch(ops, extra = {}) {
      const data = await call('batch', { ops, ...extra });
      return data.ops;
    },
    // 1.47.0: a queued edit. extra: { saveId, guard } (backend v20). Gives the whole answer ({ ops, repeated }) and
    // stops waiting after 45 s (the save is then sent again with the same saveId, which backend v20 never writes twice).
    async batchQueued(ops, extra = {}) {
      return call('batch', { ops, ...extra }, 45000);
    },
    // ---- v17: the Chatbot. `ai` is the only path to the Claude API; the key lives in the Sheet's script (I11). ----
    async ai(payload) {
      const data = await callWithTimeout('ai', payload, 30000);
      return data;
    },
    chatDelete: (p) => call('chatDelete', { ...p, via: p.from === 'page' ? '' : 'chat' }),
    chatRestore: (p) => call('chatRestore', p),
    // via 'question' (1.44.0): a read for a Chatbot question; the backend does not clear old deletes then
    async chatDeleted(via) {
      return (await call('chatDeleted', via ? { via } : {})).deleted || [];
    },
    async chatNames() {
      return (await call('chatNames')).names || [];
    },
    async saveChatNames(rows) {
      return (await call('saveChatNames', { rows })).names || [];
    },
    setAi: (p) => call('setAi', p),
    aiStatus: () => call('aiStatus'),
    async uploadPhoto({ photo, image, thumb }) {
      const data = await call('uploadPhoto', { photo, image, thumb });
      await blobs.set(`full:${data.row.id}`, image);
      await blobs.set(`thumb:${data.row.id}`, thumb);
      return data.row;
    },
    async getPhoto(photo, size) {
      const cacheKey = `${size}:${photo.id}`;
      const cached = await blobs.get(cacheKey);
      if (cached) return cached;
      const data = await call('photo', { id: photo.id, size });
      if (data.dataUrl) await blobs.set(cacheKey, data.dataUrl);
      return data.dataUrl || null;
    },
    async deletePhoto(photo) {
      await call('deletePhoto', { id: photo.id });
      await blobs.remove(`full:${photo.id}`);
      await blobs.remove(`thumb:${photo.id}`);
    },
    async saveExport({ name, mime, base64 }) {
      const data = await call('saveExport', { name, mime, base64 });
      return data.url || null;
    },
    // Change log, newest first: { when, who, action, type, item, details, ref }
    // via 'question' (1.44.0): the backend sends only fabric, yarn, unit and plan lines (never access or settings)
    async log(limit = 200, via) {
      const data = await call('log', via ? { limit, via } : { limit });
      return data.entries || [];
    },
    // Names confirmed in the photo import, kept in their own spreadsheet ("Fabric Master – Sheet Names").
    async sheetNames() {
      return (await call('sheetNames')).names || [];
    },
    async saveSheetNames(rows) {
      return (await call('saveSheetNames', { rows })).names || [];
    },
    // Owner only (backend v16): days after which a yarn rate needs review.
    async setReviewDays(days) {
      return call('setReviewDays', { days });
    },
    // Owner only: everyone with a key, and adding, renaming or removing a person.
    async people() {
      return (await call('people')).people || [];
    },
    async addPerson(name) {
      return (await call('addPerson', { name })).person;
    },
    async renamePerson(id, name) {
      return (await call('renamePerson', { id, name })).people || [];
    },
    async removePerson(id) {
      return (await call('removePerson', { id })).people || [];
    },
  };
}
