// Question cards C1–C7: compare and rank (build spec 5.4), with the screens' own functions (computeRows as the Fabrics
// list and Ranking use it, compareState and spindleCompareSides as Compare uses them, computePlan as the Planner).
import {
  baseOf, compareWidths, fabricCalc, fmt, isTpm, loomRealisationForUnit, num, spindleCompareSides, spindleProfit, totalSpindlesShown, tpmDelta, unitProfit, yarnRate,
  TFO_CLASSES,
} from '../../../calc.js';
import { fabricsToReview, planReview, rateReach, reachText } from '../../../rateReview.js';
import { saleHistory, pastRateView } from '../../../saleRates.js';
import { unitsOf } from '../../../describe.js';
import { computePlan, tfoUnits } from '../../../planner.js';
import { labelOf } from '../../resolver.js';
import { computeRows, defaultFilters } from '../../../screens/fabrics.jsx';
import { compareState } from '../../../screens/compare.jsx';
import { card, kv, list, side, message, oldRateNote, manyOldNote, T, toneOf } from '../model.js';
import { latestPlan, planUnit, rowOf } from '../slots.js';

const ask = (id, title, text) => ({ ask: { type: 'question', id, kind: 'info', title, text } });
const choiceAsk = (id, title, options) => ({ ask: { type: 'question', id, kind: 'choice', title, options } });
const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'en', { numeric: true });
const unitOpts = (units) => units.map((u) => ({ value: u.id, label: u.name, sub: u.type || '' }));
const fabricTo = (f) => `/fabric/${f.id}`;

// L2-style filters → computeRows filters (the Fabrics list's own).
export function listFilters(s, mi) {
  const fl = s.filters || {};
  const out = { ...defaultFilters() };
  if (fl.weave) out.weaves = [fl.weave.charAt(0).toUpperCase() + fl.weave.slice(1)];
  if (fl.tfo_class) out.classes = [{ non_tpm: TFO_CLASSES[0], warp_tpm: TFO_CLASSES[1], weft_tpm: TFO_CLASSES[2], tpm_x_tpm: TFO_CLASSES[3] }[fl.tfo_class]].filter(Boolean);
  if (fl.finish) out.finish = fl.finish === 'rfd' ? 'RFD' : 'Greige';
  if (fl.loom_type) {
    const types = [...new Set(Object.values(mi.unitsById).map((u) => String(u.type || '')).filter(Boolean))];
    out.loomType = types.find((t) => t.toLowerCase().replace(/[^a-z]/g, '') === fl.loom_type.toLowerCase().replace(/[^a-z]/g, '')) || fl.loom_type;
  }
  if (fl.end_use) out.endUse = fl.end_use;
  if (s.yarn) out.yarnId = s.yarn.id;
  for (const r of s.ranges || []) {
    const lo = r.min === null || r.min === undefined ? '' : String(r.min);
    const hi = r.max === null || r.max === undefined ? '' : String(r.max);
    if (r.field === 'tpm') { out.tpmMin = lo; out.tpmMax = hi; }
    if (r.field === 'gsm') { out.gsmMin = lo; out.gsmMax = hi; }
    if (r.field === 'realisation') { out.rMin = lo; out.rMax = hi; }
  }
  return out;
}

const FIG = {
  realisation: { label: () => 'Realisation with VATAV / pick', f: T.pick },
  realisation_no_vatav: { label: () => 'Without VATAV / pick', f: T.pick },
  rm_cost: { label: () => 'RM cost / greige m', f: T.rs },
  gsm: { label: () => 'GSM', f: T.n1 },
  profit: { label: (u) => `Profit / pick at ${u.name}`, f: T.sPick, unit: true },
  metres_per_day: { label: (u, w) => `m / loom / day · ${fmt.int(w)} cm`, f: T.int, unit: true, loom: true },
  loom_realisation: { label: (u, w) => `₹ / loom / day · ${fmt.int(w)} cm`, f: T.rs0, unit: true, loom: true },
  sale_rate: { label: () => 'Sale rate', f: T.rs },
  spindle_profit: { label: (u) => `Spindle profit at ${u.name}`, f: T.spin, unit: true },
};

