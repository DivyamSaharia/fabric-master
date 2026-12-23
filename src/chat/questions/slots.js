// Slot resolution for questions (build spec 4.4, 4.5): the AI's slots, written as typed, are matched against the master
// by fixed code. Anything unclear asks (a pick list, Did you mean, a search box or an info line); nothing is guessed and
// nothing is learned or saved (questions never call saveChatNames). Pure: reads the master-only index and the answers.
import { constructionText, dateFrom, findItem, itemLabel, labelOf, tidy } from '../resolver.js';
import { QUESTION_SLOTS, readQty, readWarpJob, silentPick } from '../keys.js';
import { fabricCalc, fmt, num, truthy, unitHasTfo } from '../../calc.js';
import { unitsOf } from '../../describe.js';
import { cleanPlan, emptyPlan, linesToPlan, latestPlanRow, planSig, plannerUnits, tfoUnits } from '../../planner.js';
import { reedCount, unitWidths } from '../../reeds.js';
import { groupLabel } from '../../machines.js';
import { QTYPES } from './types.js';
import { rowOf } from './index.js';

export { rowOf };

const q = (step) => ({ type: 'question', ...step });
const info = (id, title, text) => q({ id, kind: 'info', title, text });
const choice = (id, title, options, extra = {}) => q({ id, kind: 'choice', title, options, ...extra });
const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'en', { numeric: true });
const low = (s) => String(s || '').toLowerCase();
const flat = (s) => tidy(String(s || '').replace(/[‐-―]/g, '-'));
const squash = (s) => flat(s).replace(/[^A-Z0-9]/g, '');

export const slotList = (type) => {
  const v = QUESTION_SLOTS ? QUESTION_SLOTS[type] : '';
  return (Array.isArray(v) ? v : String(v || '').split(/\s+/)).filter(Boolean);
};

// ---------- units ----------
const ALL_WORDS = /\b(all|every|sab|saare|sare|har|sabhi)\b/i;
// → { all: true } | { unit } | { pick: [units] } | { none: true }
export function matchUnit(text, mi) {
  const t = String(text || '').trim();
  const units = Object.values(mi.unitsById).sort(byName);
  if (!t) return { none: true };
  if (ALL_WORDS.test(t)) return { all: true };
  const one = silentPick(t, 'unit', units);
  if (one && one.id) return { unit: mi.unitsById[one.id] || one };
  // close ones to pick from: the name holds the text, or shares a word with it
  const words = flat(t).split(/[^A-Z0-9]+/).filter((w) => w && !['UNIT', 'THE', 'AT', 'ME', 'MEIN'].includes(w));
  const hits = units.filter((u) => squash(u.name).includes(squash(t)) || words.some((w) => flat(u.name).split(/[^A-Z0-9]+/).includes(w)));
  if (hits.length) return { pick: hits };
  return { none: true };
}

export function unitChoice(id, title, units, extra = {}) {
  return choice(id, title, units.map((u) => ({ value: u.id, label: u.name, sub: u.type || '' })), extra);
}

// ---------- loom groups ----------
// width from the first 3-digit number 100–400 (or the width slot), shedding from dobby / plain (or the slot), make from
// other words; the unit's groups filtered by what was given. → { group } | { pick: [groups] } | { none: groups }
export function matchGroup(text, unit, mi, { width = null, shedding = '' } = {}) {
  const groups = unit ? (mi.loomGroupsByUnit[unit.id] || []).slice().sort((a, b) => (num(a.reed_width_cm) ?? 0) - (num(b.reed_width_cm) ?? 0)) : [];
  const t = low(text);
  const wm = t.match(/\b([1-4]\d\d)\b/);
  const w = width ?? (wm && Number(wm[1]) >= 100 && Number(wm[1]) <= 400 ? Number(wm[1]) : null);
  const sh = shedding || (/\bdobby\b/.test(t) ? 'dobby' : /\bplain\b/.test(t) ? 'plain' : '');
  const makeWords = t.replace(/\b[1-4]\d\d\b/g, ' ').replace(/\b(cm|dobby|plain|looms?|loom|group|panna|single|double|the|on|of|wala|wale)\b/g, ' ').split(/[^a-z0-9]+/).filter((x) => x && x.length > 1);
  let list = groups;
  if (w !== null) list = list.filter((g) => num(g.reed_width_cm) === w);
  if (sh) list = list.filter((g) => low(g.shedding) === sh);
  if (makeWords.length) {
    const m = list.filter((g) => makeWords.every((x) => low(g.make).includes(x)));
    if (m.length) list = m;
  }
  if (list.length === 1) return { group: list[0] };
  if (list.length > 1 && (w !== null || sh || makeWords.length)) return { pick: list };
  if (list.length > 1) return { pick: list };
  return { none: groups };
}

