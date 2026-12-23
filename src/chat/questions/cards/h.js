// Chatbot questions H1–H6: history and master checks (build spec 5.4). Pure builders (s, mi, x) → card | { ask }.
// The change log (x.log) and Recently deleted (x.deleted) are fetched before the builder runs; here they are only read.
// Change log lines pass an allow-list of types first (5.2): no Access, Settings or people line is ever shown.
import { fmt, num } from '../../../calc.js';
import { qualityIndex } from '../../../planner.js';
import { reedMismatch } from '../../../reeds.js';
import { unitsOf } from '../../../describe.js';
import { entryTitle } from '../../../screens/changes.jsx';
import { speedPath } from '../../../screens/fabrics.jsx';
import { fabricKey } from '../../keys.js';
import { constructionLike, constructionOf, matchYarn, nameLike, parseMaster } from '../../match.js';
import { T, card, kv, list, message } from '../model.js';
import { ask, dayOf, info } from './_shared.js';
import { L6_FIELDS, missingRows } from './l.js';
import { noRateYarns } from './y.js';
import { missingSpeeds } from './u.js';
import { reviewList } from '../../../rateReview.js';

// ---------- the change log ----------
export const LOG_TYPES = ['Fabric', 'Yarn', 'Unit', 'TFO plan'];
export const allowedLog = (log) => (Array.isArray(log) ? log : []).filter((e) => e && LOG_TYPES.includes(e.type));
export const SEARCHED = 'Searches the last 500 changes.';

// Every label of Code.gs LABELS (the text before a diff's values), longest first so "Loom RPM double panna" is never
// read as "Loom RPM" and "TPM delta" never as "TPM".
const LABELS = [
  'Name', 'Weave', 'Design', 'End use', 'Reed', 'PPI', 'RS', 'Greige width', 'Warp shortage %', 'Weft shortage %', 'Price', 'Sale date',
  'VATAV %', 'Finish', 'RFD shortage %', 'Processing charge', 'Brokering %', 'Transportation', 'Loom RPM', 'Loom RPM double panna',
  'Loom efficiency %', 'Notes', 'Kind', 'Base yarn', 'Material', 'Form', 'Count', 'Count unit', 'Filaments', 'Lustre', 'TPM', 'Twist',
  'TPM delta', 'Beam length (m)', 'Type', 'Cost per pick', 'TFO', 'TFO efficiency', 'Side', 'Yarn', 'Ends', 'Pick share', 'Pattern',
  'Rate', 'From', 'Make', 'Reed width cm', 'Shedding', 'Looms', 'RPM', 'Efficiency', 'TFO type', 'Unit', 'Caption', 'Cover', 'Machines',
  'Spindles per side', 'Loom group', 'Plan date', 'Reed count', 'Ends per dent', 'Default reed', 'Reeds', 'Width cm',
].sort((a, b) => b.length - a.length);

// The field (H1's `field` slot values) of each label; labels not listed here belong to no field.
const LABEL_FIELD = {
  Price: 'sale_rate', 'Sale date': 'sale_date', 'Loom RPM': 'rpm_190', 'Loom RPM double panna': 'rpm_280', PPI: 'pick', RS: 'rs', Ends: 'ends',
  'Greige width': 'greige_width', 'Warp shortage %': 'warp_shortage', 'Weft shortage %': 'weft_shortage', 'RFD shortage %': 'rfd_shortage',
  'VATAV %': 'vatav', 'Processing charge': 'processing_charge', 'Brokering %': 'brokering', 'TPM delta': 'tpm_delta', Reed: 'reed',
  Weave: 'weave', Finish: 'finish', Name: 'name',
};
export const H1_FIELDS = new Set([...Object.values(LABEL_FIELD), 'unit', 'beam_length', 'yarn_rate', 'tfo_speed', 'yarns', 'warp_job']);

const labelOfDiff = (part) => LABELS.find((l) => part.startsWith(`${l} `)) || '';

