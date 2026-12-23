// Question cards F1–F27: one fabric's figures (build spec 5.4). Every figure comes from the fabric page's own
// functions on the master-only index; what-ifs build a trial index inside the builder and throw it away.
import {
  fabricCalc, fabricReview, fmt, isTpm, loomPerDay, loomRealisation, loomRealisationForUnit, num, priceForPick, productionForUnit,
  rateReview, rateSources, reviewText, spindleProfit, spindleRequirement, compareStart, compareWidths, tfoPerSide, tpmDelta, unitProfit,
  yarnConsumption, yarnRate, daysBetween, WIDE_LOOM_CM, unitHasTfo, warpJobText,
} from '../../../calc.js';
import { saleHistory, pastRateView } from '../../../saleRates.js';
import { WARP_JOB_CHAT } from '../../keys.js';
import { warpJobHistory } from '../../../warpJobs.js';
import { unitsOf } from '../../../describe.js';
import { beamRowsOf, groupLabel, slotLabelIn } from '../../../machines.js';
import { reedsOf, reedText, reedMismatch, unitWidths } from '../../../reeds.js';
import { qualityIndex, tfoUnits } from '../../../planner.js';
import { labelOf } from '../../resolver.js';
import { card, kv, table, list, side, message, oldRateNote, T, toneOf } from '../model.js';
import { costUnits, loomUnits, tfoUnitsFor, rowOf } from '../slots.js';
import { rpmPath, speedPath } from '../../../screens/fabrics.jsx';

export { rpmPath, speedPath };

// ---------- shared ----------
export const fabricLink = (f) => ({ label: 'Open the fabric', to: `/fabric/${f.id}` });
export const plainNum = (v) => String(Math.round(Number(v) * 100) / 100);
const ask = (id, title, text, extra = {}) => ({ ask: { type: 'question', id, kind: 'info', title, text, ...extra } });
const choiceAsk = (id, title, options) => ({ ask: { type: 'question', id, kind: 'choice', title, options } });
const per = (c) => (c.finish === 'RFD' ? 'RFD m' : 'm');
const w = (v, f, suffix) => (v === null || v === undefined ? '—' : `${f(v)}${suffix || ''}`);
export const reviewNote = (c, mi, x) => oldRateNote(fabricReview(c, mi, x.now, x.reviewDays));
const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'en', { numeric: true });
const unitName = (u) => `${u.name}${u.assumed ? ' (fabric not assigned to it)' : ''}`;
const pannaText = (p) => (p === 2 ? 'double' : p === 1 ? 'single' : '—');
const notAssigned = (f, unit, mi) => (unit && !unitsOf(f.id, mi).some((u) => u.id === unit.id) ? `${labelOf(f)} is not assigned to ${unit.name}.` : '');
const withLooms = (mi) => Object.values(mi.unitsById).filter((u) => (mi.loomGroupsByUnit[u.id] || []).length).sort(byName);
const loomUnitsFor = (s, f, mi) => (s.unit ? [s.unit] : s.allUnits ? withLooms(mi) : loomUnits(f, mi));
const tpmYarnsOf = (c) => {
  const out = [];
  for (const x of c.tpmLines) if (!out.some((y) => y.id === x.yarn.id)) out.push(x.yarn);
  return out;
};

// One tile per loom width of a unit (the page's dayTiles): first group of each width; a unit with no groups gets one
// single panna tile with no width.
function dayTiles(c, f, unit, mi) {
  const tiles = [];
  for (const g of productionForUnit(c, f, unit, mi)) {
    const wd = num(g.group.reed_width_cm);
    if (!tiles.some((d) => d.width === wd)) tiles.push({ width: wd, panna: g.panna, loom: g.loom, reason: g.reason, group: g.group });
  }
  return tiles;
}

// ---------- F1–F4 ----------
function F1(s, mi, x) {
  const f = s.fabric;
  const c = fabricCalc(f, mi);
  const rows = [
    { label: 'With VATAV', value: w(c.realisationNetPerPick, T.pick, ' / pick'), sub: w(c.realisationNetPerM, T.rs, ` / ${per(c)}`), tone: toneOf(c.realisationNetPerPick) === 'bad' ? 'bad' : '' },
    { label: 'Without VATAV', value: w(c.realisationPerPick, T.pick, ' / pick'), sub: w(c.realisationPerM, T.rs, ` / ${per(c)}`) },
    { label: 'Sale rate', value: w(c.price, T.rs, ` / ${per(c)}`), sub: T.date(f.sale_date) || 'no sale date' },
    { label: 'VATAV', value: c.vatavPct ? T.pct(c.vatavPct) : 'None', sub: c.vatavPct && c.vatavAmount !== null ? `${T.rs(c.vatavAmount)} off per m` : undefined },
  ];
  return card('F1', {
    title: `Realisation · ${labelOf(f)}`,
    blocks: [kv(rows), c.missing.length ? message(`To see every figure, add: ${c.missing.join(', ')}.`, 'amber') : null],
    notes: [reviewNote(c, mi, x)],
    links: [fabricLink(f)],
  });
}

function F2(s, mi, x) {
  const f = s.fabric;
  const c = fabricCalc(f, mi);
  const units = s.unit ? [s.unit] : s.allUnits ? Object.values(mi.unitsById).filter((u) => num(u.cost_per_pick) !== null).sort(byName) : costUnits(f, mi);
  if (!units.length) return card('F2', { title: `Profit at a unit · ${labelOf(f)}`, blocks: [message(`${labelOf(f)} is not in any unit with a cost per pick. Name a unit to see its profit.`)], links: [fabricLink(f)] });
  const rows = [];
  const tones = [];
  for (const u of units) {
    const p = unitProfit(c, u);
    rows.push([u.name, T.pick(p.costPerPick), T.sPick(p.profitPerPick), T.rs(p.profitPerM)]);
    tones.push(['', '', toneOf(p.profitPerPick), toneOf(p.profitPerM)]);
  }
  return card('F2', {
    title: `Profit at a unit · ${labelOf(f)}`,
    blocks: [{ ...table(['Unit', 'Cost / pick', 'Profit / pick', `Profit / ${per(c)}`], rows, { align: ['l', 'r', 'r', 'r'] }), tones }],
    notes: [s.unit ? notAssigned(f, s.unit, mi) : '', 'Profit per pick uses realisation with VATAV.', reviewNote(c, mi, x)],
    links: [fabricLink(f)],
  });
}

function F3(s, mi, x) {
  const f = s.fabric;
  const c = fabricCalc(f, mi);
  const d = f.sale_date ? daysBetween(String(f.sale_date).slice(0, 10), x.now) : null;
  return card('F3', {
    title: `Sale rate now · ${labelOf(f)}`,
    blocks: [kv([
      { label: 'Sale rate', value: w(c.price, T.rs, ` / ${per(c)}`) },
      { label: 'Sale date', value: T.date(f.sale_date) || 'Not set' },
      { label: 'VATAV', value: c.vatavPct ? T.pct(c.vatavPct) : 'None', sub: c.vatavPct && c.vatavAmount !== null ? `${T.rs(c.vatavAmount)} off per m` : undefined },
      { label: 'Days since the sale date', value: d === null || isNaN(d) ? '—' : T.days(Math.max(0, d)) },
    ])],
    links: [fabricLink(f)],
  });
}

function F4(s, mi) {
  const f = s.fabric;
  const hist = saleHistory(rowOf(f, mi), mi.saleRatesByFabric[f.id] || []);
  const link = { label: 'Open the fabric', to: `/fabric/${f.id}` };
  if (!hist.length) return card('F4', { title: `Sale rate history · ${labelOf(f)}`, blocks: [message(`No sale rate saved for ${labelOf(f)}.`)], links: [link] });
  return card('F4', {
    title: `Sale rate history · ${labelOf(f)}`,
    blocks: [list(hist.map((h) => ({ label: T.rs(h.rate), sub: h.date ? `${T.date(h.date)}${h.saved ? ` · ${h.saved}` : ''}` : 'no date', value: h.inUse ? 'In use' : undefined })))],
    links: [link],
  });
}

