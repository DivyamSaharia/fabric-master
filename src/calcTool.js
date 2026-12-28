// Quick calculator (1.46.0): realisation per pick for a construction that is not in the master, worked out with the
// fabric page's own fabricCalc on a throwaway fabric, and the rows that push it to the master in one write.
// Pure functions over the index; the screen is screens/calculator.jsx.
import { fabricCalc, isTpm, num, priceForPick, stripRs, yarnDenier } from './calc.js';
import { constructionLike, constructionOf, matchYarn, nameHits } from './chat/match.js';
import { SHORTAGE_OTHER, defaultsFor, sideTraits } from './chat/defaults.js';
import { typedRate } from './warpJobs.js';

export const CALC_KEY = 'fm.calc.v1';
export const CALC_ID = 'calc';
export const SHORTAGE_DEFAULT = String(SHORTAGE_OTHER);
export const VATAV_DEFAULT = '3';

// A yarn line: a master yarn (mode 'master', yarnId) or a typed one (mode 'typed', name, count, unit D/Ne, rate ₹/kg).
export const blankLine = (side, yarnId = '') => (side === 'warp'
  ? { side, mode: 'master', yarnId, name: '', count: '', unit: 'D', rate: '', ends: '' }
  : { side, mode: 'master', yarnId, name: '', count: '', unit: 'D', rate: '', parts: '1' });

export function defaultCalcState(idx) {
  return {
    price: '', rs: '', pick: '',
    sw: SHORTAGE_DEFAULT, sf: SHORTAGE_DEFAULT, vatav: VATAV_DEFAULT,
    warpJob: '', warpJobBasis: 'kg', // outside warping charge, blank = in-house (1.48.0)
    finish: 'Greige', rfdShort: '', processing: '', transport: '', brokering: '',
    loomRpm: '', panna: 1,
    unitId: 'auto', // the first unit with a cost per pick, worked out when shown (the master may still be loading)
    lines: [blankLine('warp'), blankLine('weft')],
  };
}

// The first unit with a cost per pick (Weavelon 2 on the live master), like the fabric page's Try a sale rate.
export function defaultUnitId(idx) {
  const u = Object.values((idx && idx.unitsById) || {}).find((x) => num(x.cost_per_pick) !== null);
  return u ? u.id : '';
}

// The typed outside warping charge, or null (blank or not a number above zero = warped in-house).
export const calcJob = (s) => { const { rate } = typedRate(s.warpJob); return rate !== null ? { basis: s.warpJobBasis === 'metre' ? 'metre' : 'kg', rate } : null; };

// 1.49.4: shortage and VATAV start from the yarns, by the Chatbot's rules (chat/defaults.js); 3% VATAV otherwise, as before.
export function calcDefaults(s, idx) {
  const line = (l) => ({ master: l.mode === 'typed' ? { kind: 'base', name: l.name } : idx.yarnsById[l.yarnId] || null });
  const of = (side) => s.lines.filter((l) => l.side === side).map(line);
  const d = defaultsFor(sideTraits({ warp: of('warp'), weft: of('weft') }, idx));
  return { sw: String(d.warp_shortage), sf: String(d.weft_shortage), vatav: d.vatav === null ? VATAV_DEFAULT : String(d.vatav) };
}

const RATE_BOXES = ['sw', 'sf', 'vatav'];
// A change of the yarns moves the boxes that still hold the default of the yarns before; a figure he typed stays.
export function followYarns(before, after, idx) {
  const was = calcDefaults(before, idx), now = calcDefaults(after, idx);
  const out = { ...after };
  for (const k of RATE_BOXES) if (!(after.own || []).includes(k) && String(before[k]) === was[k]) out[k] = now[k];
  return out;
}
// He typed in one of the boxes: it no longer follows the yarns.
export const setBox = (s, k, v) => ({ ...s, [k]: v, ...(RATE_BOXES.includes(k) ? { own: [...new Set([...(s.own || []), k])] } : {}) });

const typedId = (i) => `calc_y${i}`;

