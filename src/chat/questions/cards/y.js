// Chatbot questions Y1–Y10: yarns and rates (build spec 5.4). Pure builders (s, mi, x) → card | { ask }.
// mi is the master-only index: rates are master rates only. Nothing here writes.
import { NE_TO_DENIER, fmt, isTpm, masterRateRow, num, rateReview, reviewText, tfoEff, tfoOutput, tpmDelta, truthy, yarnCountLabel, yarnDenier, yarnRate } from '../../../calc.js';
import { rateReach, reachText, reviewList } from '../../../rateReview.js';
import { spindlesPerSide } from '../../../machines.js';
import { tfoUnits } from '../../../planner.js';
import { matchYarn } from '../../match.js';
import { T, card, kv, list, message, oldRateNote, table } from '../model.js';
import { ask, dayOf, info } from './_shared.js';

const yarnTo = (y) => `/yarn/${y.id}`;
const yarnLink = (y) => ({ label: `Open ${y.name}`, to: yarnTo(y) });
const byName = (a, b) => String(a.name).localeCompare(String(b.name), 'en', { numeric: true });
const d10 = (v) => String(v || '').slice(0, 10);
const needYarn = () => ask(info('Which yarn? Ask again with the yarn name.'));
// A TPM yarn's rate is its base yarn's rate plus its delta: rate questions about it read the base.
const baseFor = (y, mi) => (isTpm(y) ? mi.yarnsById[y.base_yarn_id] || null : y);
const signed = (v) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmt.rate(Math.abs(v))}`);
const pctText = (from, to) => (from ? `${to - from >= 0 ? '+' : '−'}${fmt.n(Math.abs(((to - from) / from) * 100), 1)}%` : '');
const ratedRows = (yarnId, mi) => (mi.ratesByYarn[yarnId] || []).filter((r) => num(r.rate) !== null);

// ---------- Y1 Yarn rate now ----------
function Y1(s, mi, x) {
  const y = s.yarn;
  if (!y) return needYarn();
  const r = rateReview(y, mi, dayOf(x), x.reviewDays);
  const now = yarnRate(y, mi);
  if (!now) {
    const b = baseFor(y, mi);
    const text = isTpm(y) ? (b ? `${y.name} has no rate yet: its base yarn ${b.name} has no rate.` : `${y.name} has no base yarn, so it has no rate.`) : `${y.name} has no rate yet.`;
    return card('Y1', { title: `Yarn rate: ${y.name}`, blocks: [message(text)], links: [yarnLink(y)] });
  }
  const base = baseFor(y, mi);
  return card('Y1', {
    title: `Yarn rate: ${y.name}`,
    blocks: [kv([
      { label: 'Rate', value: `${T.rate(now.rate)} / kg`, sub: isTpm(y) ? `${base ? base.name : 'Base'} ${T.rate(now.baseRate)} + ${T.rate(now.delta)}` : undefined },
      { label: 'Rate from', value: T.date(r.rateFrom) || 'No date' },
      { label: 'Last checked', value: T.date(r.checked) || '—' },
      { label: 'Days old', value: r.days === null || r.days === undefined ? '—' : T.days(r.days) },
      { label: 'Status', value: r.needs ? reviewText(r) : 'OK', tone: r.needs ? 'amber' : '' },
    ])],
    notes: [`A rate counts as old after ${T.days(x.reviewDays)}.`],
    links: [yarnLink(y), isTpm(y) && base ? yarnLink(base) : null],
  });
}

// ---------- Y2 Rate history and change ----------
function Y2(s, mi) {
  const y = s.yarn;
  if (!y) return needYarn();
  const base = baseFor(y, mi);
  if (!base) return card('Y2', { blocks: [message(`${y.name} has no base yarn, so it has no rate history.`)], links: [yarnLink(y)] });
  const notes = [isTpm(y) ? `${y.name} follows ${base.name}.` : ''];
  const rows = ratedRows(base.id, mi);
  if (!rows.length) return card('Y2', { title: `Rate history: ${base.name}`, blocks: [message(`${base.name} has no rate yet.`)], notes, links: [yarnLink(base)] });
  const to = rows[0];
  let from = rows[rows.length - 1];
  if (s.date) {
    const hit = rows.find((r) => d10(r.effective_date) <= s.date);
    if (hit) from = hit;
    else notes.push(`No rate before ${T.date(s.date)}; the first rate is used.`);
  }
  const a = num(from.rate), b = num(to.rate);
  const fromDate = s.date && d10(from.effective_date) <= s.date ? s.date : d10(from.effective_date);
  return card('Y2', {
    title: `Rate history: ${base.name}`,
    blocks: [
      kv([{ label: 'Change', value: `${signed(b - a)} (${pctText(a, b) || '0%'})`, sub: `from ${T.rate(a)} on ${T.date(fromDate) || 'no date'} to ${T.rate(b)}`, tone: b > a ? 'bad' : b < a ? 'good' : '' }]),
      list(rows.map((r) => ({ label: T.rate(num(r.rate)), sub: T.date(r.effective_date) || 'no date' })), { title: 'Every rate, newest first' }),
    ],
    notes,
    links: [yarnLink(base)],
  });
}

// ---------- Y3 Rate on a date ----------
function Y3(s, mi) {
  const y = s.yarn;
  if (!y) return needYarn();
  if (!s.date) return ask(info('Which date? Ask again with a date like 1 Oct.'));
  const base = baseFor(y, mi);
  const notes = [isTpm(y) ? 'The TPM delta is not dated: today\'s delta is used.' : ''];
  const r = yarnRate(y, mi, s.date);
  if (!r) {
    const rows = base ? ratedRows(base.id, mi) : [];
    const oldest = rows[rows.length - 1];
    const text = !rows.length ? `${y.name} has no rate yet.` : `${y.name} had no rate on or before ${T.date(s.date)}. Its first rate is from ${T.date(oldest.effective_date) || 'a blank date'}.`;
    return card('Y3', { title: `Rate on ${T.date(s.date)}: ${y.name}`, blocks: [message(text)], notes, links: [yarnLink(base || y)] });
  }
  return card('Y3', {
    title: `Rate on ${T.date(s.date)}: ${y.name}`,
    blocks: [kv([
      { label: `Rate on ${T.date(s.date)}`, value: `${T.rate(r.rate)} / kg`, sub: isTpm(y) && base ? `${base.name} ${T.rate(r.baseRate)} + ${T.rate(r.delta)}` : undefined },
      { label: 'Rate from', value: T.date(r.date) || 'No date' },
    ])],
    notes,
    links: [yarnLink(base || y)],
  });
}

// ---------- Y4 Rates changed in a period ----------
function Y4(s, mi, x) {
  const today = dayOf(x);
  let period = s.period;
  if (!period && s.date) period = { from: s.date, to: today, label: `Since ${T.date(s.date)}` };
  if (!period) period = { from: `${today.slice(0, 7)}-01`, to: today, label: 'This month' };
  const items = [];
  for (const y of Object.values(mi.yarnsById)) {
    if (isTpm(y)) continue;
    const rows = ratedRows(y.id, mi);
    const inside = rows.filter((r) => d10(r.effective_date) >= period.from && d10(r.effective_date) <= period.to);
    if (!inside.length) continue;
    const nw = inside[0];
    const old = rows.find((r) => d10(r.effective_date) && d10(r.effective_date) < period.from) || null;
    const a = old ? num(old.rate) : null, b = num(nw.rate);
    items.push({
      label: y.name,
      value: old ? `${T.rate(a)} → ${T.rate(b)}` : T.rate(b),
      sub: old ? `${signed(b - a)} (${pctText(a, b) || '0%'}) · from ${T.date(nw.effective_date)}` : `first rate · from ${T.date(nw.effective_date)}`,
      tone: old && b > a ? 'bad' : old && b < a ? 'good' : '',
      to: yarnTo(y),
      date: d10(nw.effective_date),
    });
  }
  items.sort((a, b) => b.date.localeCompare(a.date) || a.label.localeCompare(b.label, 'en', { numeric: true }));
  return card('Y4', {
    blocks: [items.length ? list(items.map(({ date, ...it }) => it)) : message(`No yarn rate changed in this period.`)],
    notes: [period.label, 'A TPM yarn follows its base yarn.'],
    links: [{ label: 'Open Yarns', to: '/yarns' }],
  });
}

// ---------- Y5 Rates due for review ----------
function Y5(s, mi, x) {
  const L = reviewList(mi, dayOf(x), x.reviewDays);
  return card('Y5', {
    blocks: [
      kv([{ label: 'Review after', value: T.days(x.reviewDays) }, { label: 'To review', value: T.int(L.count), tone: L.count ? 'amber' : '' }]),
      L.toReview.length ? list(L.toReview.map((r) => ({ label: r.yarn.name, value: reviewText(r), sub: reachText(r.reach), tone: 'amber', to: yarnTo(r.yarn) }))) : message('No yarn rate needs review.'),
    ],
    notes: ['Most used first. Unused yarns and yarns with no rate are not counted.'],
    links: [{ label: 'Yarn rates to review', to: '/yarns/review' }],
  });
}

// ---------- Y6 Yarns with no rate, or not used ----------
export function unusedYarns(mi) {
  const used = new Set((mi.tables.FabricYarns || []).filter((l) => mi.fabricsById[l.fabric_id]).map((l) => l.yarn_id));
  return Object.values(mi.yarnsById).filter((y) => (isTpm(y) ? !used.has(y.id) : rateReach(y.id, mi).fabrics === 0)).sort(byName);
}

export function noRateYarns(mi, x) {
  return reviewList(mi, dayOf(x), x.reviewDays).noRate;
}

function Y6(s, mi, x) {
  const which = s.which === 'no_rate' || s.which === 'not_used' ? s.which : 'both';
  const blocks = [];
  if (which !== 'not_used') {
    const none = noRateYarns(mi, x);
    blocks.push(none.length ? list(none.map((r) => ({ label: r.yarn.name, sub: reachText(r.reach), to: yarnTo(r.yarn) })), { title: `No rate (${none.length})` }) : message('Every base yarn has a rate.'));
  }
  if (which !== 'no_rate') {
    const un = unusedYarns(mi);
    blocks.push(un.length ? list(un.map((y) => ({ label: y.name, sub: isTpm(y) ? 'TPM yarn' : 'Base yarn, not used directly or through a TPM yarn', to: yarnTo(y) })), { title: `Not used in any fabric (${un.length})` }) : message('Every yarn is used in a fabric.'));
  }
  return card('Y6', {
    blocks,
    notes: [which !== 'not_used' ? 'A TPM yarn takes its base yarn\'s rate, so only base yarns can lack one.' : ''],
    links: [{ label: 'Yarn rates to review', to: '/yarns/review' }],
  });
}

// ---------- Y7 Yarn details ----------
function Y7(s, mi) {
  const y = s.yarn;
  if (!y) return needYarn();
  const d = yarnDenier(y, mi);
  const ne = y.count_unit === 'Ne' && num(y.count) ? fmt.n(num(y.count), num(y.count) % 1 ? 1 : 0) : d ? `≈${fmt.n(NE_TO_DENIER / d, 1)}` : '—';
  const text = (v) => (v === null || v === undefined || String(v).trim() === '' ? '—' : String(v));
  const base = isTpm(y) ? mi.yarnsById[y.base_yarn_id] || null : null;
  return card('Y7', {
    title: `Yarn details: ${y.name}`,
    blocks: [kv([
      { label: 'Name', value: y.name },
      { label: 'Kind', value: isTpm(y) ? 'TPM' : 'Base' },
      { label: 'Count', value: yarnCountLabel(y, mi) || '—' },
      { label: 'Costing denier', value: d ? fmt.n(d, 1) : '—' },
      { label: 'Ne', value: ne },
      { label: 'Filaments', value: text(y.filaments) },
      { label: 'Material', value: text(y.material) },
      { label: 'Form', value: text(y.form) },
      { label: 'Lustre', value: text(y.lustre) },
      isTpm(y) ? { label: 'Base yarn', value: base ? base.name : 'Not set' } : null,
      isTpm(y) ? { label: 'TPM', value: num(y.tpm) === null ? '—' : T.int(num(y.tpm)) } : null,
      isTpm(y) ? { label: 'Twist', value: text(y.twist) } : null,
    ])],
    links: [yarnLink(y), base ? yarnLink(base) : null],
  });
}

// ---------- Y8 TPM yarns of a base yarn ----------
function Y8(s, mi, x) {
  const y = s.yarn;
  if (!y) return needYarn();
  const base = baseFor(y, mi);
  if (!base) return card('Y8', { blocks: [message(`${y.name} has no base yarn.`)], links: [yarnLink(y)] });
  const tpm = Object.values(mi.yarnsById).filter((t) => isTpm(t) && t.base_yarn_id === base.id).sort(byName);
  const r = rateReview(base, mi, dayOf(x), x.reviewDays);
  return card('Y8', {
    title: `TPM yarns of ${base.name}`,
    blocks: [tpm.length
      ? table(['TPM yarn', 'TPM', 'Twist', 'Delta', 'Rate'], tpm.map((t) => { const rt = yarnRate(t, mi); return [t.name, num(t.tpm) === null ? '—' : T.int(num(t.tpm)), t.twist || '—', T.rate(tpmDelta(t)), rt ? T.rate(rt.rate) : 'no rate']; }), { align: ['l', 'r', 'l', 'r', 'r'] })
      : message(`No TPM yarns are made from ${base.name}.`)],
    notes: [isTpm(y) ? `${y.name} is a TPM yarn: the TPM yarns of its base ${base.name} are shown.` : '', 'Rate = base rate + delta, per kg.', r && r.needs ? oldRateNote([r]) : ''],
    links: [yarnLink(base)],
  });
}

// ---------- Y9 TFO output of a TPM yarn ----------
export function baseYarnText(y, mi) {
  const tpm = Object.values(mi.yarnsById).filter((t) => isTpm(t) && t.base_yarn_id === y.id).sort(byName);
  return `${y.name} is a base yarn. Its TPM yarns: ${tpm.length ? tpm.map((t) => t.name).join(', ') : 'none'}.`;
}

// TFO units to show for a TPM yarn: the one asked about, else those with a speed for it, else every TFO unit.
export function speedUnits(s, y, mi) {
  if (s.unit) return [s.unit];
  const all = tfoUnits(mi).filter((u) => (mi.tfoTypesByUnit[u.id] || []).length);
  const withSpeed = all.filter((u) => (mi.speedsByUnit[u.id] || []).some((sp) => sp.yarn_id === y.id));
  return withSpeed.length ? withSpeed : all;
}

function Y9(s, mi) {
  const y = s.yarn;
  if (!y) return needYarn();
  if (!isTpm(y)) return card('Y9', { blocks: [message(baseYarnText(y, mi))], links: [yarnLink(y)] });
  const units = speedUnits(s, y, mi);
  if (!units.length) return card('Y9', { blocks: [message('No unit has a TFO division with TFO types entered.')], links: [yarnLink(y)] });
  const rows = [];
  const blocks = [];
  for (const u of units) {
    if (!truthy(u.has_tfo) || !(mi.tfoTypesByUnit[u.id] || []).length) { blocks.push(message(`${u.name} has no TFO division.`)); continue; }
    for (const type of mi.tfoTypesByUnit[u.id] || []) {
      if (s.tfoType && s.tfoType.id !== type.id) continue;
      const sp = (mi.speedsByUnit[u.id] || []).find((r) => r.tfo_type_id === type.id && r.yarn_id === y.id) || null;
      const label = `${u.name} · ${type.name}`;
      if (!sp) { rows.push([label, 'No speed', '—', '—', '—', '—']); continue; }
      const eff = tfoEff(sp, type, u);
      const q = tfoOutput(sp.rpm, y.tpm, eff, yarnDenier(y, mi));
      const side = q === null ? null : q * spindlesPerSide(type);
      rows.push([label, T.int(num(sp.rpm)), T.pct(eff), q === null ? '—' : fmt.n(q, 3), T.n1(side), T.n1(side === null ? null : side * 2)]);
    }
  }
  if (rows.length) blocks.unshift(table(['Unit · type', 'RPM', 'Eff.', 'kg / spindle / day', 'kg / side / day', 'kg / machine / day'], rows, { align: ['l', 'r', 'r', 'r', 'r', 'r'] }));
  return card('Y9', {
    title: `TFO output: ${y.name}`,
    blocks,
    notes: ['RPM as stored (already × 2).', 'A machine has 2 sides.'],
    links: [yarnLink(y), ...units.map((u) => ({ label: `Open ${u.name}`, to: `/unit/${u.id}` }))],
  });
}

// ---------- Y10 Yarns of a count ----------
function Y10(s, mi, x) {
  const words = String(s.words || '').trim();
  if (!words) return ask(info('Which count? Ask again like "which 60s yarns do we have".'));
  const aliases = (x.aliases || []).filter((a) => a.kind === 'yarn').map((a) => ({ text: a.text, side: a.side, id: a.target_id }));
  const m = matchYarn(words, Object.values(mi.yarnsById), '', aliases);
  if (m.q.num === null) return card('Y10', { blocks: [message('Give a count, like 60s or 75D.')], links: [{ label: 'Open Yarns', to: '/yarns' }] });
  const opts = m.how === 'alias' && m.pick ? [{ yarn: m.pick, why: 'a name learned in chat' }] : m.options;
  return card('Y10', {
    title: `Yarns: ${words}`,
    blocks: [opts.length ? list(opts.map((o) => ({ label: o.yarn.name, sub: o.why, to: yarnTo(o.yarn) }))) : message(`No yarn of that count is in the master.`)],
    notes: ['Closest first, as the Chatbot\'s matcher reads them.'],
    links: [{ label: 'Open Yarns', to: '/yarns' }],
  });
}

export const BUILDERS = { Y1, Y2, Y3, Y4, Y5, Y6, Y7, Y8, Y9, Y10 };