// Fixed starts of the parts describe_ writes (Code.gs), lower case. Order matters: longer starts first.
const STARTS = [
  ['outside warping', 'warp_job'], ['warped in-house', 'warp_job'],
  ['new sale rate ₹', 'sale_rate'], ['sale rate ₹', 'sale_rate'], ['sale rate from ', 'sale_rate'],
  ['new rate ₹', 'yarn_rate'], ['rate ₹', 'yarn_rate'], ['rate from ', 'yarn_rate'], ['check of rate ', 'yarn_rate'],
  ['added to ', 'unit'], ['removed from ', 'unit'], ['beam length on ', 'beam_length'],
  ['speed added for ', 'tfo_speed'], ['speed removed for ', 'tfo_speed'],
  ['added warp', 'yarns'], ['added weft', 'yarns'], ['removed warp', 'yarns'], ['removed weft', 'yarns'],
];
const startField = (text) => {
  const hit = STARTS.find(([s]) => text.startsWith(s));
  if (hit) return hit[1];
  if (/^reed \d/.test(text)) return 'reed';
  return '';
};

// The field one part of a log line's details belongs to ('' for none). what: the "<what>" of the kid part the diff came
// from ("weft", "warp 75D Polyester FDY", "75D Polyester FDY 2000 TPM S/Z on M/C 1–12", "sale rate from 2026-10-02", …), or ''.
export function logPartField(part, what = '') {
  const p = String(part || '').trim();
  if (!p) return '';
  if (what) {
    const w = startField(what);
    if (w) return w;
    const label = labelOfDiff(p);
    // "<side>: Yarn a → b" / "<side> <yarn>: Yarn …" swaps a yarn line's yarn
    if (/^(warp|weft|yarn)\b/.test(what)) return label === 'Yarn' ? 'yarns' : LABEL_FIELD[label] || '';
    // "<yarn> on <type>: RPM a → b" (a TFO speed)
    if (/ on /.test(what)) return label === 'RPM' ? 'tfo_speed' : '';
    return '';
  }
  const label = labelOfDiff(p);
  if (label) return LABEL_FIELD[label] || '';
  return startField(p);
}

// Every field a log line's details touch.
export function logFields(details) {
  const parts = String(details || '').split('; ').map((x) => x.trim()).filter(Boolean);
  if (parts.length && parts[parts.length - 1] === 'via chat') parts.pop();
  const out = new Set();
  for (const part of parts) {
    const own = logPartField(part);
    if (own) { out.add(own); continue; }
    const i = part.indexOf(': ');
    if (i <= 0 || labelOfDiff(part)) continue;
    const what = part.slice(0, i);
    for (const d of part.slice(i + 2).split(', ')) {
      const f = logPartField(d, what);
      if (f) out.add(f);
    }
  }
  return out;
}

const pad = (n) => String(n).padStart(2, '0');
// "2026-12-12 21:41:00" → "12 Dec 2026, 21:41"
export function whenText(when) {
  const w = String(when || '');
  const d = fmt.date(w);
  const m = w.match(/[T ](\d{1,2}):(\d{2})/);
  return d ? `${d}${m ? `, ${pad(m[1])}:${m[2]}` : ''}` : w;
}
const newest = (a, b) => String(b.when || '').localeCompare(String(a.when || ''));
const logItem = (e) => ({ label: entryTitle(e), sub: e.details || undefined, value: whenText(e.when) });

// ---------- H1 Who changed an item ----------
function H1(s, mi, x) {
  const item = s.fabric ? { kind: 'Fabric', row: s.fabric, name: s.fabric.name } : s.yarn ? { kind: 'Yarn', row: s.yarn, name: s.yarn.name } : s.unit ? { kind: 'Unit', row: s.unit, name: s.unit.name } : null;
  if (!item) return ask(info('Which fabric, yarn or unit? Ask again with its name.'));
  const field = H1_FIELDS.has(s.field) ? s.field : '';
  const entries = allowedLog(x.log).filter((e) => e.ref === item.row.id && e.type === item.kind && (!field || logFields(e.details).has(field))).sort(newest);
  return card('H1', {
    title: `Who changed ${item.name}`,
    blocks: [entries.length ? list(entries.map(logItem)) : message(`No change to ${item.name}${field ? ' of that field' : ''} found.`)],
    notes: [SEARCHED],
    links: [{ label: 'All its changes', to: `/changes?ref=${item.row.id}` }],
  });
}