function C1(s, mi, x) {
  if (s.fabrics.length < 2) return ask('q:fabric:1', 'Name 2 to 5 fabrics.', 'Ask again with the fabrics to put side by side.');
  const fabrics = s.fabrics.slice(0, 5);
  const unit = s.unit;
  const unitGroups = unit ? mi.loomGroupsByUnit[unit.id] || [] : [];
  let figs = s.figures && s.figures.length ? s.figures.slice() : ['realisation', 'realisation_no_vatav', 'rm_cost', 'gsm', ...(unit ? ['profit'] : []), ...(unit && unitGroups.length ? ['metres_per_day', 'loom_realisation'] : [])];
  const notes = [];
  if (!unit && figs.some((k) => FIG[k] && FIG[k].unit)) { notes.push('Name a unit to see profit, spindle and loom figures.'); figs = figs.filter((k) => FIG[k] && !FIG[k].unit); }
  const calcs = fabrics.map((f) => fabricCalc(f, mi));
  const review = fabricsToReview(mi, x.now, x.reviewDays);
  const old = fabrics.map((f) => review.has(f.id));
  const widths = unit ? [...new Set(unitGroups.map((g) => num(g.reed_width_cm)).filter((v) => v !== null))].sort((a, b) => a - b).filter((w) => s.width === null || w === s.width) : [];
  const rows = [];
  for (const k of figs) {
    const F = FIG[k];
    if (!F) continue;
    if (F.loom) {
      for (const w of widths) {
        rows.push({
          label: F.label(unit, w),
          values: fabrics.map((f, i) => {
            const e = loomRealisationForUnit(calcs[i], f, unit, mi).find((o) => o.width === w);
            if (!e) return 'does not fit';
            const v = k === 'metres_per_day' ? (e.loom ? e.loom.mPerDay : null) : e.value;
            return v === null ? '—' : F.f(v);
          }),
        });
      }
      continue;
    }
    const vals = fabrics.map((f, i) => {
      const c = calcs[i];
      if (k === 'realisation') return c.realisationNetPerPick;
      if (k === 'realisation_no_vatav') return c.realisationPerPick;
      if (k === 'rm_cost') return c.rmCost;
      if (k === 'gsm') return c.gsm;
      if (k === 'sale_rate') return c.price;
      if (k === 'profit') return unitProfit(c, unit).profitPerPick;
      if (k === 'spindle_profit') { const sp = spindleProfit(c, f, unit, mi); return sp ? sp.value : null; }
      return null;
    });
    const shown = vals.map((v, i) => {
      if (k === 'gsm' && v === null && calcs[i].gsmReed !== null) return `${T.n1(calcs[i].gsmReed)} (on RS)`;
      return v === null ? '—' : F.f(v);
    });
    const tone = k === 'realisation' ? old.map((o) => (o ? 'amber' : '')) : k === 'profit' || k === 'spindle_profit' ? vals.map(toneOf) : undefined;
    rows.push({ label: F.label(unit), values: shown, tone });
  }
  const nOld = old.filter(Boolean).length;
  const tfoUnit = unit && tfoUnits(mi).some((u) => u.id === unit.id) ? unit : tfoUnits(mi).length === 1 ? tfoUnits(mi)[0] : null;
  const allTpm = calcs.every((c) => c.tpmLines.length);
  return card('C1', {
    title: 'Fabrics side by side',
    blocks: [side(['', ...fabrics.map(labelOf)], rows)],
    notes: [...notes, unit ? `At ${unit.name}.` : '', manyOldNote(nOld)],
    links: [
      ...fabrics.map((f) => ({ label: `Open ${labelOf(f)}`, to: fabricTo(f) })),
      allTpm && tfoUnit ? { label: 'Compare spindles', to: `/fabrics/compare?unit=${encodeURIComponent(tfoUnit.id)}&f=${encodeURIComponent(fabrics.map((f) => f.id).join(','))}` } : null,
    ],
  });
}