// ---------- F5, F6: past rates ----------
function yarnThenNow(v) {
  const rows = [];
  const tones = [];
  for (const y of v.yarns) {
    const then = y.none ? 'no rate' : `${T.rate(y.thenRate)} · ${T.date(y.thenDate)}${y.early ? ' (earliest rate)' : ''}`;
    rows.push([y.yarn.name, then, y.none ? 'no rate' : T.rate(y.nowRate)]);
    tones.push(y.changed ? ['amber', 'amber', 'amber'] : ['', '', '']);
  }
  return { ...table(['Yarn', 'Then', 'Now'], rows, { align: ['l', 'r', 'r'] }), tones };
}

// outside warping then and now, only when the fabric has or had a charge (1.48.0)
const warpRow = (v) => (v.then.warpJob || v.now.warpJob ? [{ label: 'Outside warping / greige m', values: [T.rs(v.then.warpJobPerM), T.rs(v.now.warpJobPerM)] }] : []);
const warpMoved = (v) => {
  const a = warpJobText(v.then.warpJob), b = warpJobText(v.now.warpJob);
  return a === b ? '' : `Outside warping then: ${a}. Now: ${b}.`;
};

function F5(s, mi, x) {
  const f = s.fabric;
  const rate = s.num.rate;
  if (!s.date && rate === null) return ask('q:date', 'Give the date or the rate, like "at the 1 Oct rate".');
  const hist = saleHistory(rowOf(f, mi), mi.saleRatesByFabric[f.id] || []);
  const notes = [];
  let h = null;
  if (s.date) {
    const on = hist.filter((e) => e.date === s.date);
    if (on.length) {
      h = on[0];
      if (on.length > 1) notes.push(`${on.length} rates on that date; the last saved is shown.`);
    } else {
      h = hist.find((e) => e.date && e.date <= s.date) || null;
      if (!h) return card('F5', { title: `Realisation at a past sale rate · ${labelOf(f)}`, blocks: [message(`${labelOf(f)} had no sale rate on or before ${T.date(s.date)}.`)], links: [fabricLink(f)] });
      notes.push(`No sale rate on ${T.date(s.date)}; the rate from ${T.date(h.date) || 'no date'} was in use.`);
    }
  } else {
    h = hist.find((e) => Math.abs(e.rate - rate) < 1e-9) || null;
    if (!h) return card('F5', { title: `Realisation at a past sale rate · ${labelOf(f)}`, blocks: [message(`No sale rate of ${T.rate(rate)} in the history of ${labelOf(f)}.`)], links: [fabricLink(f)] });
  }
  const v = pastRateView(rowOf(f, mi), h, mi);
  const r = (label, k, fm, suffix) => ({ label, values: [w(v.then[k], fm, suffix), w(v.now[k], fm, suffix)] });
  const c = fabricCalc(f, mi);
  return card('F5', {
    title: `Realisation at a past sale rate · ${labelOf(f)}`,
    blocks: [
      side(['', `At ${T.rs(h.rate)} · ${T.date(h.date) || 'no date'}`, 'In use today'], [
        r('Sale rate', 'price', T.rs), r('RM cost / greige m', 'rmCost', T.rs), ...warpRow(v), r('Realisation with VATAV / pick', 'realisationNetPerPick', T.pick),
        r('Without VATAV / pick', 'realisationPerPick', T.pick), r(`Realisation with VATAV / ${per(c)}`, 'realisationNetPerM', T.rs),
      ]),
      v.yarns.length ? yarnThenNow(v) : null,
    ],
    notes: [...notes, v.changed ? `${v.changed} yarn ${v.changed === 1 ? 'rate has' : 'rates have'} changed since.` : 'Yarn rates are the same as then.', warpMoved(v), reviewNote(c, mi, x)],
    links: [fabricLink(f)],
  });
}

function F6(s, mi, x) {
  const f = s.fabric;
  const v = pastRateView(rowOf(f, mi), { rate: num(f.price), date: s.date }, mi);
  const r = (label, k, fm) => ({ label, values: [w(v.then[k], fm), w(v.now[k], fm)] });
  const c = fabricCalc(f, mi);
  const noPrice = num(f.price) === null;
  return card('F6', {
    title: `Realisation on past yarn rates · ${labelOf(f)}`,
    blocks: [
      noPrice ? message('No sale rate, so no realisation; RM cost is shown.') : null,
      side(['', `Yarn rates of ${T.date(s.date)}`, "Today's yarn rates"], [
        ...(noPrice ? [] : [r('Realisation with VATAV / pick', 'realisationNetPerPick', T.pick), r('Without VATAV / pick', 'realisationPerPick', T.pick)]),
        r('RM cost / greige m', 'rmCost', T.rs), ...warpRow(v),
      ]),
      v.yarns.length ? yarnThenNow(v) : null,
    ],
    notes: ["Today's sale rate in both columns.", warpMoved(v), reviewNote(c, mi, x)],
    links: [fabricLink(f)],
  });
}

// ---------- F7–F11: what-ifs ----------
function F7(s, mi, x) {
  const f = s.fabric;
  // the value as the Try box will hold it (setTempPrice keeps 2 decimals), so the card equals what the Try link applies
  const rate = s.num.rate === null ? null : Math.round(s.num.rate * 100) / 100;
  if (!(rate > 0)) return ask('q:num:rate', 'The sale rate must be above zero.', 'Ask again with the rate.');
  const m = fabricCalc(f, mi);
  const t = fabricCalc(f, { ...mi, tempPrices: { [f.id]: rate } });
  const units = s.unit ? [s.unit] : costUnits(f, mi);
  const rows = [
    { label: 'Realisation with VATAV / pick', values: [T.pick(m.realisationNetPerPick), T.pick(t.realisationNetPerPick)], tone: ['', toneOf(t.realisationNetPerPick) === 'bad' ? 'bad' : ''] },
    { label: 'Without VATAV / pick', values: [T.pick(m.realisationPerPick), T.pick(t.realisationPerPick)] },
    { label: `Realisation with VATAV / ${per(m)}`, values: [T.rs(m.realisationNetPerM), T.rs(t.realisationNetPerM)] },
    ...units.map((u) => {
      const a = unitProfit(m, u).profitPerPick, b = unitProfit(t, u).profitPerPick;
      return { label: `Profit at ${u.name} / pick`, values: [T.sPick(a), T.sPick(b)], tone: [toneOf(a), toneOf(b)] };
    }),
  ];
  return card('F7', {
    title: `What-if sale rate · ${labelOf(f)}`,
    blocks: [side(['', m.price === null ? 'Master: not set' : `Master ${T.rs(m.price)}`, `At ${T.rs(rate)}`], rows)],
    notes: [s.unit ? notAssigned(f, s.unit, mi) : '', reviewNote(m, mi, x)],
    tries: [{ label: `Try ${T.rate(rate)} on the fabric page`, to: `/fabric/${f.id}?try=sale&v=${plainNum(rate)}` }],
    links: [fabricLink(f)],
  });
}