// ---------- H2 Changes in a period or by a person ----------
function H2(s, mi, x) {
  const today = dayOf(x);
  const period = s.period || { from: today, to: today, label: `Today: ${fmt.date(today)}` };
  const who = s.person ? String(s.person).trim().toLowerCase() : '';
  const entries = allowedLog(x.log).filter((e) => {
    const d = String(e.when || '').slice(0, 10);
    return d >= period.from && d <= period.to && (!who || String(e.who || '').trim().toLowerCase() === who);
  }).sort(newest);
  return card('H2', {
    title: s.person ? `Changes by ${s.person}` : 'Changes',
    blocks: [entries.length ? list(entries.map(logItem)) : message(`No changes${s.person ? ` by ${s.person}` : ''} in this period.`)],
    notes: [period.label, SEARCHED],
    links: [{ label: 'Recent changes', to: '/changes' }],
  });
}

// ---------- H3 When an item was added ----------
function H3(s, mi, x) {
  const item = s.fabric ? { kind: 'Fabric', row: s.fabric, name: s.fabric.name } : s.yarn ? { kind: 'Yarn', row: s.yarn, name: s.yarn.name } : null;
  if (!item) return ask(info('Which fabric or yarn? Ask again with its name.'));
  const links = [{ label: 'All its changes', to: `/changes?ref=${item.row.id}` }];
  const at = item.kind === 'Fabric' ? String(item.row.created_at || '').trim() : '';
  if (at) {
    const t = new Date(at);
    const time = isNaN(t.getTime()) ? '' : t.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
    const day = isNaN(t.getTime()) ? fmt.date(at) : fmt.date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(t));
    return card('H3', {
      title: `When ${item.name} was added`,
      blocks: [kv([{ label: 'Added', value: `${day}${time ? `, ${time}` : ''}` }, { label: 'By', value: String(item.row.created_by || '').trim() || 'Not recorded' }])],
      links,
    });
  }
  const first = allowedLog(x.log).filter((e) => e.ref === item.row.id && e.type === item.kind && (e.action === 'added' || e.action === 'restored')).sort(newest).pop();
  return card('H3', {
    title: `When ${item.name} was added`,
    blocks: [first
      ? kv([{ label: first.action === 'restored' ? 'Restored' : 'Added', value: whenText(first.when) }, { label: 'By', value: first.who || 'Not recorded' }])
      : message('Added before the last 500 changes, or before the change log began.')],
    notes: [SEARCHED],
    links,
  });
}

// ---------- H4 Recently deleted (owner only) ----------
const addDays = (iso, d) => {
  const t = new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) + d * 86400000);
  return t.toISOString().slice(0, 10);
};
const KIND = { fabric: 'Fabric', yarn: 'Yarn' };

function H4(s, mi, x) {
  if (!x.owner) return ask(info('Only the owner can see Recently deleted.'));
  const today = dayOf(x);
  const period = s.period || { from: addDays(today, -29), to: today, label: 'Last 30 days' };
  const rows = (Array.isArray(x.deleted) ? x.deleted : []).filter((d) => {
    const day = String(d.when || '').slice(0, 10);
    return day >= period.from && day <= period.to;
  }).sort(newest);
  // only names, kinds, who and when: never the deleted rows themselves
  const items = rows.map((d) => ({
    label: String(d.name || 'Unnamed'),
    sub: [KIND[String(d.kind).toLowerCase()] || String(d.kind || 'Item'), T.date(d.when), String(d.who || '')].filter(Boolean).join(' · ') + (d.state === 'restored' ? ' · restored' : ''),
  }));
  return card('H4', {
    blocks: [items.length ? list(items) : message('Nothing was deleted in this period.')],
    notes: [period.label, 'Restore is in Settings → Chatbot → Recently deleted.'],
    links: [{ label: 'Open Settings', to: '/settings' }],
  });
}

// ---------- H5 Look-alikes and duplicates ----------
const CAP = 200;
const fabricTo = (f) => `/fabric/${f.id}`;