// ---------- TFO types ----------
// "old" / "new" by the word in the type's name; else the tidy name, or a name holding every word.
// unit unknown → every TFO unit's types. → { type } | { pick } | { none: types }
export function matchTfoType(text, unit, mi) {
  const units = unit ? [unit] : tfoUnits(mi);
  const types = units.flatMap((u) => mi.tfoTypesByUnit[u.id] || []);
  const t = String(text || '').trim();
  if (!t) return { none: types };
  let hits;
  if (/\bold\b/i.test(t)) hits = types.filter((x) => /\bold\b/i.test(String(x.name || '')));
  else if (/\bnew\b/i.test(t)) hits = types.filter((x) => /\bnew\b/i.test(String(x.name || '')));
  else {
    const exact = types.filter((x) => flat(x.name) === flat(t) || squash(x.name) === squash(t));
    const words = flat(t).replace(/\b(TFO|TYPE|MACHINES?|M\/C|MC)\b/g, ' ').split(/\s+/).filter(Boolean);
    hits = exact.length ? exact : words.length ? types.filter((x) => words.every((w) => flat(x.name).includes(w) || squash(x.name).includes(w.replace(/[^A-Z0-9]/g, '')))) : [];
  }
  if (hits.length === 1) return { type: hits[0] };
  if (hits.length > 1) return { pick: hits };
  return { none: types };
}

const typeOptions = (types, mi) => types.map((t) => ({ value: t.id, label: t.name, sub: (mi.unitsById[t.unit_id] || {}).name || '' }));

// ---------- dates and periods ----------
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n) => String(n).padStart(2, '0');
const addDays = (iso, d) => {
  const t = new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) + d * 86400000);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
};
const monthOnly = (s) => {
  const m = String(s || '').trim().toLowerCase().match(/^([a-z]{3})[a-z]*\.?(?:\s+(\d{4}))?$/);
  if (!m) return null;
  const i = MONTHS.indexOf(m[1]);
  return i < 0 ? null : { m: i + 1, y: m[2] ? Number(m[2]) : null };
};
const monthStart = (mo, now) => {
  let y = mo.y ?? Number(now.slice(0, 4));
  if (mo.y === null && `${y}-${pad(mo.m)}-01` > now) y -= 1;
  return `${y}-${pad(mo.m)}-01`;
};
const lastOfMonth = (iso) => { const y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7)); return `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`; };
const stripSince = (s) => String(s || '').trim().replace(/^(since|from|after|se)\s+/i, '').replace(/\s+(se|tak)$/i, '').trim();

// "today", "aaj", "yesterday", "August" / "since Aug" (the 1st of the latest such month not after today), "1 Oct",
// "2026-10-01". → 'yyyy-mm-dd' or null when it cannot be read. A full date after today comes back as it is (the
// caller says "That date is after today.").
export function readDate(text, now) {
  const s = stripSince(text);
  const l = s.toLowerCase();
  if (!l) return null;
  if (/^(today|aaj|now|abhi)$/.test(l)) return now;
  if (/^(yesterday|kal)$/.test(l)) return addDays(now, -1);
  const mo = monthOnly(l);
  if (mo) return monthStart(mo, now);
  // dateFrom gives back its "now" for text it cannot read: two different "nows" tell that apart
  if (dateFrom(s, '2099-06-15') === '2099-06-15' && dateFrom(s, '2098-03-14') === '2098-03-14') return null;
  return dateFrom(s, now);
}

const fmtShort = (iso, now) => fmt.day(iso, new Date(`${now}T12:00:00`));
const periodLabel = (name, from, to, now) => (from === to ? `${name}: ${fmt.date(from)}` : `${name}: ${fmtShort(from, now)} to ${fmt.date(to)}`);