function F8(s, mi, x) {
  const f = s.fabric;
  const y = s.yarn;
  const rate = s.num.rate;
  const change = s.num.change;
  if (rate === null && change === null) return ask('q:num:rate', 'Give the new rate or the change, like "at ₹240" or "+10".');
  const c = fabricCalc(f, mi);
  const src = rateSources(c, mi);
  let base = null;
  let viaTpm = null;
  if (!isTpm(y)) base = (src.find((o) => o.yarn.id === y.id) || {}).yarn || null;
  else {
    const hit = src.find((o) => o.tpm.some((t) => t.yarn.id === y.id));
    if (hit) { base = hit.yarn; viaTpm = y; }
  }
  const title = `What-if yarn rate · ${labelOf(f)}`;
  if (!base) return card('F8', { title, blocks: [message(`${labelOf(f)} does not use ${y.name}.`)], links: [fabricLink(f)] });
  const mr = yarnRate(base, mi);
  const masterBase = mr ? mr.rate : null;
  let newBase;
  if (rate !== null) newBase = viaTpm ? rate - tpmDelta(viaTpm) : rate;
  else {
    if (masterBase === null) return card('F8', { title, blocks: [message(`${base.name} has no rate yet, so "${s.text.change || change}" can't be worked out. Give the rate itself.`)], links: [fabricLink(f)] });
    newBase = masterBase + change;
  }
  newBase = Math.round(newBase * 100) / 100;
  if (!(newBase > 0)) return card('F8', { title, blocks: [message(`That makes ${base.name} ₹0 or less.`)], links: [fabricLink(f)] });
  const t = fabricCalc(f, { ...mi, tempRates: { [base.id]: newBase } });
  const rows = [
    { label: 'Yarn rate', values: [w(masterBase, T.rate), T.rate(newBase)] },
    { label: 'RM cost / greige m', values: [T.rs(c.rmCost), T.rs(t.rmCost)] },
    ...(c.finish === 'RFD' ? [{ label: 'RM per RFD m', values: [T.rs(c.rmPerSaleM), T.rs(t.rmPerSaleM)] }] : []),
    { label: 'Realisation with VATAV / pick', values: [T.pick(c.realisationNetPerPick), T.pick(t.realisationNetPerPick)] },
    { label: 'Without VATAV / pick', values: [T.pick(c.realisationPerPick), T.pick(t.realisationPerPick)] },
  ];
  return card('F8', {
    title,
    blocks: [side(['', 'Master', `${base.name} at ${T.rate(newBase)}`], rows)],
    notes: [viaTpm ? `${viaTpm.name} follows ${base.name}'s rate: worked out as ${base.name} at ${T.rate(newBase)}.` : '', reviewNote(c, mi, x)],
    tries: [{ label: `Try ${base.name} at ${T.rate(newBase)} on the fabric page`, to: `/fabric/${f.id}?try=yarn&y=${encodeURIComponent(base.id)}&v=${plainNum(newBase)}` }],
    links: [fabricLink(f)],
  });
}

function F9(s, mi, x) {
  const f = s.fabric;
  const rpm = s.num.rpm;
  if (!(rpm > 0)) return ask('q:num:rpm', 'The RPM must be above zero.', 'Ask again with the RPM.');
  const width = s.width ?? 190;
  const units = s.unit ? [s.unit] : loomUnits(f, mi);
  const unit = units[0] || null;
  const title = `What-if loom RPM · ${labelOf(f)}`;
  if (!unit) return card('F9', { title, blocks: [message('No unit has loom groups and a loom efficiency yet.')], links: [fabricLink(f)] });
  const which = width >= WIDE_LOOM_CM ? 'dp' : 'sp';
  const c = fabricCalc(f, mi);
  const t = fabricCalc(f, { ...mi, tempRpms: { [f.id]: { [which]: Math.round(rpm) } } });
  const groups = mi.loomGroupsByUnit[unit.id] || [];
  const master = which === 'dp' ? num(f.loom_rpm_dp) : num(f.loom_rpm);
  const rows = [];
  if (!groups.length) {
    for (const panna of [1, 2]) {
      const a = loomPerDay(c, f, unit, panna), b = loomPerDay(t, f, unit, panna);
      rows.push({ label: `Metres per loom per day · ${pannaText(panna)} panna`, values: [T.m(a.mPerDay), T.m(b.mPerDay)] });
      rows.push({ label: `Loom realisation per day · ${pannaText(panna)} panna`, values: [T.rs0(loomRealisation(c, a)), T.rs0(loomRealisation(t, b))] });
    }
  } else {
    const widths = unitWidths(groups);
    if (!widths.includes(width)) return card('F9', { title, blocks: [message(`${unit.name} has no ${fmt.int(width)} cm looms. It has ${widths.map((v) => fmt.int(v)).join(' and ')} cm.`)], links: [fabricLink(f)] });
    const tile = dayTiles(c, f, unit, mi).find((d) => d.width === width);
    if (!tile) return card('F9', { title, blocks: [message(`${labelOf(f)} is dobby, and ${unit.name} has no ${fmt.int(width)} cm dobby looms.`)], links: [fabricLink(f)] });
    if (!tile.panna) return card('F9', { title, blocks: [message(`${tile.reason} (${fmt.int(width)} cm).`)], links: [fabricLink(f)] });
    const a = loomPerDay(c, f, unit, tile.panna, width), b = loomPerDay(t, f, unit, tile.panna, width);
    rows.push({ label: `Metres per loom per day · ${fmt.int(width)} cm, ${pannaText(tile.panna)} panna`, values: [T.m(a.mPerDay), T.m(b.mPerDay)] });
    rows.push({ label: `Loom realisation per day · ${fmt.int(width)} cm`, values: [T.rs0(loomRealisation(c, a)), T.rs0(loomRealisation(t, b))] });
    if (a.mPerDay === null && a.reason && master !== null) rows.push({ label: 'Why no figure', values: [a.reason, b.reason || ''] });
  }
  const eff = num(unit.loom_eff_pct);
  return card('F9', {
    title,
    blocks: [side(['', `Master ${master === null ? 'not set' : fmt.int(master)}`, `At ${T.int(rpm)} RPM`], rows)],
    notes: [unitName(unit), eff !== null ? `At ${unit.name}'s loom efficiency ${T.pct(eff)}.` : `${unit.name} has no loom efficiency set.`, reviewNote(c, mi, x)],
    tries: [{ label: `Try ${fmt.int(rpm)} RPM on the fabric page`, to: `/fabric/${f.id}?try=rpm&w=${which}&v=${Math.round(rpm)}` }],
    links: [fabricLink(f)],
  });
}

const F10_COL = { warp_shortage: 'warp_shortage_pct', weft_shortage: 'weft_shortage_pct', vatav: 'vatav_pct', processing_charge: 'processing_charge', brokering: 'brokering_pct' };
const F10_NAME = { warp_shortage: 'Warp shortage', weft_shortage: 'Weft shortage', vatav: 'VATAV', processing_charge: 'Processing charge', brokering: 'Brokering', tpm_delta: 'TPM delta', warp_job: 'Outside warping' };
const PCT_FIELDS = ['warp_shortage', 'weft_shortage', 'vatav', 'brokering'];

