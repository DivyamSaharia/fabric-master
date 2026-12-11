// Chatbot questions P1–P9: saved plans, read only (build spec 5.4). A plan is opened as the Planner opens it
// (cleanPlan(linesToPlan(...))) and worked out on today's master with computePlan. Nothing is saved or changed.
import { fmt, num, reviewText } from '../../../calc.js';
import { allUnitsRollup, cleanPlan, computePlan, editedSettings, groupLabel, linesToPlan, qualityIndex, reedUse } from '../../../planner.js';
import { planReview, planReviewText } from '../../../rateReview.js';
import { signedPct } from '../../../screens/planner.jsx';
import { T, card, kv, list, message, oldRateNote, side, table, toneOf } from '../model.js';
import { ask, dayOf, info } from './_shared.js';
import { PLAN_NOTE, planFor } from './u.js';

const PLANNER = { label: 'Open the Planner', to: '/planner' };
const d10 = (v) => String(v || '').slice(0, 10);
const newestFirst = (a, b) => d10(b.plan_date).localeCompare(d10(a.plan_date)) || String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
const unitName = (id, mi) => (mi.unitsById[id] || {}).name || 'a deleted unit';
const planNotes = (ref, mi) => [`${ref.label} · ${unitName(ref.unitId, mi)}`, ref.saved ? PLAN_NOTE : ''];
const signedKg = (v) => (v === null || v === undefined ? '—' : `${v > 0.05 ? '+' : v < -0.05 ? '−' : ''}${fmt.n(Math.abs(v), 1)}`);

// A plan question's plan: { ref, model } or a card / { ask } to return as it is.
function open(s, mi, type) {
  const p = planFor(s, mi, type);
  if (p.ask) return { out: p };
  if (p.card) return { out: p.card };
  return { ref: p.ref, model: computePlan(p.ref.plan, mi) };
}

// ---------- P1 Saved plans ----------
function P1(s, mi) {
  const rows = (mi.tables.TfoBalancePlans || []).filter((p) => !s.unit || p.unit_id === s.unit.id).slice().sort(newestFirst);
  return card('P1', {
    title: s.unit ? `Saved plans: ${s.unit.name}` : 'Saved plans',
    blocks: [rows.length
      ? list(rows.map((p) => ({ label: p.name || 'Plan', sub: [T.date(p.plan_date) || 'no date', unitName(p.unit_id, mi), p.created_by ? `saved by ${p.created_by}` : ''].filter(Boolean).join(' · ') })))
      : message(s.unit ? `No plan is saved for ${s.unit.name} yet.` : 'No plans are saved yet.')],
    notes: [rows.length ? PLAN_NOTE : ''],
    links: [PLANNER],
  });
}

// ---------- P2 Plan totals ----------
function P2(s, mi, x) {
  const { out, ref, model } = open(s, mi, 'P2');
  if (out) return out;
  const t = model.totals;
  const needRpm = model.notes.needRpm.length;
  return card('P2', {
    blocks: [kv([
      { label: 'Realisation per day', value: T.rs0(t.plantRealisation) },
      { label: 'Profit per day', value: T.rs0(t.plantProfit), tone: toneOf(t.plantProfit), sub: t.costPerPick === null ? 'The unit has no cost per pick' : `At ${T.pick(t.costPerPick)} cost per pick` },
      { label: 'Looms', value: `${T.int(t.looms)} of ${T.int(t.capacity)}` },
      { label: 'Metres per day', value: T.m(t.metresPerDay) },
      { label: 'Yarn per day', value: T.kg(t.yarnKg) },
      { label: 'Average realisation per pick', value: T.pick(t.avgPerPick) },
    ])],
    notes: [
      ...planNotes(ref, mi),
      needRpm ? `${needRpm} ${needRpm === 1 ? 'row has' : 'rows have'} no loom RPM: left out of the totals.` : '',
      'Worked out on today\'s master, as the Planner does when it opens the plan.',
      oldRateNote(planReview(model, mi, dayOf(x), x.reviewDays)),
    ],
    links: [PLANNER],
  });
}