// today; yesterday; this week (Monday to today); last week (Monday to Sunday before); this month; last month;
// "since <date>"; "last N days" / "N days"; a month name (that month); a date (that day). → { from, to, label } | null
export function readPeriod(text, now) {
  const raw = String(text || '').trim();
  const l = raw.toLowerCase().replace(/\s+/g, ' ');
  if (!l) return null;
  const P = (name, from, to) => ({ from, to: to > now ? now : to, label: periodLabel(name, from, to > now ? now : to, now) });
  if (/^(today|aaj)$/.test(l)) return P('Today', now, now);
  if (/^(yesterday|kal)$/.test(l)) { const y = addDays(now, -1); return P('Yesterday', y, y); }
  const dow = (new Date(`${now}T12:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  const monday = addDays(now, -dow);
  if (/^(this week|is hafte|is week|this hafta|is hafta)$/.test(l)) return P('This week', monday, now);
  if (/^(last week|pichhle hafte|pichle hafte|last hafta)$/.test(l)) return P('Last week', addDays(monday, -7), addDays(monday, -1));
  const m1 = `${now.slice(0, 7)}-01`;
  if (/^(this month|is mahine|is month|is mahina)$/.test(l)) return P('This month', m1, now);
  if (/^(last month|pichhle mahine|pichle mahine)$/.test(l)) { const lm = addDays(m1, -1); return P('Last month', `${lm.slice(0, 7)}-01`, lm); }
  if (/^(this year|is saal)$/.test(l)) return P('This year', `${now.slice(0, 4)}-01-01`, now);
  let m = l.match(/^(?:last|past|pichhle|pichle)?\s*(\d{1,3})\s*(?:days?|din)$/);
  if (m) { const n = Math.max(1, Number(m[1])); return P(`Last ${n} ${n === 1 ? 'day' : 'days'}`, addDays(now, -(n - 1)), now); }
  if (/^(since|from|after)\s+/.test(l) || /\s(se|tak)$/.test(l)) {
    const d = readDate(raw, now);
    return d ? P(`Since ${fmt.date(d)}`, d, now) : null;
  }
  const mo = monthOnly(l);
  if (mo) { const from = monthStart(mo, now); return P(fmt.date(from).replace(/^1 /, ''), from, lastOfMonth(from)); }
  const d = readDate(raw, now);
  return d ? P(fmt.date(d), d, d) : null;
}

// ---------- plans ----------
const CURRENT = /\b(current|my plan|open plan|abhi wala|abhi ka|unsaved|working)\b/i;
const LATEST = /^(latest|last|today'?s|aaj ka|newest|recent)?\s*(plan)?$/i;

// A saved plan row as the Planner opens it (PlanRef).
export function planRef(row, mi) {
  const lines = (mi.tables.TfoBalanceLines || []).filter((l) => l.plan_id === row.id);
  const plan = cleanPlan(linesToPlan(row.unit_id, lines), mi);
  return { row, unitId: row.unit_id, plan, label: `${row.name || 'Plan'} · ${fmt.date(row.plan_date)}`, saved: true };
}

// The working plan on this device for a unit, or null. planner = local fm.planner.v1.
export function devicePlanRef(unitId, planner, mi) {
  const d = planner && planner.drafts ? planner.drafts[unitId] : null;
  if (!d || !d.plan) return null;
  const plan = cleanPlan({ ...emptyPlan(unitId), ...d.plan, unitId }, mi);
  const row = d.planId ? (mi.tables.TfoBalancePlans || []).find((p) => p.id === d.planId) || null : null;
  const same = row && planSig({ ...emptyPlan(unitId), ...d.plan, unitId }) === d.savedSig;
  return { row: same ? row : null, unitId, plan, label: same ? `${row.name || 'Plan'} · ${fmt.date(row.plan_date)}` : 'unsaved plan on this device', saved: !!same };
}

export function latestPlan(unitId, mi) {
  const row = latestPlanRow(mi.tables.TfoBalancePlans || [], unitId);
  return row ? planRef(row, mi) : null;
}

const planOptions = (rows, mi) => rows.map((r) => ({ value: r.id, label: r.name || 'Plan', sub: [fmt.date(r.plan_date), (mi.unitsById[r.unit_id] || {}).name].filter(Boolean).join(' · ') }));
const sortPlans = (rows) => rows.slice().sort((a, b) => String(b.plan_date || '').slice(0, 10).localeCompare(String(a.plan_date || '').slice(0, 10)) || String(b.updated_at || '').localeCompare(String(a.updated_at || '')));

// → { ref } | { pick: rows } | { none: rows } | { noneSaved: true } | { needUnit: true }
export function matchPlan(text, unit, mi, planner, now = new Date().toISOString().slice(0, 10)) {
  const all = mi.tables.TfoBalancePlans || [];
  const t = String(text || '').trim();
  const unitId = unit ? unit.id : null;
  if (CURRENT.test(t)) {
    const uid = unitId || (planner && planner.unitId) || null;
    const ref = uid ? devicePlanRef(uid, planner, mi) : null;
    if (ref) return { ref };
    if (!uid) return { needUnit: true };
  }
  if (!all.length) return { noneSaved: true };
  const mine = unitId ? all.filter((p) => p.unit_id === unitId) : all;
  if (!t || LATEST.test(t)) {
    if (unitId) { const r = latestPlanRow(all, unitId); return r ? { ref: planRef(r, mi) } : { none: sortPlans(all) }; }
    const units = [...new Set(all.map((p) => p.unit_id))];
    if (units.length === 1) return { ref: planRef(latestPlanRow(all, units[0]), mi) };
    return { needUnit: true };
  }
  const d = readDate(t.replace(/\bplan\b/i, ' ').replace(/\s+/g, ' ').trim(), now);
  if (d) {
    const hits = mine.filter((p) => String(p.plan_date || '').slice(0, 10) === d);
    if (hits.length === 1) return { ref: planRef(hits[0], mi) };
    if (hits.length > 1) return { pick: sortPlans(hits) };
  }
  const exact = mine.filter((p) => flat(p.name) === flat(t));
  if (exact.length === 1) return { ref: planRef(exact[0], mi) };
  if (exact.length > 1) return { pick: sortPlans(exact) };
  const words = flat(t).split(/\s+/).filter(Boolean);
  const hits = mine.filter((p) => words.every((w) => flat(p.name).includes(w)));
  if (hits.length === 1) return { ref: planRef(hits[0], mi) };
  if (hits.length > 1) return { pick: sortPlans(hits) };
  return { none: sortPlans(mine.length ? mine : all) };
}

// The unit a plan question is about: s.unit, else the one Planner unit with saved plans, else a choice.
// → a unit row, or { ask: step }
export function planUnit(s, mi) {
  if (s && s.unit) return s.unit;
  const units = plannerUnits(mi);
  const plans = mi.tables.TfoBalancePlans || [];
  const withPlans = units.filter((u) => plans.some((p) => p.unit_id === u.id));
  if (withPlans.length === 1) return withPlans[0];
  if (!withPlans.length && units.length === 1) return units[0];
  const list = withPlans.length ? withPlans : units;
  if (!list.length) return { ask: info('q:unit', 'No unit has loom groups yet, so there are no plans.') };
  return { ask: unitChoice('q:unit', 'Which unit?', list) };
}

// ---------- defaults for optional slots (4.5) ----------
const hasLooms = (u, mi) => !!(num(u.loom_eff_pct) && (mi.loomGroupsByUnit[u.id] || []).length);

// Assigned units with loom groups and a loom efficiency; if none, the fabric page's fallback unit marked assumed.
export function loomUnits(f, mi) {
  const mine = unitsOf(f.id, mi).filter((u) => hasLooms(u, mi));
  if (mine.length) return mine;
  const any = Object.values(mi.unitsById).sort(byName).find((u) => hasLooms(u, mi));
  return any ? [{ ...any, assumed: true }] : [];
}

// Assigned units with TFO for this fabric; if none and it uses TPM yarn, every TFO unit with types, marked assumed.
export function tfoUnitsFor(f, c, mi) {
  const calc = c || fabricCalc(f, mi);
  const mine = unitsOf(f.id, mi).filter((u) => unitHasTfo(calc, u, mi));
  if (mine.length) return mine;
  if (!calc.tpmLines.length) return [];
  return tfoUnits(mi).filter((u) => (mi.tfoTypesByUnit[u.id] || []).length).map((u) => ({ ...u, assumed: true }));
}

// Assigned units with a cost per pick.
export function costUnits(f, mi) {
  return unitsOf(f.id, mi).filter((u) => num(u.cost_per_pick) !== null);
}

// The one item, or { ask: step } from ask(list).
export function onlyOr(list, ask) {
  if (list && list.length === 1) return list[0];
  return { ask: ask(list || []) };
}

// ---------- numbers ----------
export function readNumber(text) {
  const r = readQty(String(text ?? ''));
  return r && Number.isFinite(r.value) ? r : null;
}

const RANGE_SINGLE_TOL = { rs: 0.5 };

// ---------- resolveSlots ----------
// → { s } or a question step. Only the slots of the type are read; answers to its questions (qdraft.answers) win.
export function resolveSlots(qdraft, type, qctx) {
  const raw = qdraft.raw || {};
  const a = qdraft.answers || {};
  const mi = qctx.mi;
  const now = qctx.now;
  const ctx = { idx: mi, aliases: qctx.aliases || [] };
  const slots = new Set(slotList(type));
  const has = (k) => slots.has(k);
  const numsRaw = raw.numbers || {};
  const s = {
    fabrics: [], fabric: null, yarn: null, unit: null, allUnits: false, group: null, width: null, shedding: '', panna: 0, tfoType: null,
    reed: null, plans: [], plan: null, date: null, period: null, person: null, words: '', field: '', figures: [], order: '', side: '',
    which: '', kind: '', target: '', defaultOnly: null, inUseOnly: null, filters: {}, ranges: [],
    num: { rate: null, change: null, rpm: null, metres: null, metres_per_day: null, kg: null, looms: null, days: null, n: null, value: null },
    raw, notes: [], text: {},
  };
  const req = (QTYPES[type] && QTYPES[type].required) || [];

  // fabrics, in the order written
  const fabricTexts = has('fabrics') ? (raw.fabrics || []).filter((x) => String(x || '').trim()) : [];
  for (let i = 0; i < fabricTexts.length; i++) {
    const text = fabricTexts[i];
    const qid = `q:fabric:${i}`;
    const ans = a[qid];
    if (ans && ans !== 'none' && mi.fabricsById[ans]) { s.fabrics.push(mi.fabricsById[ans]); continue; }
    if (ans === 'none') return q({ id: qid, kind: 'search', title: `Which fabric is "${text}"?`, text: 'Search for it in the master.', kinds: ['fabric'] });
    const found = findItem(text, ctx, ['fabric']);
    if (!found) return q({ id: qid, kind: 'search', title: `Which fabric is "${text}"?`, text: 'Nothing in the master has this name. Search for it, or say it another way.', kinds: ['fabric'] });
    if (found.pick) return choice(qid, `Which one is "${text}"?`, found.pick.map((x) => ({ value: x.item.id, label: itemLabel(x), sub: constructionText(x.item, ctx) })));
    if (found.maybe) return choice(qid, `Which fabric do you mean by "${text}"?`, [...found.maybe.slice(0, 6).map((x) => ({ value: x.item.id, label: itemLabel(x), sub: constructionText(x.item, ctx) })), { value: 'none', label: 'None of these: search' }], { kinds: ['fabric'], search: true });
    s.fabrics.push(found.item);
  }
  if (!s.fabrics.length && a['q:fabric:0'] && mi.fabricsById[a['q:fabric:0']]) s.fabrics.push(mi.fabricsById[a['q:fabric:0']]);
  s.fabric = s.fabrics[0] || null;

  // yarn
  const yarnText = has('yarn') ? String(raw.yarn || '').trim() : '';
  const yAns = a['q:yarn'];
  if (yAns && yAns !== 'none' && mi.yarnsById[yAns]) s.yarn = mi.yarnsById[yAns];
  else if (yarnText) {
    if (yAns === 'none') return q({ id: 'q:yarn', kind: 'search', title: `Which yarn is "${yarnText}"?`, text: 'Search for it in the master.', kinds: ['yarn'] });
    const found = findItem(yarnText, ctx, ['yarn']);
    if (!found) return q({ id: 'q:yarn', kind: 'search', title: `Which yarn is "${yarnText}"?`, text: 'Nothing in the master has this name. Search for it, or say it another way.', kinds: ['yarn'] });
    if (found.pick) return choice('q:yarn', `Which one is "${yarnText}"?`, found.pick.map((x) => ({ value: x.item.id, label: itemLabel(x) })));
    if (found.maybe) return choice('q:yarn', `Which yarn do you mean by "${yarnText}"?`, [...found.maybe.map((x) => ({ value: x.item.id, label: itemLabel(x) })), { value: 'none', label: 'None of these: search' }], { kinds: ['yarn'], search: true });
    s.yarn = found.item;
  }

  // unit
  const unitText = has('unit') ? String(raw.unit || '').trim() : '';
  const uAns = a['q:unit'];
  if (uAns === 'all') s.allUnits = true;
  else if (uAns && mi.unitsById[uAns]) s.unit = mi.unitsById[uAns];
  else if (unitText) {
    const m = matchUnit(unitText, mi);
    if (m.all) s.allUnits = true;
    else if (m.unit) s.unit = m.unit;
    else if (m.pick) return unitChoice('q:unit', `Which unit do you mean by "${unitText}"?`, m.pick);
    else return unitChoice('q:unit', `Which unit do you mean by "${unitText}"?`, Object.values(mi.unitsById).sort(byName));
  }
  s.text.unit = unitText;

  // shedding, panna (enums)
  if (has('shedding')) s.shedding = raw.shedding || '';
  if (has('panna')) s.panna = raw.panna === 'single' ? 1 : raw.panna === 'double' ? 2 : 0;

  // width
  const widthText = has('width') ? String(raw.width || '').trim() : '';
  const wAns = a['q:width'];
  if (wAns && num(wAns) !== null) s.width = num(wAns);
  else if (widthText) {
    const m = widthText.match(/\d+(?:\.\d+)?/);
    const w = m ? Number(m[0]) : null;
    const widths = s.unit ? unitWidths(mi.loomGroupsByUnit[s.unit.id] || []) : [];
    if (s.unit && widths.length && !widths.includes(w)) {
      return choice('q:width', `${s.unit.name} has looms of ${widths.map((x) => fmt.int(x)).join(' and ')} cm.`, widths.map((x) => ({ value: String(x), label: `${fmt.int(x)} cm` })), { text: w === null ? `Which width is "${widthText}"?` : `It has no ${fmt.int(w)} cm looms. Which width?` });
    }
    if (w === null || (!s.unit && (w < 100 || w > 400))) return info('q:width', `I could not read "${widthText}" as a loom width.`, 'Ask again with the width in cm, like 190 or 280.');
    s.width = w;
  }

  // loom group (L10)
  const groupText = has('loom_group') ? String(raw.loom_group || '').trim() : '';
  const gAns = a['q:group'];
  if (gAns) {
    const g = Object.values(mi.loomGroupsByUnit).flat().find((x) => x.id === gAns);
    if (g) s.group = g;
  } else if (groupText || (type === 'L10' && (s.width !== null || s.shedding))) {
    if (!s.unit) {
      const units = plannerUnits(mi);
      if (units.length === 1) s.unit = units[0];
      else return unitChoice('q:unit', 'Which unit?', units.length ? units : Object.values(mi.unitsById).sort(byName));
    }
    const m = matchGroup(groupText, s.unit, mi, { width: s.width, shedding: s.shedding });
    if (m.group) s.group = m.group;
    else if (m.pick) return choice('q:group', 'Which loom group?', m.pick.map((g) => ({ value: g.id, label: groupLabel(g), sub: `${fmt.int(num(g.looms))} looms` })));
    else return info('q:group', `${s.unit.name} has no such loom group.`, m.none.length ? `Its groups: ${m.none.map(groupLabel).join('; ')}.` : 'It has no loom groups yet.');
  }

  // TFO type
  const typeText = has('tfo_type') ? String(raw.tfo_type || '').trim() : '';
  const tAns = a['q:type'];
  if (tAns) s.tfoType = (mi.tables.TfoTypes || []).find((t) => t.id === tAns) || null;
  else if (typeText) {
    const m = matchTfoType(typeText, s.unit, mi);
    if (m.type) s.tfoType = m.type;
    else if (m.pick) return choice('q:type', `Which TFO type do you mean by "${typeText}"?`, typeOptions(m.pick, mi));
    else if (m.none.length) return choice('q:type', `Which TFO type do you mean by "${typeText}"?`, typeOptions(m.none, mi));
    else return info('q:type', 'No TFO types are entered yet.');
  }

  // reed
  if (has('reed') && String(raw.reed || '').trim()) {
    const m = String(raw.reed).match(/\d+(?:\.\d+)?/);
    const r = m ? reedCount(m[0]) : null;
    if (r === null) return info('q:reed', 'A reed count is a whole number from 20 to 200.', `I could not read "${raw.reed}" as one.`);
    s.reed = r;
  }
  if (has('default_only')) s.defaultOnly = raw.default_only === 'yes' ? true : raw.default_only === 'no' ? false : null;
  if (has('in_use_only')) s.inUseOnly = raw.in_use_only === 'yes' ? true : raw.in_use_only === 'no' ? false : null;

  // plans
  const planTexts = has('plans') ? (raw.plans || []).filter((x) => String(x || '').trim()) : [];
  for (let i = 0; i < planTexts.length; i++) {
    const qid = `q:plan:${i}`;
    const ans = a[qid];
    const row = ans ? (mi.tables.TfoBalancePlans || []).find((p) => p.id === ans) : null;
    if (row) { s.plans.push(planRef(row, mi)); continue; }
    const m = matchPlan(planTexts[i], s.unit, mi, qctx.planner, now);
    if (m.ref) s.plans.push(m.ref);
    else if (m.pick) return choice(qid, 'Which plan?', planOptions(m.pick, mi));
    else if (m.noneSaved) return info(qid, 'No plans are saved yet.');
    else if (m.needUnit) {
      const pu = planUnit(s, mi);
      if (pu.ask) return pu.ask;
      const again = matchPlan(planTexts[i], pu, mi, qctx.planner, now);
      if (again.ref) s.plans.push(again.ref);
      else if (again.pick) return choice(qid, 'Which plan?', planOptions(again.pick, mi));
      else return info(qid, `No saved plan is called "${planTexts[i]}".`, 'Ask again with the plan\'s name or date, or "latest plan".');
    } else return choice(qid, `Which plan do you mean by "${planTexts[i]}"?`, planOptions(m.none.slice(0, 12), mi));
  }
  if (!s.plans.length && a['q:plan:0']) {
    const row = (mi.tables.TfoBalancePlans || []).find((p) => p.id === a['q:plan:0']);
    if (row) s.plans.push(planRef(row, mi));
  }
  s.plan = s.plans[0] || null;

  // date and period
  const dateText = has('date') ? String(raw.date || '').trim() : '';
  if (dateText) {
    const d = readDate(dateText, now);
    if (!d) return info('q:date', `I could not read "${dateText}" as a date.`, 'Ask again with a date like 1 Oct.');
    if (d > now) return info('q:date', 'That date is after today.', 'Ask again with a date up to today.');
    s.date = d;
  }
  const periodText = has('period') ? String(raw.period || '').trim() : '';
  if (periodText) {
    const p = readPeriod(periodText, now);
    if (!p) return info('q:date', `I could not read "${periodText}" as a date.`, 'Ask again with a date like 1 Oct, or "this week".');
    if (p.from > now) return info('q:date', 'That date is after today.', 'Ask again with a date up to today.');
    s.period = p;
  }

  // person (H2): only against names already in the fetched change log, never the people list
  const personText = has('person') ? String(raw.person || '').trim() : '';
  if (a['q:person']) s.person = a['q:person'];
  else if (personText) {
    // the fetched log rides on the question draft (chat.jsx, answerDirect); qctx.extras is the fallback; access and
    // settings lines are left out first, so no name is matched from them
    const logSrc = (qdraft.extras && qdraft.extras.log) || (qctx.extras && qctx.extras.log) || [];
    const names = [...new Set(logSrc.filter((e) => e && ['Fabric', 'Yarn', 'Unit', 'TFO plan'].includes(e.type)).map((e) => String(e.who || '').trim()).filter(Boolean))];
    const eq = names.filter((n) => tidy(n) === tidy(personText));
    const first = eq.length ? eq : names.filter((n) => tidy(n).split(' ')[0] === tidy(personText).split(' ')[0]);
    if (first.length === 1) s.person = first[0];
    else if (first.length > 1) return choice('q:person', `Who is "${personText}"?`, first.map((n) => ({ value: n, label: n })));
    else return info('q:person', `No changes by "${personText}" in the last 500 changes.`);
  }

  // plain slots
  if (has('words')) s.words = String(raw.words || '').trim();
  for (const k of ['field', 'order', 'side', 'which', 'kind', 'target']) if (has(k)) s[k] = raw[k] || '';
  if (has('figures')) s.figures = (raw.figures || []).slice();
  if (has('filters')) {
    const f = raw.filters || {};
    s.filters = { weave: f.weave || '', finish: f.finish || '', tfo_class: f.tfo_class || '', loom_type: String(f.loom_type || '').trim(), end_use: String(f.end_use || '').trim() };
  }

  // numbers (numbers.x is listed as #x)
  for (const k of Object.keys(s.num)) {
    if (!has(`#${k}`)) continue;
    const text = String(numsRaw[k] ?? '').trim();
    const ans = a[`q:num:${k}`];
    if (ans !== undefined && num(ans) !== null) { s.num[k] = num(ans); continue; }
    if (!text) continue;
    // an outside warping charge keeps its unit: "30/kg", "2.5 per metre" (F10, 1.48.0)
    if (k === 'value' && type === 'F10' && s.field === 'warp_job') {
      const j = readWarpJob(text);
      if (!j || j.rate === null || j.basis === 'other') return info('q:num:value', `I could not read "${text}" as an outside warping charge.`, 'Ask again with it per kg of warp or per metre, like "₹30/kg".');
      // no unit written: always asked, as for a change ("30" is not ₹30 per metre because the charge in use is per metre)
      s.jobBasis = j.basis || (a['q:basis'] === 'kg' || a['q:basis'] === 'metre' ? a['q:basis'] : '');
      if (!s.jobBasis) return choice('q:basis', `₹${j.rate}: per kg of warp or per metre?`, [{ value: 'kg', label: `₹${j.rate} per kg of warp` }, { value: 'metre', label: `₹${j.rate} per greige metre` }]);
      s.text[k] = text;
      s.num[k] = j.rate;
      continue;
    }
    const r = readNumber(text);
    if (!r) return info(`q:num:${k}`, `I could not read "${text}" as a number.`, 'Ask again with the number.');
    s.text[k] = text;
    s.num[k] = r.value;
    if (k === 'n') {
      const n = Math.round(Math.abs(r.value));
      if (n < 1) return info('q:num:n', `I could not read "${text}" as a number of fabrics.`, 'Ask again with a number from 1 to 50.');
      if (n > 50) { s.num.n = 50; s.notes.push('Showing 50, the most a card lists.'); } else s.num.n = n;
    }
    if (k === 'change') s.num.changeSigned = !!r.signed;
  }

  // ranges
  if (has('ranges')) {
    for (const rg of raw.ranges || []) {
      if (!rg || !rg.field) continue;
      const lo = String(rg.min || '').trim() ? readNumber(rg.min) : null;
      const hi = String(rg.max || '').trim() ? readNumber(rg.max) : null;
      if (String(rg.min || '').trim() && !lo) s.notes.push(`"${rg.min}" could not be read as a number and was left out.`);
      if (String(rg.max || '').trim() && !hi) s.notes.push(`"${rg.max}" could not be read as a number and was left out.`);
      let min = lo ? lo.value : null;
      let max = hi ? hi.value : null;
      if (min === null && max === null) continue;
      if (min !== null && max !== null && min > max) [min, max] = [max, min];
      const single = (min !== null && max === null && !String(rg.max || '').trim()) || (min !== null && max !== null && min === max);
      if (single) {
        const tol = RANGE_SINGLE_TOL[rg.field] || 0;
        s.ranges.push({ field: rg.field, min: min - tol, max: min + tol, single: true, value: min });
      } else s.ranges.push({ field: rg.field, min, max });
    }
  }

  // required slots
  for (const k of req) {
    const ask = (QTYPES[type].askMissing || {})[k];
    if (k === 'fabric' && !s.fabrics.length) return q({ id: 'q:fabric:0', kind: 'search', title: 'Which fabric?', kinds: ['fabric'] });
    if (k === 'yarn' && !s.yarn) return q({ id: 'q:yarn', kind: 'search', title: 'Which yarn?', kinds: ['yarn'] });
    if (k === 'unit' && !s.unit) return unitChoice('q:unit', 'Which unit?', Object.values(mi.unitsById).sort(byName));
    if (k === 'date' && !s.date) return info('q:date', ask || 'Which date?');
    if (k === 'field' && !s.field) return info('q:field', ask || 'Which field?');
    if (k === 'ranges' && !s.ranges.length) return info('q:ranges', ask || 'Which range?');
    if (k === 'words' && !s.words) return info('q:words', ask || 'Ask again with the words to look for.');
    if (k === 'reed' && s.reed === null) return info('q:reed', ask || 'Which reed?');
    if (k in s.num && s.num[k] === null) return info(`q:num:${k}`, ask || 'Ask again with the number.');
  }
  return { s };
}

// A fabric's label for cards and lines.
export const fabricText = (f) => (f ? labelOf(f) : '');
export const isAssigned = (f, unit, mi) => !!(f && unit && (mi.assignmentsByFabric[f.id] || []).some((x) => x.unit_id === unit.id));
export const truthyFlag = truthy;