// The throwaway fabric, its lines and an index that knows the typed yarns (ids calc_y<i>, rate undated).
export function calcInputs(s, idx) {
  const yarnsById = { ...idx.yarnsById };
  const ratesByYarn = { ...idx.ratesByYarn };
  const lines = s.lines.map((l, i) => {
    let yarnId = l.yarnId;
    if (l.mode === 'typed') {
      yarnId = typedId(i);
      yarnsById[yarnId] = { id: yarnId, name: String(l.name || '').trim() || `Typed ${l.side} yarn`, kind: 'base', count: l.count, count_unit: l.unit === 'Ne' ? 'Ne' : 'D' };
      ratesByYarn[yarnId] = num(l.rate) !== null ? [{ id: `${yarnId}_r`, yarn_id: yarnId, rate: l.rate, effective_date: '' }] : [];
    }
    return l.side === 'warp'
      ? { id: `calc_l${i}`, fabric_id: CALC_ID, side: 'warp', yarn_id: yarnId || '', ends: l.ends, sort: i + 1 }
      : { id: `calc_l${i}`, fabric_id: CALC_ID, side: 'weft', yarn_id: yarnId || '', parts: l.parts, pattern: '', sort: i + 1 };
  }).filter((l) => l.yarn_id);
  const x = { ...idx, yarnsById, ratesByYarn, linesByFabric: { ...idx.linesByFabric, [CALC_ID]: lines }, tempPrices: {}, tempRates: {}, tryWarpJobs: { [CALC_ID]: calcJob(s) } };
  const rfd = s.finish === 'RFD';
  const fabric = {
    id: CALC_ID, ppi: s.pick, reed_space_in: s.rs,
    warp_shortage_pct: s.sw, weft_shortage_pct: s.sf, vatav_pct: s.vatav, price: s.price, finish: rfd ? 'RFD' : 'Greige',
    rfd_shortage_pct: rfd ? s.rfdShort : '', processing_charge: rfd ? s.processing : '', transport_charge: rfd ? s.transport : '', brokering_pct: rfd ? s.brokering : '',
  };
  return { fabric, lines, x };
}

export function calcResult(s, idx) {
  const { fabric, x } = calcInputs(s, idx);
  return fabricCalc(fabric, x);
}

// Loom realisation per day (1.46.1): realisation per pick with VATAV × metres per loom per day × pick, where
// metres per day = RPM × 1440 × loom efficiency ÷ (pick × 39.37) × panna. Efficiency is the default unit's (Weavelon 2).
// null (shown "—") with no RPM, no efficiency or no realisation.
export function calcLoom(s, idx, c) {
  const rpm = num(s.loomRpm);
  const unit = (idx.unitsById || {})[defaultUnitId(idx)] || null; // never a saved unit choice (1.46.1: profit unit removed)
  const eff = num(unit && unit.loom_eff_pct);
  const panna = Number(s.panna) === 2 ? 2 : 1;
  const mPerDay = rpm && eff && c.ppi ? ((rpm * 1440 * (eff / 100)) / (c.ppi * 39.37)) * panna : null;
  const perDay = mPerDay !== null && c.realisationNetPerPick !== null ? c.realisationNetPerPick * mPerDay * c.ppi : null;
  return { rpm, eff, panna, mPerDay, perDay, unit };
}

// Sale rate (2 decimals) that gives target ₹/pick realisation with VATAV; null when it can't be worked out.
export function priceForTarget(s, idx, target) {
  const t = num(target);
  if (t === null) return null;
  const { fabric, x } = calcInputs({ ...s, price: '' }, idx);
  const p = priceForPick(fabricCalc(fabric, x), fabric, t);
  return p === null || !Number.isFinite(p) || !(p > 0) ? null : Math.round(p * 100) / 100;
}