// ---------- P3 Plan TPM balance ----------
function P3(s, mi) {
  const { out, ref, model } = open(s, mi, 'P3');
  if (out) return out;
  if (!model.hasTfo) return card('P3', { blocks: [message(`No TFO at ${unitName(ref.unitId, mi)}, so no TPM balance.`)], notes: planNotes(ref, mi), links: [PLANNER] });
  const rows = model.balance.map((b) => [b.yarn.name, T.n1(b.consumption), T.n1(b.output), T.n1(b.received), signedKg(b.balance), signedPct(b.pct)]);
  const short = model.balance.filter((b) => b.balance < -0.005).length;
  return card('P3', {
    blocks: [rows.length
      ? table(['TPM yarn', 'Used', 'Made', 'Received', 'Balance', '%'], rows, { align: ['l', 'r', 'r', 'r', 'r', 'r'] })
      : message('This plan uses, makes and receives no TPM yarn.')],
    notes: [...planNotes(ref, mi), 'kg per day. Short yarns first.', short ? `${short} TPM ${short === 1 ? 'yarn is' : 'yarns are'} short.` : rows.length ? 'No TPM yarn is short.' : ''],
    links: [PLANNER],
  });
}

// ---------- P4 Plan production and consumption ----------
function P4(s, mi) {
  const { out, ref, model } = open(s, mi, 'P4');
  if (out) return out;
  const which = s.which === 'consumption' ? 'consumption' : 'production';
  if (which === 'production') {
    const rfd = new Set(model.groups.flatMap((g) => g.rows.filter((r) => r.looms > 0 && r.soldAs === 'rfd').map((r) => r.fabricId)));
    const rows = model.production.map((p) => [`${p.q.label}${p.q.both && rfd.has(p.q.id) ? ' (sold as RFD)' : ''}`, T.int(p.looms), p.loomsNoRate === p.looms ? 'No RPM' : T.int(p.metres)]);
    return card('P4', {
      title: 'Plan production by quality',
      blocks: [rows.length ? table(['Quality', 'Looms', 'm / day'], rows, { align: ['l', 'r', 'r'], total: ['Total', T.int(model.totals.looms), T.int(model.totals.metresPerDay)] }) : message('This plan has no looms entered.')],
      notes: [...planNotes(ref, mi), model.production.some((p) => p.loomsNoRate) ? 'Looms with no loom RPM add no metres.' : ''],
      links: [PLANNER],
    });
  }
  const kind = s.kind === 'base' || s.kind === 'tpm' ? s.kind : 'both';
  const cons = model.consumption.filter((c) => (kind === 'base' ? !c.tpm : kind === 'tpm' ? c.tpm : true));
  const sum = (k) => cons.reduce((a, c) => a + c[k], 0);
  return card('P4', {
    title: `Plan yarn consumption${kind === 'base' ? ' (base yarns)' : kind === 'tpm' ? ' (TPM yarns)' : ''}`,
    blocks: [cons.length
      ? table(['Yarn', 'Warp kg', 'Weft kg', 'Total kg'], cons.map((c) => [c.yarn.name, T.n1(c.warp), T.n1(c.weft), T.n1(c.total)]), { align: ['l', 'r', 'r', 'r'], total: ['Total', T.n1(sum('warp')), T.n1(sum('weft')), T.n1(sum('total'))] })
      : message('No yarn of that kind is used in this plan.')],
    notes: [...planNotes(ref, mi), 'kg per day, shortage included.'],
    links: [PLANNER],
  });
}