function F10(s, mi, x) {
  const f = s.fabric;
  const field = s.field;
  if (!F10_COL[field] && field !== 'tpm_delta' && field !== 'warp_job') return ask('q:field', 'That field has no what-if. Try one of: shortage, VATAV, processing charge, brokering, TPM delta' + (WARP_JOB_CHAT ? ', outside warping.' : '.'));
  // 2 decimals, as the store keeps a tried delta (and as the page would save a field)
  const dp = field === 'warp_job' ? 1000 : 100; // "12.5 paise a metre" keeps its third decimal, as it is saved
  const value = s.num.value === null ? null : Math.round(s.num.value * dp) / dp;
  const c = fabricCalc(f, mi);
  const title = `What-if on a costing field · ${labelOf(f)}`;
  if (field === 'warp_job') {
    if (!(value > 0)) return card('F10', { title, blocks: [message('The outside warping charge must be above zero.')], links: [fabricLink(f)] });
    const job = { basis: s.jobBasis === 'metre' ? 'metre' : 'kg', rate: value };
    const j = fabricCalc(f, { ...mi, tryWarpJobs: { [f.id]: job } });
    return card('F10', {
      title,
      blocks: [side(['', `Master: ${warpJobText(c.warpJob)}`, `At ${warpJobText(job)}`], [
        { label: 'Outside warping / greige m', values: [T.rs(c.warpJobPerM), T.rs(j.warpJobPerM)] },
        { label: 'Outside warping / pick', values: [T.pick(c.warpJobPerPick), T.pick(j.warpJobPerPick)] },
        { label: 'Realisation with VATAV / pick', values: [T.pick(c.realisationNetPerPick), T.pick(j.realisationNetPerPick)] },
        { label: 'Without VATAV / pick', values: [T.pick(c.realisationPerPick), T.pick(j.realisationPerPick)] },
      ])],
      notes: [job.basis === 'kg' ? 'Charged on the warp weight, shortage included.' : 'Charged on each greige metre.', reviewNote(c, mi, x)],
      links: [fabricLink(f)],
    });
  }
  const shown = (v) => (v === null || v === undefined ? 'not set' : PCT_FIELDS.includes(field) ? `${fmt.n(v, v % 1 ? 2 : 0)}%` : T.rate(v));
  let t;
  let masterV;
  let tpm = null;
  if (field === 'tpm_delta') {
    const tpms = tpmYarnsOf(c);
    if (!tpms.length) return card('F10', { title, blocks: [message(`${labelOf(f)} has no TPM yarn.`)], links: [fabricLink(f)] });
    if (s.yarn && isTpm(s.yarn)) tpm = tpms.find((y) => y.id === s.yarn.id) || null;
    if (s.yarn && !tpm) return card('F10', { title, blocks: [message(`${labelOf(f)} does not use ${s.yarn.name} as a TPM yarn.`)], links: [fabricLink(f)] });
    if (!tpm && tpms.length === 1) tpm = tpms[0];
    if (!tpm) return choiceAsk('q:yarn', 'Which TPM yarn?', tpms.map((y) => ({ value: y.id, label: y.name })));
    if (value < 0) return card('F10', { title, blocks: [message('A TPM delta is zero or more.')], links: [fabricLink(f)] });
    masterV = tpmDelta(tpm);
    t = fabricCalc(f, { ...mi, tempDeltas: { [tpm.id]: value } });
  } else {
    if (PCT_FIELDS.includes(field) && (value < 0 || value > 100)) return card('F10', { title, blocks: [message(`${fmt.n(value, value % 1 ? 2 : 0)}% is outside 0–100.`)], links: [fabricLink(f)] });
    if (value < 0) return card('F10', { title, blocks: [message('The value must be zero or more.')], links: [fabricLink(f)] });
    if ((field === 'processing_charge' || field === 'brokering') && c.finish !== 'RFD') return card('F10', { title, blocks: [message(`${F10_NAME[field]} applies to RFD fabrics only.`)], links: [fabricLink(f)] });
    masterV = num(f[F10_COL[field]]);
    t = fabricCalc({ ...f, [F10_COL[field]]: value }, mi);
  }
  const rows = [
    { label: 'Realisation with VATAV / pick', values: [T.pick(c.realisationNetPerPick), T.pick(t.realisationNetPerPick)] },
    { label: 'Without VATAV / pick', values: [T.pick(c.realisationPerPick), T.pick(t.realisationPerPick)] },
  ];
  if (field === 'warp_shortage' || field === 'weft_shortage') {
    rows.push({ label: 'Total g/m', values: [T.n1(c.totalGpm), T.n1(t.totalGpm)] });
    rows.push({ label: 'RM cost / m', values: [T.rs(c.rmCost), T.rs(t.rmCost)] });
  }
  const name = tpm ? `${tpm.name} delta` : F10_NAME[field];
  return card('F10', {
    title,
    blocks: [side(['', `Master ${shown(masterV)}`, `At ${shown(value)}`], rows)],
    notes: [`${name}: master ${shown(masterV)}, tried at ${shown(value)}.`, reviewNote(c, mi, x)],
    tries: tpm ? [{ label: `Try a ${T.rate(value)} delta on the fabric page`, to: `/fabric/${f.id}?try=delta&y=${encodeURIComponent(tpm.id)}&v=${plainNum(value)}` }] : [],
    links: [fabricLink(f)],
  });
}

function F11(s, mi, x) {
  const f = s.fabric;
  const c = fabricCalc(f, mi);
  const target = s.target || (s.unit ? 'no_loss_at_unit' : 'no_loss');
  const title = `Break-even and target sale rate · ${labelOf(f)}`;
  let unit = s.unit;
  if ((target === 'no_loss_at_unit' || target === 'profit_at_unit') && !unit) {
    const list_ = costUnits(f, mi);
    if (list_.length === 1) unit = list_[0];
    else {
      const all = list_.length ? list_ : Object.values(mi.unitsById).filter((u) => num(u.cost_per_pick) !== null).sort(byName);
      return choiceAsk('q:unit', 'At which unit?', all.map((u) => ({ value: u.id, label: u.name })));
    }
  }
  const value = s.num.value;
  if ((target === 'realisation' || target === 'profit_at_unit') && value === null) return ask('q:num:value', 'Which figure per pick? Ask again with it, like "₹0.30 per pick".');
  const k = unit ? num(unit.cost_per_pick) : null;
  if ((target === 'no_loss_at_unit' || target === 'profit_at_unit') && k === null) return card('F11', { title, blocks: [message(`${unit.name} has no cost per pick set.`)], links: [fabricLink(f)] });
  const pick = target === 'no_loss' ? 0 : target === 'no_loss_at_unit' ? k : target === 'realisation' ? value : k + value;
  const p = priceForPick(c, f, pick);
  if (p === null) return card('F11', { title, blocks: [message(`Can't work it out: ${c.missing.length ? c.missing.join(', ') : 'a figure is missing'}.`)], links: [fabricLink(f)] });
  const gap = c.price === null ? null : p - c.price;
  const targetText = target === 'no_loss' ? 'No loss (realisation with VATAV is zero)' : target === 'no_loss_at_unit' ? `No profit at ${unit.name} (cost ${T.pick(k)} per pick)` : target === 'realisation' ? `Realisation ${T.pick(value)} per pick` : `Profit ${T.pick(value)} per pick at ${unit.name}`;
  const qv = Math.ceil(p / 0.25) * 0.25;
  return card('F11', {
    title,
    blocks: [kv([
      { label: 'Sale rate needed', value: `${T.rs(p)} / ${per(c)}` },
      { label: "Today's sale rate", value: w(c.price, T.rs, ` / ${per(c)}`), sub: T.date(f.sale_date) || undefined },
      gap === null ? null : { label: 'Gap', value: `${T.rs(Math.abs(gap))}${gap > 0 ? " above today's rate" : " below today's rate"}`, tone: gap > 0 ? 'bad' : 'good' },
      { label: 'Target', value: targetText },
    ])],
    notes: [unit ? notAssigned(f, unit, mi) : '', reviewNote(c, mi, x)],
    tries: [{ label: `Try ${T.rate(qv)} on the fabric page`, to: `/fabric/${f.id}?try=sale&v=${plainNum(qv)}` }],
    links: [fabricLink(f)],
  });
}