// Names: first letter of every word capitalised (his master convention), spaces tidied. The rest is left as typed (FDY).
export const titleCase = (t) => String(t || '').trim().replace(/\s+/g, ' ').replace(/(^|\s)(\S)/g, (m, a, b) => a + b.toUpperCase());
// A fabric name as stored: no "(RFD)" and no RS at the end (the app adds both when it shows the name), capitalised.
export const fabricBaseName = (name, rs) => titleCase(stripRs(String(name || '').replace(/\(\s*rfd\s*\)/ig, ' ').replace(/\s+/g, ' ').trim(), rs));
export const unitIdOf = (s, idx) => (s.unitId === 'auto' || s.unitId === undefined ? defaultUnitId(idx) : s.unitId);
// Lines that are started but not finished ("Weft 2: choose a yarn"), for Still needed and as push blockers.
export function lineGaps(s) {
  const out = [];
  for (const side of ['warp', 'weft']) {
    const ls = s.lines.filter((l) => l.side === side);
    ls.forEach((l, k) => {
      const nm = `${side === 'warp' ? 'Warp' : 'Weft'}${ls.length > 1 ? ` ${k + 1}` : ''}`;
      if (l.mode === 'master' && !l.yarnId) out.push(`${nm}: choose a yarn or remove it`);
      if (l.mode === 'typed') {
        const miss = [!num(l.count) && 'count', num(l.rate) === null && 'rate'].filter(Boolean);
        if (miss.length) out.push(`${nm}: ${miss.join(' and ')}`);
      }
      if (side === 'warp' && !num(l.ends)) out.push(`${nm}: ends`);
    });
  }
  return out;
}

// ---------- push to master ----------
// Checks before a push. Returns { blockers: [text], yarns: [{ i, line, hits }], names: [{ fabric, how }], cons: [{ fabric, how }] }.
// form: { name, weave } (fabric name without RS). Typed yarns need a name, a count and a rate.
export function pushChecks(s, idx, form) {
  const blockers = [];
  const c = calcResult(s, idx);
  if (!num(s.rs)) blockers.push('Reed space');
  if (!num(s.pick)) blockers.push('Pick');
  if (!s.lines.some((l) => l.side === 'warp')) blockers.push('Warp yarn');
  if (!s.lines.some((l) => l.side === 'weft')) blockers.push('Weft yarn');
  blockers.push(...lineGaps(s));
  if (typedRate(s.warpJob).bad) blockers.push('Outside warping charge: a number above zero, or blank');
  if (!String(form.name || '').trim()) blockers.push('Fabric name');
  if (!form.weave) blockers.push('Weave');
  const allYarns = Object.values(idx.yarnsById);
  const yarns = [];
  const exact = [];
  const typedNames = new Set();
  s.lines.forEach((l, i) => {
    if (l.mode !== 'typed') return;
    const name = titleCase(l.name);
    if (!name) blockers.push(`Name of the typed ${l.side} yarn`);
    if (!name) return;
    const key = name.toLowerCase().replace(/\s+/g, ' ');
    if (typedNames.has(key)) blockers.push(`Two typed yarns are both called "${name}"`);
    typedNames.add(key);
    const same = allYarns.find((y) => String(y.name || '').trim().toLowerCase().replace(/\s+/g, ' ') === key);
    if (same) { blockers.push(`"${name}" is already in the yarn master: tap Use it, or give another name`); exact.push({ i, line: l, yarn: same }); return; }
    const m = matchYarn(name, allYarns, l.side);
    // also any master yarn of the same count (the typed name may say little)
    const den = yarnDenier({ count: l.count, count_unit: l.unit === 'Ne' ? 'Ne' : 'D' }, idx);
    const byCount = den ? allYarns.filter((y) => !isTpm(y) && Math.abs((yarnDenier(y, idx) ?? -1) - den) < 0.01) : [];
    const hits = [];
    const seen = new Set();
    for (const o of m.options.filter((o) => o.tier <= 2)) { if (!seen.has(o.yarn.id)) { seen.add(o.yarn.id); hits.push({ yarn: o.yarn, why: o.why === 'same' ? 'same name' : o.why }); } }
    for (const y of byCount) if (!seen.has(y.id)) { seen.add(y.id); hits.push({ yarn: y, why: 'same count' }); }
    yarns.push({ i, line: l, hits: hits.slice(0, 6) });
  });
  const name = fabricBaseName(form.name, s.rs);
  const fabrics = Object.values(idx.fabricsById).map((f) => ({ ...f, name: f.base_name ?? f.name }));
  const names = name ? nameHits(name, s.rs, fabrics, true).map((h) => ({ fabric: idx.fabricsById[h.fabric.id], how: h.how })) : [];
  for (const h of names) {
    if (h.how === 'same' && Math.round(num(h.fabric.reed_space_in) ?? -1) === Math.round(num(s.rs) ?? -2) && (h.fabric.finish === 'RFD') === (s.finish === 'RFD')) blockers.push(`${h.fabric.name} is already in the master with this name and RS`);
  }
  const { lines } = calcInputs(s, idx);
  const mine = constructionOf({ reed_space_in: s.rs, ppi: s.pick }, lines);
  const cons = s.lines.every((l) => l.mode === 'master')
    ? Object.values(idx.fabricsById).map((f) => ({ fabric: f, how: constructionLike(mine, constructionOf(f, idx.linesByFabric[f.id] || [])) })).filter((h) => h.how !== 'no')
    : [];
  return { blockers: [...new Set(blockers)], yarns, exact, names, cons, calc: c };
}