function C2(s, mi, x) {
  if (s.fabrics.length < 2) return ask('q:fabric:1', 'Name 2 to 5 fabrics.', 'Ask again with the TPM fabrics to compare.');
  const fabrics = s.fabrics.slice(0, 5);
  let unit = s.unit;
  if (!unit) {
    const tu = tfoUnits(mi).filter((u) => (mi.tfoTypesByUnit[u.id] || []).length);
    if (tu.length === 1) unit = tu[0];
    else if (!tu.length) return card('C2', { blocks: [message('No unit has a TFO division with TFO types yet.')] });
    else return choiceAsk('q:unit', 'At which unit?', unitOpts(tu));
  }
  if (s.num.looms !== null && !(s.num.looms > 0)) return ask('q:num:looms', 'The looms must be above zero.', 'Ask again with the number of looms.');
  const looms = s.num.looms !== null ? Math.round(s.num.looms) || 1 : 1;
  const widths = compareWidths(unit, mi);
  const wk = s.width !== null ? (widths.find((w) => w.width === s.width) || {}).key || '' : '';
  const st = compareState({ unit: unit.id, width: wk, type: s.tfoType ? s.tfoType.id : '', f: fabrics.map((f) => f.id).join(','), looms }, mi);
  if (!st.unit || st.unit.id !== unit.id) return card('C2', { blocks: [message(`${unit.name} has no TFO division.`)] });
  if (!st.width || !st.type) return card('C2', { blocks: [message(!st.width ? `No loom groups entered for ${unit.name} yet.` : `No TFO types entered for ${unit.name} yet.`)] });
  // 1.44.0: the Compare screen's own function, with the one type for warp and weft (the screen's default)
  const cols = fabrics.map((f) => spindleCompareSides(fabricCalc(f, mi), f, st.unit, mi, { width: st.width.width, make: st.width.make, warpTypeId: st.type.id, weftTypeId: st.type.id }));
  const spin = (r, sideName) => {
    if (r.state !== 'ok') return r.reason || '—';
    const cl = r.spindles[sideName];
    if (cl.state === 'value') return T.int(Math.round(cl.value * looms));
    if (cl.state === 'speed') return 'No speed';
    return '—';
  };
  const totalSpin = (r) => {
    if (r.state !== 'ok') return r.reason || '—';
    const cl = r.total.spindles;
    if (cl.state === 'value') return T.int(totalSpindlesShown(cl, looms));
    if (cl.state === 'speed') return 'No speed';
    return '—';
  };
  const totalPer = (r) => {
    if (!r.total) return r.reason || '—';
    const v = r.total.perSide;
    if (v.state === 'value') return `${T.rs0(v.value)} / side / day`;
    if (v.state === 'speed') return 'No speed';
    return '—';
  };
  const per = (r, sideName) => {
    if (r.state === 'notpm' || r.state === 'notfo' || r.state === 'notype') return r.reason || '—';
    const v = r.sideReal ? r.sideReal[sideName] : null;
    if (!v) return '—';
    if (v.state === 'value') return `${T.rs0(v.value)} / day`;
    if (v.state === 'speed') return 'No speed';
    return '—';
  };
  const review = fabricsToReview(mi, x.now, x.reviewDays);
  const old = fabrics.map((f) => review.has(f.id));
  const rows = [
    { label: 'Warp spindles', values: cols.map((r) => (r.state === 'notpm' ? 'No TPM yarn' : spin(r, 'warp'))) },
    { label: 'Weft spindles', values: cols.map((r) => (r.state === 'notpm' ? 'No TPM yarn' : spin(r, 'weft'))) },
    { label: 'Total spindles', values: cols.map((r) => (r.state === 'notpm' ? 'No TPM yarn' : totalSpin(r))) },
    { label: 'Realisation with VATAV / pick', values: cols.map((r) => T.pick(r.realisationPerPick)), tone: old.map((o) => (o ? 'amber' : '')) },
    { label: 'Per side realisation · warp', values: cols.map((r) => per(r, 'warp')) },
    { label: 'Per side realisation · weft', values: cols.map((r) => per(r, 'weft')) },
    { label: 'Total per side realisation', values: cols.map((r) => totalPer(r)) },
  ];
  const to = `/fabrics/compare?unit=${encodeURIComponent(st.unit.id)}&width=${encodeURIComponent(st.width.key)}&type=${encodeURIComponent(st.type.id)}&f=${encodeURIComponent(fabrics.map((f) => f.id).join(','))}&looms=${looms}`;
  return card('C2', {
    title: 'Spindles side by side',
    blocks: [side(['', ...fabrics.map(labelOf)], rows)],
    notes: [`${st.unit.name} · ${fmt.int(st.width.width)} cm ${st.width.make} · ${st.type.name} · ${looms} ${looms === 1 ? 'loom' : 'looms'}`, manyOldNote(old.filter(Boolean).length)],
    links: [{ label: 'Open Compare', to }],
  });
}