// ---------- F12–F16 ----------
function F12(s, mi, x) {
  const f = s.fabric;
  const c = fabricCalc(f, mi);
  const rows = [];
  for (const [name, lines] of [['Warp', c.warp], ['Weft', c.weft]]) {
    for (const l of lines) {
      const r = l.yarn ? yarnRate(l.yarn, mi) : null;
      rows.push([l.yarn ? l.yarn.name : 'Yarn not found', name, r ? `${T.rate(r.rate)}${r.date ? ` · ${T.date(r.date)}` : ''}` : 'no rate', T.n1(l.gpm), T.rs(l.costPerM)]);
    }
  }
  return card('F12', {
    title: `Raw material cost · ${labelOf(f)}`,
    blocks: [
      table(['Yarn', 'Side', 'Rate', 'g/m', '₹ / m'], rows, { align: ['l', 'l', 'r', 'r', 'r'], total: ['RM cost', '', '', T.n1(c.totalGpm), T.rs(c.rmCost)] }),
      c.finish === 'RFD' ? kv([{ label: 'RM per RFD m', value: T.rs(c.rmPerSaleM) }]) : null,
      c.warpJob ? kv([{ label: 'Outside warping / greige m', value: T.rs(c.warpJobPerM), sub: warpJobText(c.warpJob) }, { label: 'RM + outside warping / greige m', value: T.rs(c.greigeCost) }]) : null,
    ],
    notes: ['Per greige metre, shortage included.', reviewNote(c, mi, x)],
    links: [fabricLink(f)],
  });
}

function F13(s, mi, x) {
  const f = s.fabric;
  const c = fabricCalc(f, mi);
  const title = `RFD cost breakdown · ${labelOf(f)}`;
  if (c.finish !== 'RFD') return card('F13', { title, blocks: [message(`${labelOf(f)} is greige: its cost is the raw material cost, ${T.rs(c.rmCost)} per metre${c.warpJob ? `, plus outside warping ${T.rs(c.warpJobPerM)} per metre: ${T.rs(c.greigeCost)} in all` : ''}.`)], links: [{ label: 'Open its costing', to: `/fabric/${f.id}` }] });
  const b = num(f.brokering_pct) ?? 0;
  const pc = num(f.processing_charge) ?? 0;
  // no RFD shortage: the gain is not known, so nothing that uses it is shown (fabricCalc would take it as 0%)
  const noShort = num(f.rfd_shortage_pct) === null;
  const g = noShort ? null : c.g;
  const ifG = (v, fm, suffix) => (g === null ? '—' : w(v, fm, suffix));
  return card('F13', {
    title,
    blocks: [kv([
      { label: 'RFD shortage', value: noShort ? 'Not set' : T.pct(num(f.rfd_shortage_pct)), tone: noShort ? 'amber' : '' },
      { label: 'Gain (greige m per RFD m)', value: g === null ? '—' : fmt.n(g, 4) },
      { label: 'RM cost per greige m', value: T.rs(c.rmCost) },
      { label: 'RM per RFD m', value: ifG(c.rmPerSaleM, T.rs) },
      ...(c.warpJob ? [{ label: 'Outside warping × gain', value: ifG(c.warpJobPerSaleM, T.rs), sub: warpJobText(c.warpJob) }] : []),
      { label: 'Processing × gain', value: g === null ? '—' : T.rs(pc * g) },
      { label: 'Transportation', value: `${T.rs(c.transport)} / RFD m` },
      { label: 'Brokering', value: c.price === null ? '—' : T.rs((b / 100) * c.price), sub: `${fmt.n(b, b % 1 ? 2 : 0)}% of the sale rate` },
      { label: 'Finishing cost', value: ifG(c.finishingCost, T.rs) },
      { label: 'RFD cost', value: ifG(c.rfdCost, T.rs, ' / m'), tone: '' },
    ])],
    notes: [noShort ? 'Set the RFD shortage on the fabric to see the gain and the RFD cost.' : '', reviewNote(c, mi, x)],
    links: [fabricLink(f)],
  });
}

function F14(s, mi, x) {
  const f = s.fabric;
  const c = fabricCalc(f, mi);
  const rows = [];
  const tones = [];
  let anyNeeds = false;
  for (const src of rateSources(c, mi)) {
    const r = rateReview(src.yarn, mi, x.now, x.reviewDays);
    const norate = r.status === 'norate';
    if (r.needs) anyNeeds = true;
    rows.push([src.yarn.name, norate ? 'no rate' : T.rate(num(r.row.rate)), T.date(r.rateFrom) || '—', T.date(r.checked) || '—', norate ? 'no rate' : r.needs ? reviewText(r) : 'OK']);
    tones.push(r.needs ? ['amber', 'amber', 'amber', 'amber', 'amber'] : ['', '', '', '', '']);
    for (const t of src.tpm) {
      const yr = yarnRate(t.yarn, mi);
      rows.push([`${t.yarn.name} = base + ${T.rate(t.delta)}`, yr ? T.rate(yr.rate) : 'no rate', '', '', '']);
      tones.push(['', '', '', '', '']);
    }
  }
  return card('F14', {
    title: `Yarn rates used · ${labelOf(f)}`,
    blocks: [rows.length ? { ...table(['Yarn', 'Rate', 'From', 'Checked', 'Status'], rows, { align: ['l', 'r', 'r', 'r', 'l'] }), tones } : message(`${labelOf(f)} has no yarns yet.`)],
    notes: [`A rate counts as old after ${x.reviewDays} days.`],
    links: [fabricLink(f), anyNeeds ? { label: 'Review these rates', to: `/yarns/review?fabric=${f.id}` } : null],
  });
}

function F15(s, mi) {
  const f = s.fabric;
  const c = fabricCalc(f, mi);
  const reeds = reedsOf(f.id, mi);
  const def = reeds[0] || null;
  const weftN = c.weft.length;
  return card('F15', {
    title: `Construction · ${labelOf(f)}`,
    blocks: [kv([
      { label: 'Reed', value: def ? reedText(def.reed_count, def.ends_per_dent) : String(f.reed ?? '').trim() || '—', sub: reeds.length > 1 ? `Other reeds: ${reeds.slice(1).map((r) => reedText(r.reed_count, r.ends_per_dent)).join(', ')}` : undefined },
      { label: 'Total ends', value: T.int(c.totalEnds) },
      { label: 'Reed space', value: c.rs === null ? '—' : `${fmt.n(c.rs, c.rs % 1 ? 1 : 0)}″` },
      { label: 'Pick', value: c.ppi === null ? '—' : String(c.ppi) },
      ...c.warp.map((l, i) => ({ label: i ? '' : 'Warp', value: `${l.yarn ? l.yarn.name : 'Yarn not found'} · ${T.int(l.ends)} ends` })),
      ...c.weft.map((l, i) => ({ label: i ? '' : 'Weft', value: `${l.yarn ? l.yarn.name : 'Yarn not found'}${weftN > 1 ? ` · ${Math.round(l.share * 100)}% of picks` : ''}${l.line.pattern ? ` · ${l.line.pattern}` : ''}` })),
      { label: 'Weave', value: f.weave || '—' },
      { label: 'Finish', value: c.finish },
      { label: 'Design note or code', value: f.design_note || '—' },
      { label: 'End use', value: f.end_use || '—' },
    ])],
    links: [fabricLink(f)],
  });
}

function F16(s, mi) {
  const f = s.fabric;
  const c = fabricCalc(f, mi);
  const gsmRow = { label: 'GSM (on reed space)', value: T.n1(c.gsm) };
  return card('F16', {
    title: `Weight and GSM · ${labelOf(f)}`,
    blocks: [kv([
      { label: 'Warp g/m', value: T.n1(c.warpGpm) }, { label: 'Weft g/m', value: T.n1(c.weftGpm) }, { label: 'Total g/m', value: T.n1(c.totalGpm) },
      { label: 'kg per 100 m', value: T.n2(c.kgPer100) }, gsmRow,
    ])],
    notes: ['Shortage included.'],
    links: [fabricLink(f)],
  });
}