// The rows of one push: new yarns (base yarns, rate dated today) and the fabric with its lines and units.
// opts: { name, weave, designNote, unitIds, savePrice, today }. Returns { yarns: [{ yarn, rate, rateDate }], fabric, lines, unitIds, warpJob? }.
export function pushPlan(s, idx, opts, newId) {
  const ids = {};
  const yarns = [];
  s.lines.forEach((l, i) => {
    if (l.mode !== 'typed') return;
    const id = newId('y');
    ids[i] = id;
    yarns.push({
      yarn: { id, name: titleCase(l.name), kind: 'base', base_yarn_id: '', material: '', form: '', count: num(l.count), count_unit: l.unit === 'Ne' ? 'Ne' : 'D', filaments: '', lustre: '', tpm: '', twist: '', tpm_delta: '', notes: 'Added from the Quick calculator' },
      rate: num(l.rate), rateDate: opts.today,
    });
  });
  const lines = s.lines.map((l, i) => ({ l, yarn_id: l.mode === 'typed' ? ids[i] : l.yarnId })).filter((x) => x.yarn_id).map(({ l, yarn_id }) => (
    l.side === 'warp' ? { side: 'warp', yarn_id, ends: num(l.ends) ?? '' } : { side: 'weft', yarn_id, parts: num(l.parts) ?? 1, pattern: '' }
  ));
  const rfd = s.finish === 'RFD';
  const price = opts.savePrice ? num(s.price) : null;
  const fabric = {
    name: fabricBaseName(opts.name, s.rs), weave: opts.weave, design_note: String(opts.designNote || '').trim(), end_use: '', reed: '',
    ppi: num(s.pick), reed_space_in: num(s.rs), greige_width_in: '',
    warp_shortage_pct: num(s.sw) ?? '', weft_shortage_pct: num(s.sf) ?? '',
    price: price ?? '', sale_date: price !== null ? opts.today : '', vatav_pct: num(s.vatav) ?? '',
    finish: rfd ? 'RFD' : 'Greige', rfd_shortage_pct: rfd ? num(s.rfdShort) ?? '' : '', processing_charge: rfd ? num(s.processing) ?? '' : '',
    brokering_pct: rfd ? num(s.brokering) ?? '' : '', transport_charge: rfd ? num(s.transport) ?? '' : '',
    loom_rpm: '', loom_rpm_dp: '', loom_eff_pct: '', notes: '',
  };
  const job = calcJob(s);
  return { yarns, fabric, lines, unitIds: opts.unitIds || [], ...(job ? { warpJob: { ...job, date: opts.today } } : {}) };
}