const RANK_LABEL = { realisation: 'realisation with VATAV per pick', realisation_no_vatav: 'realisation without VATAV per pick', profit: 'profit per pick', rm_cost: 'RM cost per greige metre', gsm: 'GSM', metres_per_day: 'metres per loom per day', loom_realisation: '₹ per loom per day', spindle_profit: 'spindle profit', sale_rate: 'sale rate' };
const RANK_FMT = { realisation: T.pick, realisation_no_vatav: T.pick, profit: T.sPick, rm_cost: T.rs, gsm: T.n1, metres_per_day: T.int, loom_realisation: T.rs0, spindle_profit: T.spin, sale_rate: T.rs };

function C3(s, mi, x) {
  const n = s.num.n && s.num.n > 0 ? Math.min(50, Math.round(s.num.n)) : 10;
  const order = s.order || 'top';
  const fig = (s.figures && s.figures[0]) || 'realisation';
  const needsUnit = ['profit', 'spindle_profit', 'loom_realisation', 'metres_per_day'].includes(fig);
  const unit = s.unit;
  if (needsUnit && !unit) {
    const units = Object.values(mi.unitsById).filter((u) => (fig === 'profit' ? num(u.cost_per_pick) !== null : fig === 'spindle_profit' ? (mi.tfoTypesByUnit[u.id] || []).length : (mi.loomGroupsByUnit[u.id] || []).length)).sort(byName);
    if (units.length === 1) return C3({ ...s, unit: units[0] }, mi, x);
    return choiceAsk('q:unit', 'At which unit?', unitOpts(units.length ? units : Object.values(mi.unitsById).sort(byName)));
  }
  let width = s.width;
  if ((fig === 'loom_realisation' || fig === 'metres_per_day') && width === null) {
    const ws = (mi.loomGroupsByUnit[unit.id] || []).map((g) => num(g.reed_width_cm)).filter((v) => v !== null);
    if (!ws.length) return card('C3', { blocks: [message(`No loom groups entered for ${unit.name} yet.`)] });
    width = Math.max(...ws);
  }
  const review = fabricsToReview(mi, x.now, x.reviewDays);
  const rows = computeRows(mi, { unitId: unit ? unit.id : 'all', filters: listFilters(s, mi), review });
  const valueOf = (r) => {
    if (fig === 'realisation') return r.calc.realisationNetPerPick;
    if (fig === 'realisation_no_vatav') return r.calc.realisationPerPick;
    if (fig === 'profit') return r.profit ? r.profit.profitPerPick : null;
    if (fig === 'spindle_profit') return r.spin ? r.spin.value : null;
    if (fig === 'gsm') return r.calc.gsm;
    if (fig === 'rm_cost') return r.calc.rmCost;
    if (fig === 'sale_rate') return r.calc.price;
    const e = (r.loomReal || []).find((o) => o.width === width);
    if (!e) return null;
    return fig === 'loom_realisation' ? e.value : e.loom ? e.loom.mPerDay : null;
  };
  const withV = rows.map((r) => ({ r, v: valueOf(r) })).filter((o) => o.v !== null && o.v !== undefined);
  const left = rows.length - withV.length;
  withV.sort((a, b) => (order === 'bottom' ? a.v - b.v : b.v - a.v) || String(a.r.fabric.name).localeCompare(String(b.r.fabric.name)));
  const shown = withV.slice(0, n);
  const f = RANK_FMT[fig] || T.pick;
  const nOld = shown.filter((o) => o.r.oldRates).length;
  const at = unit ? ` at ${unit.name}` : '';
  const wtxt = fig === 'loom_realisation' || fig === 'metres_per_day' ? ` on ${fmt.int(width)} cm looms` : '';
  return card('C3', {
    title: `${order === 'bottom' ? 'Bottom' : 'Top'} ${n} fabrics`,
    blocks: [shown.length ? list(shown.map((o, i) => ({ label: `${i + 1}. ${labelOf(o.r.fabric)}`, value: f(o.v), tone: o.r.oldRates ? 'amber' : fig === 'profit' || fig === 'spindle_profit' ? toneOf(o.v) : '', to: fabricTo(o.r.fabric) }))) : message('No fabric matches.')],
    notes: [`By ${RANK_LABEL[fig] || fig}${at}${wtxt}, ${order === 'bottom' ? 'lowest' : 'highest'} first.`, left ? `${left} ${left === 1 ? 'fabric has' : 'fabrics have'} no figure and ${left === 1 ? 'is' : 'are'} left out.` : '', manyOldNote(nOld)],
    links: [fig === 'realisation' || fig === 'profit' ? { label: 'Open Ranking', to: '/ranking' } : { label: 'Open Fabrics', to: unit ? `/fabrics?unit=${unit.id}` : '/fabrics' }],
  });
}