export function lookAlikes(mi, which = 'all') {
  const out = { fabrics: [], constructions: [], yarns: [], tfo_speeds: [] };
  const want = (k) => which === 'all' || which === k || !which;
  const fabrics = Object.values(mi.fabricsById).sort((a, b) => String(a.name).localeCompare(String(b.name), 'en', { numeric: true }));
  if (want('fabrics')) {
    const keys = fabrics.map((f) => ({ f, k: fabricKey(f.base_name ?? f.name, f.reed_space_in, false), rs: Math.round(num(f.reed_space_in) ?? -1), fin: f.finish === 'RFD' ? 'RFD' : 'Greige' }));
    const WHY = { same: 'same name', sound: 'sounds alike', close: 'looks alike' };
    for (let i = 0; i < keys.length && out.fabrics.length < CAP; i++) {
      for (let j = i + 1; j < keys.length && out.fabrics.length < CAP; j++) {
        const a = keys[i], b = keys[j];
        if (a.rs !== b.rs || a.fin !== b.fin) continue;
        const how = nameLike(a.k, b.k);
        if (WHY[how]) out.fabrics.push({ label: `${a.f.name} · ${b.f.name}`, sub: WHY[how], to: fabricTo(a.f) });
      }
    }
  }
  if (want('constructions')) {
    const { byMember } = qualityIndex(mi);
    const buckets = new Map();
    for (const f of fabrics) {
      const c = constructionOf(f, mi.linesByFabric[f.id] || []);
      const key = `${[...new Set(c.warp.map((l) => l.yarn))].sort().join('+')}|${[...new Set(c.weft.map((l) => l.yarn))].sort().join('+')}`;
      (buckets.get(key) || buckets.set(key, []).get(key)).push({ f, c });
    }
    for (const list of buckets.values()) {
      for (let i = 0; i < list.length && out.constructions.length < CAP; i++) {
        for (let j = i + 1; j < list.length && out.constructions.length < CAP; j++) {
          const a = list[i], b = list[j];
          if (byMember[a.f.id] && byMember[a.f.id] === byMember[b.f.id]) continue;
          const how = constructionLike(a.c, b.c);
          if (how === 'same' || how === 'near') out.constructions.push({ label: `${a.f.name} · ${b.f.name}`, sub: `${how} construction`, to: fabricTo(a.f) });
        }
      }
    }
  }
  if (want('yarns')) {
    const yarns = Object.values(mi.yarnsById).sort((a, b) => String(a.name).localeCompare(String(b.name), 'en', { numeric: true }));
    const parsed = parseMaster(yarns);
    const seen = new Set();
    for (const a of yarns) {
      if (out.yarns.length >= CAP) break;
      const others = parsed.filter((p) => p.y.id !== a.id);
      const m = matchYarn(a.name, others.map((p) => p.y), '', [], others);
      for (const o of m.options.filter((o) => o.tier <= 1)) {
        const key = [a.id, o.yarn.id].sort().join('|');
        if (seen.has(key) || out.yarns.length >= CAP) continue;
        seen.add(key);
        out.yarns.push({ label: `${a.name} · ${o.yarn.name}`, sub: o.tier === 0 ? 'same yarn name' : 'same yarn, filaments or twist left out', to: `/yarn/${a.id}` });
      }
    }
  }
  if (want('tfo_speeds')) {
    const groups = new Map();
    for (const sp of mi.tables.TfoSpeeds || []) {
      const key = `${sp.unit_id}|${sp.tfo_type_id}|${sp.yarn_id}`;
      groups.set(key, [...(groups.get(key) || []), sp]);
    }
    for (const rows of groups.values()) {
      if (rows.length < 2 || out.tfo_speeds.length >= CAP) continue;
      const sp = rows[0];
      const y = mi.yarnsById[sp.yarn_id];
      const t = (mi.tfoTypesByUnit[sp.unit_id] || []).find((x) => x.id === sp.tfo_type_id);
      const u = mi.unitsById[sp.unit_id];
      out.tfo_speeds.push({ label: `${y ? y.name : 'A yarn'} · ${t ? t.name : 'a TFO type'}`, sub: `${rows.length} speed rows${u ? ` at ${u.name}` : ''}`, to: speedPath(sp.unit_id, sp.yarn_id, sp.tfo_type_id) });
    }
  }
  return out;
}