// ---------- P5 Two plans compared ----------
function P5(s, mi, x) {
  if ((s.plans || []).length < 2) return ask(info('Name two plans to compare.'));
  const [A, B] = s.plans.slice(0, 2);
  const a = computePlan(A.plan, mi);
  const b = computePlan(B.plan, mi);
  const ta = a.totals, tb = b.totals;
  const blocks = [side(['', A.label, B.label], [
    { label: 'Realisation per day', values: [T.rs0(ta.plantRealisation), T.rs0(tb.plantRealisation)] },
    { label: 'Profit per day', values: [T.rs0(ta.plantProfit), T.rs0(tb.plantProfit)], tone: [toneOf(ta.plantProfit), toneOf(tb.plantProfit)] },
    { label: 'Looms', values: [`${T.int(ta.looms)} of ${T.int(ta.capacity)}`, `${T.int(tb.looms)} of ${T.int(tb.capacity)}`] },
    { label: 'Metres per day', values: [T.m(ta.metresPerDay), T.m(tb.metresPerDay)] },
    { label: 'Yarn per day', values: [T.kg(ta.yarnKg), T.kg(tb.yarnKg)] },
    { label: 'TPM yarns short', values: [T.int(ta.short), T.int(tb.short)] },
  ])];
  const prod = new Map();
  for (const [i, m] of [[0, a], [1, b]]) for (const p of m.production) {
    const e = prod.get(p.q.id) || { label: p.q.label, looms: [0, 0], metres: [0, 0] };
    e.looms[i] = p.looms;
    e.metres[i] = p.metres;
    prod.set(p.q.id, e);
  }
  const changed = [...prod.values()].filter((e) => e.looms[0] !== e.looms[1] || Math.abs(e.metres[0] - e.metres[1]) >= 0.5).sort((p, q) => p.label.localeCompare(q.label, 'en', { numeric: true }));
  if (changed.length) blocks.push(table(['Quality', 'Looms A → B', 'm / day A → B'], changed.map((e) => [e.label, `${T.int(e.looms[0])} → ${T.int(e.looms[1])}`, `${T.int(e.metres[0])} → ${T.int(e.metres[1])}`]), { align: ['l', 'r', 'r'], title: 'Looms and metres changed' }));
  const bal = new Map();
  for (const [i, m] of [[0, a], [1, b]]) for (const r of m.balance) {
    const e = bal.get(r.yarn.id) || { name: r.yarn.name, v: [0, 0] };
    e.v[i] = r.balance;
    bal.set(r.yarn.id, e);
  }
  const balChanged = [...bal.values()].filter((e) => Math.abs(e.v[0] - e.v[1]) > 0.05).sort((p, q) => p.name.localeCompare(q.name, 'en', { numeric: true }));
  if (balChanged.length) blocks.push(table(['Yarn', 'A', 'B'], balChanged.map((e) => [e.name, signedKg(e.v[0]), signedKg(e.v[1])]), { align: ['l', 'r', 'r'], title: 'TPM balance changed (kg per day)' }));
  const today = dayOf(x);
  const old = [...planReview(a, mi, today, x.reviewDays), ...planReview(b, mi, today, x.reviewDays)];
  return card('P5', {
    blocks,
    notes: [
      `A = ${A.label} · ${unitName(A.unitId, mi)}; B = ${B.label} · ${unitName(B.unitId, mi)}`,
      A.unitId !== B.unitId ? 'The plans are for different units.' : '',
      !changed.length ? 'Looms and metres are the same quality by quality.' : '',
      'Both worked out on today\'s master.',
      oldRateNote(old),
      A.saved || B.saved ? PLAN_NOTE : '',
    ],
    links: [PLANNER],
  });
}

// ---------- P6 All units ----------
function P6(s, mi, x) {
  const r = allUnitsRollup(mi);
  if (!r.units.length) return card('P6', { blocks: [message('No unit has loom groups entered yet.')], links: [PLANNER] });
  const rows = r.units.map((u) => (u.model
    ? [u.unit.name, `${u.row.name || 'Plan'} · ${T.date(u.row.plan_date)}`, T.int(u.model.totals.looms), T.int(u.model.totals.metresPerDay), T.rs0(u.model.totals.plantRealisation), T.rs0(u.model.totals.plantProfit)]
    : [u.unit.name, 'No saved plan', '—', '—', '—', '—']));
  const today = dayOf(x);
  const old = r.units.filter((u) => u.model).flatMap((u) => planReview(u.model, mi, today, x.reviewDays));
  return card('P6', {
    blocks: [table(['Unit', 'Plan', 'Looms', 'm / day', 'Realisation / day', 'Profit / day'], rows, {
      align: ['l', 'l', 'r', 'r', 'r', 'r'],
      total: ['All units', `${T.int(r.totals.plans)} ${r.totals.plans === 1 ? 'plan' : 'plans'}`, `${T.int(r.totals.looms)} of ${T.int(r.totals.capacity)}`, T.int(r.totals.metresPerDay), T.rs0(r.totals.plantRealisation), T.rs0(r.totals.plantProfit)],
    })],
    notes: ['The latest saved plan of each unit, worked out on today\'s master.', oldRateNote(old)],
    links: [{ label: 'Open the Planner (All units)', to: '/planner' }],
  });
}