function C4(s, mi, x) {
  const units = s.unit ? [s.unit] : Object.values(mi.unitsById).filter((u) => num(u.cost_per_pick) !== null).sort(byName);
  const review = fabricsToReview(mi, x.now, x.reviewDays);
  const blocks = [];
  const seen = new Map();
  let nOld = 0;
  for (const u of units) {
    const rows = computeRows(mi, { unitId: u.id, review });
    for (const r of rows) seen.set(r.fabric.id, r);
    const losing = rows.filter((r) => r.profit && r.profit.profitPerPick !== null && r.profit.profitPerPick < 0).sort((a, b) => a.profit.profitPerPick - b.profit.profitPerPick);
    nOld += losing.filter((r) => r.oldRates).length;
    if (num(u.cost_per_pick) === null) { blocks.push(message(`${u.name} has no cost per pick set.`)); continue; }
    blocks.push(losing.length
      ? list(losing.map((r) => ({ label: labelOf(r.fabric), value: T.sPick(r.profit.profitPerPick), sub: `${T.rs(r.profit.profitPerM)} / ${r.calc.finish === 'RFD' ? 'RFD m' : 'm'}`, tone: r.oldRates ? 'amber' : 'bad', to: fabricTo(r.fabric) })), { title: `Loses money at ${u.name}` })
      : message(`No fabric at ${u.name} has profit per pick below zero.`));
  }
  const below = [...seen.values()].filter((r) => r.calc.realisationNetPerPick !== null && r.calc.realisationNetPerPick < 0).sort((a, b) => a.calc.realisationNetPerPick - b.calc.realisationNetPerPick);
  if (below.length) blocks.push(list(below.map((r) => ({ label: labelOf(r.fabric), value: T.pick(r.calc.realisationNetPerPick), tone: 'bad', to: fabricTo(r.fabric) })), { title: 'Below zero realisation (any unit)' }));
  return card('C4', {
    title: 'Fabrics losing money',
    blocks: blocks.length ? blocks : [message('No unit has a cost per pick set.')],
    notes: ['Profit per pick after VATAV, on each unit\'s cost per pick.', manyOldNote(nOld)],
    links: [{ label: 'Open Ranking', to: '/ranking' }],
  });
}