// ---------- F17–F19: looms ----------
function F17(s, mi) {
  const f = s.fabric;
  const c = fabricCalc(f, mi);
  const units = loomUnitsFor(s, f, mi);
  const blocks = [kv([
    { label: 'Loom RPM 190 cm', value: num(f.loom_rpm) === null ? 'not set' : T.int(num(f.loom_rpm)) },
    { label: 'Loom RPM 280 cm', value: num(f.loom_rpm_dp) === null ? 'not set' : T.int(num(f.loom_rpm_dp)) },
  ])];
  const notes = [];
  for (const u of units) {
    const groups = productionForUnit(c, f, u, mi).filter((g) => s.width === null || num(g.group.reed_width_cm) === s.width);
    if (!(mi.loomGroupsByUnit[u.id] || []).length) { blocks.push(message(`No loom groups entered for ${u.name} yet.`)); continue; }
    if (!groups.length) { blocks.push(message(s.width !== null ? `${u.name}: no ${fmt.int(s.width)} cm looms ${labelOf(f)} can run on.` : `${u.name}: no looms ${labelOf(f)} can run on.`)); continue; }
    const rows = groups.map((g) => {
      const l = g.loom;
      const fig = l && l.mPerDay !== null ? T.m(l.mPerDay) : (l && l.reason) || g.reason || '—';
      return [groupLabel(g.group), pannaText(g.panna), l && l.rpm ? T.int(l.rpm) : 'not set', l && l.eff !== null ? T.pct(l.eff) : '—', fig];
    });
    blocks.push(table(['Loom group', 'Panna', 'RPM', 'Eff.', 'm / loom / day'], rows, { align: ['l', 'l', 'r', 'r', 'r'], title: unitName(u) }));
  }
  if (!units.length) blocks.push(message('No unit has loom groups and a loom efficiency yet.'));
  return card('F17', { title: `Daily production per loom · ${labelOf(f)}`, blocks, notes, links: [fabricLink(f)] });
}

function F18(s, mi, x) {
  const f = s.fabric;
  const c = fabricCalc(f, mi);
  const units = loomUnitsFor(s, f, mi);
  const rows = [];
  for (const u of units) {
    const list_ = loomRealisationForUnit(c, f, u, mi).filter((e) => s.width === null || e.width === s.width);
    if (!(mi.loomGroupsByUnit[u.id] || []).length) {
      for (const panna of [1, 2]) {
        const l = loomPerDay(c, f, u, panna);
        const v = loomRealisation(c, l);
        rows.push([unitName(u), '—', pannaText(panna), v === null ? l.reason || 'Realisation not available' : T.rs0(v)]);
      }
      continue;
    }
    for (const e of list_) rows.push([unitName(u), `${fmt.int(e.width)} cm`, pannaText(e.panna), e.value === null ? e.reason || '—' : T.rs0(e.value)]);
  }
  return card('F18', {
    title: `Loom realisation · ${labelOf(f)}`,
    blocks: [rows.length ? table(['Unit', 'Width', 'Panna', '₹ / loom / day'], rows, { align: ['l', 'r', 'l', 'r'] }) : message('No unit has loom groups and a loom efficiency yet.')],
    notes: ['₹ per pick with VATAV × metres per loom per day × PPI.', reviewNote(c, mi, x)],
    links: [fabricLink(f)],
  });
}

function F19(s, mi) {
  const f = s.fabric;
  const c = fabricCalc(f, mi);
  if (s.num.looms !== null && !(s.num.looms > 0)) return ask('q:num:looms', 'The looms must be above zero.', 'Ask again with the number of looms.');
  const looms = s.num.looms !== null ? Math.round(s.num.looms) || 1 : 1;
  const unit = s.unit || loomUnits(f, mi)[0] || null;
  const title = `Yarn consumption · ${labelOf(f)}`;
  if (!unit) return card('F19', { title, blocks: [message('No unit has loom groups and a loom efficiency yet.')], links: [fabricLink(f)] });
  if (s.yarn && ![...c.warp, ...c.weft].some((l) => l.yarn && (l.yarn.id === s.yarn.id))) return card('F19', { title, blocks: [message(`${labelOf(f)} does not use ${s.yarn.name}.`)], links: [fabricLink(f)] });
  let tiles = dayTiles(c, f, unit, mi);
  if (!tiles.length) tiles = [{ width: null, panna: 1, loom: loomPerDay(c, f, unit, 1), reason: null }];
  if (s.width !== null) tiles = tiles.filter((t) => t.width === s.width || t.width === null);
  const blocks = [];
  for (const t of tiles) {
    const mpd = t.loom ? t.loom.mPerDay : null;
    const head = `${t.width === null ? '' : `${fmt.int(t.width)} cm · `}${pannaText(t.panna)} panna · ${mpd === null ? 'no metres' : `${T.m(mpd)} per loom`}`;
    if (mpd === null) { blocks.push(message(`${head}: ${(t.loom && t.loom.reason) || t.reason || 'no figure'}.`)); continue; }
    const rows = yarnConsumption(c, mpd, looms).filter((r) => !s.yarn || r.yarn.id === s.yarn.id).map((r) => [r.yarn.name, r.side === 'warp' ? 'Warp' : 'Weft', T.n2(r.kg), ...(looms > 1 ? [T.n1(r.allKg)] : [])]);
    blocks.push(table(['Yarn', 'Side', 'kg / loom / day', ...(looms > 1 ? [`kg for ${fmt.int(looms)} looms`] : [])], rows, { align: ['l', 'l', 'r', 'r'], title: head }));
  }
  if (!blocks.length) blocks.push(message(`${unit.name} has no ${fmt.int(s.width)} cm looms ${labelOf(f)} can run on.`));
  return card('F19', { title, blocks, notes: [unitName(unit), 'Shortage included.'], links: [fabricLink(f)] });
}

// ---------- F20–F22: TFO ----------
function tfoStart(s, f, c, mi, type) {
  const title = `${type === 'F20' ? 'TFO per side' : type === 'F21' ? 'Spindle requirement' : 'Spindle profitability'} · ${labelOf(f)}`;
  if (!c.tpmLines.length) return { done: card(type, { title, blocks: [message(`${labelOf(f)} has no TPM yarn.`)], links: [fabricLink(f)] }) };
  const unit = s.unit || tfoUnitsFor(f, c, mi)[0] || null;
  if (!unit || !unitHasTfo(c, unit, mi)) return { done: card(type, { title, blocks: [message(unit ? `${unit.name} has no TFO division.` : `${labelOf(f)} is not on a unit with TFO.`)], links: [fabricLink(f)] }) };
  return { unit, title };
}

function F20(s, mi) {
  const f = s.fabric;
  const c = fabricCalc(f, mi);
  const st = tfoStart(s, f, c, mi, 'F20');
  if (st.done) return st.done;
  const { unit, title } = st;
  const blocks = [];
  const links = [fabricLink(f)];
  for (const tile of tfoPerSide(c, unit, mi).filter((t) => !s.tfoType || t.type.id === s.tfoType.id)) {
    const rows = tile.yarns.map((y) => {
      if (!y.speed && links.length < 6) links.push({ label: `Set speed: ${y.yarn.name} on ${tile.type.name}`, to: speedPath(unit.id, y.yarn.id, tile.type.id) });
      return [y.yarn.name, y.sides.length > 1 ? 'Warp + weft' : y.sides[0] === 'warp' ? 'Warp' : 'Weft', y.kgPerSide === null ? y.reason : T.n1(y.kgPerSide)];
    });
    const eff = tile.eff;
    blocks.push(table(['Yarn', 'Used on', 'kg / side / day'], rows, { align: ['l', 'l', 'r'], title: `${tile.type.name} · ${fmt.int(tile.perSide)} spindles per side${eff !== null ? ` · ${T.pct(eff)} eff.` : ''}` }));
  }
  return card('F20', { title, blocks: blocks.length ? blocks : [message('No TFO type matches.')], notes: [unitName(unit), 'RPM as stored (already × 2).'], links });
}