// ---------- P7 Plan settings off master ----------
const setVal = (what, v) => (v === null || v === undefined ? '—' : /%/.test(what) ? T.pct(v) : fmt.n(v, Number.isInteger(v) ? 0 : 1));

function P7(s, mi) {
  const p = planFor(s, mi, 'P7');
  if (p.ask) return p;
  if (p.card) return p.card;
  const ref = p.ref;
  const edits = editedSettings(ref.plan, mi);
  const reeds = Object.values(reedUse(ref.plan, mi).rows).filter((r) => r.mode === 'all' || r.mode === 'split');
  const blocks = [];
  if (edits.length) blocks.push(table(['What', 'Item', 'Plan', 'Master'], edits.map((e) => [e.what, e.item, setVal(e.what, e.value), setVal(e.what, e.master)]), { align: ['l', 'l', 'r', 'r'] }));
  if (reeds.length) {
    blocks.push(list(reeds.map((r) => ({
      label: `${r.q.label} · ${groupLabel(r.group)}`,
      sub: `${r.parts.map((x) => (r.mode === 'all' ? `reed ${x.count}` : `reed ${x.count}: ${T.int(x.looms)} ${x.looms === 1 ? 'loom' : 'looms'}`)).join(', ')} (default ${r.qr.def === null ? 'none' : r.qr.def})`,
    })), { title: 'Reeds off the default' }));
  }
  return card('P7', {
    blocks: blocks.length ? blocks : [message('This plan uses the master values throughout.')],
    notes: planNotes(ref, mi),
    links: [PLANNER],
  });
}

// ---------- P8 Plans using a fabric ----------
function P8(s, mi) {
  const f = s.fabric;
  if (!f) return ask(info('Which fabric? Ask again with its name.'));
  const q = qualityIndex(mi).byMember[f.id];
  const lines = mi.tables.TfoBalanceLines || [];
  const items = [];
  for (const row of (mi.tables.TfoBalancePlans || []).slice().sort(newestFirst)) {
    if (!q) break;
    const plan = cleanPlan(linesToPlan(row.unit_id, lines.filter((l) => l.plan_id === row.id)), mi);
    const groups = new Map();
    for (const r of plan.looms) {
      const n = num(r.looms) ?? 0;
      if (r.fabricId !== q.id || !(n > 0)) continue;
      groups.set(r.groupId, (groups.get(r.groupId) || 0) + n);
    }
    if (!groups.size) continue;
    const total = [...groups.values()].reduce((a, b) => a + b, 0);
    const gl = [...groups.entries()].map(([gid, n]) => `${groupLabel((mi.loomGroupsByUnit[row.unit_id] || []).find((g) => g.id === gid))}: ${T.int(n)}`).join(', ');
    items.push({ label: row.name || 'Plan', value: `${T.int(total)} ${total === 1 ? 'loom' : 'looms'}`, sub: [T.date(row.plan_date) || 'no date', unitName(row.unit_id, mi), gl].join(' · ') });
  }
  return card('P8', {
    title: `Plans using ${f.name}`,
    blocks: [items.length ? list(items) : message(`No saved plan uses ${f.name}.`)],
    notes: [q && q.both ? 'Its greige and RFD versions count as one quality, as in the Planner.' : '', items.length ? PLAN_NOTE : ''],
    links: [PLANNER],
  });
}

// ---------- P9 Old rates in a plan ----------
function P9(s, mi, x) {
  const { out, ref, model } = open(s, mi, 'P9');
  if (out) return out;
  const L = planReview(model, mi, dayOf(x), x.reviewDays);
  return card('P9', {
    blocks: [L.length ? list(L.map((r) => ({ label: r.yarn.name, value: reviewText(r), sub: r.rateFrom ? `Rate from ${T.date(r.rateFrom)}` : 'No rate date', tone: 'amber', to: `/yarn/${r.yarn.id}` }))) : message('No yarn rate to review in this plan.')],
    notes: [...planNotes(ref, mi), planReviewText(L, x.reviewDays)],
    links: [{ label: 'Yarn rates to review', to: '/yarns/review' }, PLANNER],
  });
}

export const BUILDERS = { P1, P2, P3, P4, P5, P6, P7, P8, P9 };