function C5(s, mi, x) {
  const n = s.num.n && s.num.n > 0 ? Math.min(50, Math.round(s.num.n)) : 10;
  const date = s.date;
  const review = fabricsToReview(mi, x.now, x.reviewDays);
  let fabrics = Object.values(mi.fabricsById).filter((f) => num(f.price) !== null);
  if (s.unit) fabrics = fabrics.filter((f) => unitsOf(f.id, mi).some((u) => u.id === s.unit.id));
  const one = [];
  const two = [];
  let noThen = 0;
  for (const f of fabrics) {
    const row = rowOf(f, mi);
    const a = pastRateView(row, { rate: num(f.price), date }, mi);
    const t1 = a.then.realisationNetPerPick, n1 = a.now.realisationNetPerPick;
    if (t1 !== null && n1 !== null) one.push({ f, d: n1 - t1, then: t1, now: n1 });
    const hist = saleHistory(row, mi.saleRatesByFabric[f.id] || []);
    const h = hist.find((e) => e.date && e.date <= date);
    if (!h) { noThen += 1; continue; }
    const b = pastRateView(row, h, mi);
    const t2 = b.then.realisationNetPerPick, n2 = b.now.realisationNetPerPick;
    if (t2 !== null && n2 !== null) two.push({ f, d: n2 - t2, then: t2, now: n2 });
  }
  const order = (arr) => arr.sort((a, b) => Math.abs(b.d) - Math.abs(a.d) || String(a.f.name).localeCompare(String(b.f.name))).slice(0, n);
  const item = (o) => ({ label: labelOf(o.f), value: T.sPick(o.d), sub: `${T.pick(o.then)} → ${T.pick(o.now)} / pick`, tone: review.has(o.f.id) ? 'amber' : toneOf(o.d), to: fabricTo(o.f) });
  const a1 = order(one), a2 = order(two);
  const nOld = new Set([...a1, ...a2].filter((o) => review.has(o.f.id)).map((o) => o.f.id)).size;
  return card('C5', {
    title: `Moved most since ${T.date(date)}`,
    blocks: [
      a1.length ? list(a1.map(item), { title: "On today's sale rate" }) : message('No fabric has a realisation on both dates.'),
      a2.length ? list(a2.map(item), { title: "On that date's sale rate as well" }) : null,
    ],
    notes: [`Today's sale rate on the yarn rates of ${T.date(date)}, against today.`, noThen ? `${noThen} ${noThen === 1 ? 'fabric had' : 'fabrics had'} no sale rate on ${T.date(date)} and ${noThen === 1 ? 'is' : 'are'} left out of the second list.` : '', s.unit ? `Fabrics at ${s.unit.name}.` : '', manyOldNote(nOld)],
    links: [],
  });
}