function F21(s, mi) {
  const f = s.fabric;
  const c = fabricCalc(f, mi);
  const st = tfoStart(s, f, c, mi, 'F21');
  if (st.done) return st.done;
  const { unit, title } = st;
  const req = spindleRequirement(c, f, unit, mi);
  if (!req) return card('F21', { title, blocks: [message(`${labelOf(f)} is not on a unit with TFO.`)], links: [fabricLink(f)] });
  if (s.num.looms !== null && !(s.num.looms > 0)) return ask('q:num:looms', 'The looms must be above zero.', 'Ask again with the number of looms.');
  const looms = s.num.looms !== null ? Math.round(s.num.looms) || 1 : 1;
  const tiles = req.tiles.filter((t) => !s.tfoType || t.type.id === s.tfoType.id);
  const head = ['Loom'];
  for (const t of tiles) head.push(`${t.type.name} warp`, `${t.type.name} weft`);
  const links = [fabricLink(f)];
  const fixes = [];
  const cell = (x, typeId) => {
    if (x.state === 'value') return T.int(Math.round(x.value * looms));
    if (x.state === 'speed') { fixes.push({ label: `Set speed: ${(mi.yarnsById[x.speedYarn] || {}).name || 'yarn'} on ${(tiles.find((t) => t.type.id === typeId) || { type: {} }).type.name}`, to: speedPath(unit.id, x.speedYarn, typeId) }); return 'No speed'; }
    return '—';
  };
  const rows = [];
  for (const r of req.rows.filter((row) => s.width === null || row.width === s.width)) {
    const label = `${[r.make, r.width ? `${fmt.int(r.width)} cm` : null].filter(Boolean).join(' · ')} · ${pannaText(r.panna)} panna`;
    if (r.noRpm) { rows.push([label, ...tiles.flatMap(() => ['No RPM', 'No RPM'])]); fixes.push({ label: `Set ${r.noRpm === 'loom_rpm_dp' ? 'double' : 'single'} panna RPM`, to: rpmPath(f.id, r.noRpm) }); continue; }
    if (!r.cells.length) { rows.push([label, ...tiles.flatMap(() => [r.reason || '—', ''])]); continue; }
    const cells = tiles.flatMap((t) => { const cl = r.cells.find((x) => x.type.id === t.type.id); return cl ? [cell(cl.warp, t.type.id), cell(cl.weft, t.type.id)] : ['—', '—']; });
    rows.push([label, ...cells]);
  }
  const seen = new Set();
  for (const fx of fixes) if (!seen.has(fx.to) && links.length < 6) { seen.add(fx.to); links.push(fx); }
  const cs = compareStart(c, f, unit, mi);
  if (cs) {
    const widths = compareWidths(unit, mi);
    const wk = s.width !== null ? (widths.find((x) => x.width === s.width) || {}).key || cs.width : cs.width;
    links.push({ label: 'Compare', to: `/fabrics/compare?unit=${encodeURIComponent(unit.id)}&width=${encodeURIComponent(wk)}&type=${encodeURIComponent(s.tfoType ? s.tfoType.id : cs.type)}&f=${encodeURIComponent(f.id)}&looms=${looms}` });
  }
  const perSide = req.perSide;
  return card('F21', {
    title,
    blocks: [rows.length ? table(head, rows, { align: head.map((_, i) => (i ? 'r' : 'l')) }) : message(s.width !== null ? `No ${fmt.int(s.width)} cm looms at ${unit.name}.` : `No loom groups entered for ${unit.name} yet.`)],
    notes: [unitName(unit), looms > 1 ? `For ${fmt.int(looms)} looms.` : 'Per loom.', perSide !== null ? `${fmt.int(perSide)} spindles per side.` : 'Spindles per side differ by TFO type.'],
    links,
  });
}

function F22(s, mi, x) {
  const f = s.fabric;
  const c = fabricCalc(f, mi);
  const title = `Spindle profitability · ${labelOf(f)}`;
  if (!c.tpmLines.length) return card('F22', { title, blocks: [message(`${labelOf(f)} has no TPM yarn.`)], links: [fabricLink(f)] });
  const units = s.unit ? [s.unit] : s.allUnits ? tfoUnits(mi) : tfoUnitsFor(f, c, mi);
  if (!units.length) return card('F22', { title, blocks: [message(`${labelOf(f)} is not on a unit with TFO.`)], links: [fabricLink(f)] });
  const rows = units.map((u) => {
    const sp = spindleProfit(c, f, u, mi);
    if (!sp) return { label: unitName(u), value: '—' };
    return { label: unitName(u), value: sp.value === null ? '—' : `${T.spin(sp.value)} / pick / spindle`, sub: sp.value !== null ? `${T.int(sp.spindles)} spindles on ${sp.type.name}` : sp.reason || undefined, tone: toneOf(sp.value) };
  });
  return card('F22', { title, blocks: [kv(rows)], notes: ['Profit per pick at the unit ÷ spindles a single panna loom needs per day, on the old TFO machines.', reviewNote(c, mi, x)], links: [fabricLink(f)] });
}

// ---------- F23–F27 ----------
function F23(s, mi) {
  const f = s.fabric;
  const dobby = String(f.weave || '').toLowerCase() === 'dobby';
  const units = s.unit ? [s.unit] : withLooms(mi);
  const rows = [];
  for (const u of units) {
    for (const g of (mi.loomGroupsByUnit[u.id] || []).slice().sort((a, b) => (num(a.reed_width_cm) ?? 0) - (num(b.reed_width_cm) ?? 0))) {
      if (s.width !== null && num(g.reed_width_cm) !== s.width) continue;
      const shedOk = !(dobby && String(g.shedding || '').toLowerCase() !== 'dobby');
      const panna = (() => { const r = num(f.reed_space_in); const wd = num(g.reed_width_cm); if (!r || !wd) return null; const inch = wd / 2.54 + 0.5; return r * 2 <= inch ? 2 : r <= inch ? 1 : null; })();
      if (s.panna && panna !== s.panna && !(s.panna === 1 && panna === 2)) {
        rows.push([u.name, groupLabel(g), panna === null ? 'No: reed space wider than this loom' : 'No: single panna only', pannaText(panna)]);
        continue;
      }
      const fits = shedOk && panna !== null;
      rows.push([u.name, groupLabel(g), fits ? 'Yes' : !shedOk ? 'No: dobby fabric needs dobby looms' : 'No: reed space wider than this loom', fits ? (panna === 2 ? 'Double' : 'Single') : '—']);
    }
  }
  const assigned = unitsOf(f.id, mi);
  return card('F23', {
    title: `Looms it fits · ${labelOf(f)}`,
    blocks: [rows.length ? table(['Unit', 'Loom group', 'Fits', 'Panna'], rows, { align: ['l', 'l', 'l', 'l'] }) : message(s.unit ? `No loom groups entered for ${s.unit.name} yet.` : 'No unit has loom groups yet.')],
    notes: [assigned.length ? `Assigned to: ${assigned.map((u) => u.name).join(', ')}.` : 'Not assigned to any unit.', 'Double panna when two reed spaces fit the loom.'],
    links: [fabricLink(f)],
  });
}

function F24(s, mi) {
  const f = s.fabric;
  const rows = beamRowsOf(f.id, mi);
  if (!rows.length) return card('F24', { title: `Beam length · ${labelOf(f)}`, blocks: [message(`${labelOf(f)} is not on a unit with loom groups, so it has no beam slots.`)], links: [fabricLink(f)] });
  return card('F24', {
    title: `Beam length · ${labelOf(f)}`,
    blocks: [list(rows.map((r) => ({ label: slotLabelIn(r.unit, r), value: r.length === null ? 'Not set' : `${fmt.n(r.length, 0)} m` })))],
    links: [fabricLink(f), { label: 'Set it in Edit', to: `/fabric/${f.id}/edit` }],
  });
}