const H5_TITLES = { fabrics: 'Fabric names', constructions: 'Constructions', yarns: 'Yarns', tfo_speeds: 'TFO speeds' };

function H5(s, mi) {
  const which = H5_TITLES[s.which] ? s.which : 'all';
  const found = lookAlikes(mi, which);
  const kinds = Object.keys(H5_TITLES).filter((k) => which === 'all' || k === which);
  const blocks = kinds.filter((k) => found[k].length).map((k) => list(found[k], { title: `${H5_TITLES[k]} (${found[k].length}${found[k].length >= CAP ? '+' : ''})` }));
  return card('H5', {
    blocks: blocks.length ? blocks : [message('No look-alikes found.')],
    notes: ['Fabric names count only with the same RS and finish. Greige and RFD versions of one quality are not doubles.'],
    links: [{ label: 'Open Fabrics', to: '/fabrics' }, { label: 'Open Yarns', to: '/yarns' }],
  });
}

// ---------- H6 Master data health ----------
// Each count row carries a drill-down: raw AI-shape slots that answerDirect runs through the form check and the resolver.
function H6(s, mi, x) {
  const unit = s.unit || null;
  const unitText = unit ? unit.name : '';
  const items = [];
  for (const field of Object.keys(L6_FIELDS)) {
    const n = missingRows(field, unit, mi).length;
    if (n) items.push({ label: `${L6_FIELDS[field].label}${unit ? ` at ${unit.name}` : ''}`, value: T.int(n), ask: { type: 'L6', slots: { field, unit: unitText } } });
  }
  const noRate = noRateYarns(mi, x).length;
  if (noRate) items.push({ label: 'Yarns with no rate', value: T.int(noRate), ask: { type: 'Y6', slots: { which: 'no_rate' } } });
  const review = reviewList(mi, dayOf(x), x.reviewDays).count;
  if (review) items.push({ label: 'Yarn rates to review', value: T.int(review), tone: 'amber', ask: { type: 'Y5', slots: {} } });
  const speeds = missingSpeeds(mi, { unit, inUse: true }).reduce((a, g) => a + g.yarns.length, 0);
  if (speeds) items.push({ label: 'Missing TFO speeds (yarns in use)', value: T.int(speeds), ask: { type: 'U5', slots: { unit: unitText } } });
  const alike = lookAlikes(mi, 'all');
  const alikeN = Object.values(alike).reduce((a, l) => a + l.length, 0);
  if (alikeN) items.push({ label: 'Look-alikes and duplicates', value: T.int(alikeN), ask: { type: 'H5', slots: { which: 'all' } } });
  const mismatch = Object.values(mi.fabricsById)
    .filter((f) => !unit || unitsOf(f.id, mi).some((u) => u.id === unit.id))
    .map((f) => ({ f, m: reedMismatch(f.id, mi) }))
    .filter((r) => r.m)
    .sort((a, b) => String(a.f.name).localeCompare(String(b.f.name), 'en', { numeric: true }));
  if (mismatch.length) items.push({ label: 'Sheet reed text differs', value: T.int(mismatch.length) });
  const blocks = [];
  if (items.length) blocks.push(list(items, { title: 'Tap a line to see the list' }));
  if (mismatch.length) blocks.push(list(mismatch.map(({ f, m }) => ({ label: f.name, sub: `Sheet says ${m.sheet || 'nothing'}, reeds say ${m.rows}`, to: fabricTo(f) })), { title: 'Sheet reed text differs' }));
  return card('H6', {
    title: unit ? `Master data health: ${unit.name}` : 'Master data health',
    blocks: blocks.length ? blocks : [message('Nothing to fix found.')],
    notes: [unit ? `Fabric counts are for ${unit.name}; yarn counts are for the whole master.` : ''],
    links: [{ label: 'Open Fabrics', to: '/fabrics' }, { label: 'Yarn rates to review', to: '/yarns/review' }],
  });
}

export const BUILDERS = { H1, H2, H3, H4, H5, H6 };