function C6(s, mi, x) {
  const y = s.yarn;
  const rate = s.num.rate;
  const change = s.num.change;
  if (rate === null && change === null) return ask('q:num:change', 'Give the change or the new rate, like "+10" or "at ₹240".');
  const base = isTpm(y) ? baseOf(y, mi) : y;
  if (!base) return card('C6', { blocks: [message(`${y.name} has no base yarn.`)] });
  const mr = yarnRate(base, mi);
  const master = mr ? mr.rate : null;
  let newRate;
  if (rate !== null) newRate = isTpm(y) ? rate - tpmDelta(y) : rate;
  else {
    if (master === null) return card('C6', { blocks: [message(`${base.name} has no rate yet, so "${s.text.change || change}" can't be worked out. Give the rate itself.`)] });
    newRate = master + change;
  }
  newRate = Math.round(newRate * 100) / 100;
  if (!(newRate > 0)) return card('C6', { blocks: [message(`That makes ${base.name} ₹0 or less.`)] });
  const reach = rateReach(base.id, mi);
  const trial = { ...mi, tempRates: { [base.id]: newRate } };
  const review = fabricsToReview(mi, x.now, x.reviewDays);
  const rows = [];
  for (const id of reach.fabricIds) {
    const f = mi.fabricsById[id];
    if (!f) continue;
    const b = fabricCalc(f, mi);
    const a = fabricCalc(f, trial);
    const direct = [...b.warp, ...b.weft].some((l) => l.yarn && l.yarn.id === base.id);
    const via = direct ? null : [...b.warp, ...b.weft].find((l) => l.yarn && isTpm(l.yarn) && l.yarn.base_yarn_id === base.id);
    const d = a.realisationNetPerPick !== null && b.realisationNetPerPick !== null ? a.realisationNetPerPick - b.realisationNetPerPick : null;
    rows.push({ f, d, b: b.realisationNetPerPick, a: a.realisationNetPerPick, via });
  }
  rows.sort((p, q) => (p.d === null ? 1 : q.d === null ? -1 : p.d - q.d) || String(p.f.name).localeCompare(String(q.f.name)));
  const nOld = rows.filter((r) => review.has(r.f.id)).length;
  return card('C6', {
    title: `Effect of a yarn rate on all fabrics · ${base.name}`,
    blocks: [
      kv([{ label: 'Yarn', value: `${base.name} ${master === null ? 'no rate' : T.rate(master)} → ${T.rate(newRate)}` }, { label: 'Fabrics', value: reachText(reach) }]),
      rows.length ? list(rows.map((r) => ({ label: labelOf(r.f), value: T.sPick(r.d), sub: `${T.pick(r.b)} → ${T.pick(r.a)}${r.via ? ` · through ${r.via.yarn.name}` : ''}`, tone: review.has(r.f.id) ? 'amber' : toneOf(r.d), to: fabricTo(r.f) })), { title: 'Realisation with VATAV per pick, biggest fall first' }) : message(`No fabric uses ${base.name}.`),
    ],
    notes: [isTpm(y) ? `${y.name} follows ${base.name}'s rate: worked out as ${base.name} at ${T.rate(newRate)}.` : '', manyOldNote(nOld)],
    links: [{ label: `Open ${base.name}`, to: `/yarn/${base.id}` }],
  });
}

function C7(s, mi, x) {
  let ref = s.plan;
  let unit = s.unit;
  if (!ref) {
    const pu = planUnit(s, mi);
    if (pu.ask) return pu;
    unit = pu;
    ref = latestPlan(unit.id, mi);
    if (!ref) return card('C7', { blocks: [message((mi.tables.TfoBalancePlans || []).length ? `No saved plan for ${unit.name}.` : 'No plans are saved yet.')], links: [{ label: 'Open the Planner', to: '/planner' }] });
  }
  const model = computePlan(ref.plan, mi);
  const byBase = new Map();
  for (const c of model.consumption) {
    const b = isTpm(c.yarn) ? baseOf(c.yarn, mi) || c.yarn : c.yarn;
    const e = byBase.get(b.id) || { yarn: b, kg: 0 };
    e.kg += c.total;
    byBase.set(b.id, e);
  }
  const rows = [...byBase.values()].filter((e) => e.kg > 0).sort((a, b) => b.kg - a.kg || String(a.yarn.name).localeCompare(String(b.yarn.name)));
  return card('C7', {
    title: 'Yarns that matter most in a plan',
    blocks: [rows.length ? list(rows.map((e) => ({ label: e.yarn.name, value: `${T.rs0(e.kg)} a day per ₹1/kg`, sub: `${T.kg(e.kg)} a day`, to: `/yarn/${e.yarn.id}` }))) : message('This plan uses no yarn yet.')],
    notes: [`${ref.label}: ₹ a day the plan's realisation moves for each ₹1 per kg.`, 'A TPM yarn counts toward its base yarn.', oldRateNote(planReview(model, mi, x.now, x.reviewDays)), 'Open it from Saved plans in the Planner.'],
    links: [{ label: 'Open the Planner', to: '/planner' }],
  });
}

export const BUILDERS = { C1, C2, C3, C4, C5, C6, C7 };