function F25(s, mi) {
  const f = s.fabric;
  const units = unitsOf(f.id, mi);
  return card('F25', {
    title: `Units it is on · ${labelOf(f)}`,
    blocks: [units.length ? list(units.map((u) => ({ label: u.name, sub: u.type || undefined, to: `/unit/${u.id}` }))) : message(`${labelOf(f)} is not in any unit yet.`)],
    links: [fabricLink(f)],
  });
}

// Every gap of one fabric (F26) — also used by the L6 count rules.
export function fabricGaps(f, mi) {
  const c = fabricCalc(f, mi);
  const out = [];
  const edit = `/fabric/${f.id}/edit`;
  for (const m of c.missing) {
    if (m === 'yarn rate') {
      const src = rateSources(c, mi).find((x) => !yarnRate(x.yarn, mi));
      out.push({ key: 'yarn_rate', label: 'Yarn rate', sub: src ? `${src.yarn.name} has no rate` : 'A yarn has no rate', to: src ? `/yarn/${src.yarn.id}` : edit, set: 'Set yarn rate' });
    } else out.push({ key: m.replace(/ /g, '_'), label: m.charAt(0).toUpperCase() + m.slice(1), sub: 'Not set', to: edit, set: `Set ${m}` });
  }
  if (num(f.loom_rpm) === null) out.push({ key: 'rpm_190', label: 'No 190 cm RPM', sub: 'Single panna loom RPM', to: rpmPath(f.id, 'loom_rpm'), set: 'Set RPM' });
  if (num(f.loom_rpm_dp) === null) out.push({ key: 'rpm_280', label: 'No 280 cm RPM', sub: 'Double panna loom RPM', to: rpmPath(f.id, 'loom_rpm_dp'), set: 'Set RPM' });
  if (!String(f.sale_date || '').trim() && num(f.price) !== null) out.push({ key: 'sale_date', label: 'No sale date', sub: 'The sale rate has no date', to: edit, set: 'Set sale date' });
  const units = unitsOf(f.id, mi);
  if (!units.length) out.push({ key: 'unit', label: 'No unit', sub: 'Not assigned to any unit', to: `/fabric/${f.id}`, set: 'Set unit' });
  if (!reedsOf(f.id, mi).length) out.push({ key: 'reed', label: 'No reed', sub: 'No reed count', to: `/fabric/${f.id}/edit?focus=reed`, set: 'Set reed' });
  for (const b of beamRowsOf(f.id, mi)) if (b.length === null) out.push({ key: 'beam_length', label: 'No beam length', sub: slotLabelIn(b.unit, b), to: edit, set: 'Set beam length' });
  for (const u of units) {
    if (!unitHasTfo(c, u, mi)) continue;
    for (const t of mi.tfoTypesByUnit[u.id] || []) {
      for (const y of tpmYarnsOf(c)) {
        if (!(mi.speedsByUnit[u.id] || []).some((sp) => sp.tfo_type_id === t.id && sp.yarn_id === y.id)) out.push({ key: 'tfo_speed', label: 'No TFO speed', sub: `${y.name} on ${t.name} · ${u.name}`, to: speedPath(u.id, y.id, t.id), set: 'Set speed' });
      }
    }
  }
  const mm = reedMismatch(f.id, mi);
  if (mm) out.push({ key: 'reed_text', label: 'Sheet reed text differs', sub: `Sheet says ${mm.sheet || 'nothing'}, reeds say ${mm.rows}`, to: `/fabric/${f.id}`, set: 'Settle it' });
  return out;
}

function F26(s, mi) {
  const f = s.fabric;
  const gaps = fabricGaps(f, mi);
  return card('F26', {
    title: `Missing data · ${labelOf(f)}`,
    blocks: [gaps.length ? list(gaps.map((g) => ({ label: g.label, sub: g.sub, value: `${g.set} ›`, to: g.to }))) : message(`Nothing missing on ${labelOf(f)}.`)],
    links: [{ label: `Edit ${labelOf(f)}`, to: `/fabric/${f.id}/edit` }],
  });
}

function F27(s, mi, x) {
  const f = s.fabric;
  const q = qualityIndex(mi).byMember[f.id];
  const title = `Greige vs RFD · ${labelOf(f)}`;
  if (!q || !q.greige || !q.rfd) {
    const want = f.finish === 'RFD' ? 'greige' : 'RFD';
    return card('F27', { title, blocks: [message(`${labelOf(f)} has no ${want} version with the same name, RS and yarns.`)], links: [fabricLink(f)] });
  }
  const gF = mi.fabricsById[q.greige.id] || q.greige, rF = mi.fabricsById[q.rfd.id] || q.rfd;
  const g = fabricCalc(gF, mi), r = fabricCalc(rF, mi);
  return card('F27', {
    title,
    blocks: [side(['', labelOf(gF), labelOf(rF)], [
      { label: 'Sale rate', values: [w(g.price, T.rs, ' / m'), w(r.price, T.rs, ' / RFD m')] },
      { label: 'Cost per sale metre', values: [T.rs(g.costPerSaleM), T.rs(r.costPerSaleM)] },
      { label: 'Realisation with VATAV / pick', values: [T.pick(g.realisationNetPerPick), T.pick(r.realisationNetPerPick)] },
      { label: 'Without VATAV / pick', values: [T.pick(g.realisationPerPick), T.pick(r.realisationPerPick)] },
      { label: 'Realisation with VATAV / sale m', values: [T.rs(g.realisationNetPerM), T.rs(r.realisationNetPerM)] },
    ])],
    notes: [oldRateNote([...fabricReview(g, mi, x.now, x.reviewDays), ...fabricReview(r, mi, x.now, x.reviewDays)])],
    links: [{ label: `Open ${labelOf(gF)}`, to: `/fabric/${gF.id}` }, { label: `Open ${labelOf(rF)}`, to: `/fabric/${rF.id}` }],
  });
}

// ---------- F28: outside warping (1.48.0) ----------
function F28(s, mi, x) {
  const f = s.fabric;
  const c = fabricCalc(f, mi);
  const hist = warpJobHistory(f.id, mi);
  const title = `Outside warping · ${labelOf(f)}`;
  const inHouse = c.warpJob && c.realisationNetPerPick !== null ? c.realisationNetPerPick + c.warpJobPerPick : null;
  const past = hist.length ? list(hist.map((h) => ({ label: h.text, sub: `from ${T.date(h.date) || 'no date'}${h.saved ? ` · ${h.saved}` : ''}`, value: h.inUse ? 'In use' : undefined }))) : null;
  if (!c.warpJob) return card('F28', { title, blocks: [message(`${labelOf(f)} is warped in-house: no outside warping charge${hist.length ? ` since ${T.date(hist[0].date)}` : ''}.`), past], links: [fabricLink(f)] });
  return card('F28', {
    title,
    blocks: [
      kv([
        { label: 'Charge in use', value: warpJobText(c.warpJob), sub: c.warpJob.date ? `from ${T.date(c.warpJob.date)}` : undefined },
        { label: `Per ${c.finish === 'RFD' ? 'greige m' : 'm'}`, value: T.rs(c.warpJobPerM) },
        { label: 'Per pick', value: T.pick(c.warpJobPerPick) },
        { label: 'Realisation with VATAV / pick', value: T.pick(c.realisationNetPerPick) },
        { label: 'If warped in-house', value: T.pick(inHouse), sub: 'with VATAV / pick' },
      ]),
      hist.length > 1 ? past : null,
    ],
    notes: [reviewNote(c, mi, x)],
    links: [fabricLink(f)],
  });
}

export const BUILDERS = { F1, F2, F3, F4, F5, F6, F7, F8, F9, F10, F11, F12, F13, F14, F15, F16, F17, F18, F19, F20, F21, F22, F23, F24, F25, F26, F27, F28 };
