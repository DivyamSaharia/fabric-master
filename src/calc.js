// Calculation engine. Pure functions over the table rows.
// Conventions (see the scope doc):
// - all counts worked in denier; Ne converted with D = 5315 / Ne
// - consumption per metre of greige fabric, shortage % included
// - cost per pick = Rs per metre per pick of PPI (conversion/m = k x PPI)
// - RFD: g = 1 / (1 - f) greige metres per RFD metre; price is per RFD metre
// - RFD finishing = processing x g + transportation (per RFD m) + brokering % of price
// - outside warping (1.48.0): a job charge per greige metre on top of raw material; greige cost = RM + warping,
//   RFD cost = (RM + warping) x g + finishing. rmCost itself stays yarn only.

export const NE_TO_DENIER = 5315;
const IN_PER_M = 39.37;
const MIN_PER_DAY = 1440;

export function num(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const n = parseFloat(String(v).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : null;
}

// Weft pick share of each weft line = parts ÷ sum of parts. A blank share counts as 1; 0 stays 0.
// One rule for the fabric page, exports and the Planner (1.26.2).
export function weftShares(weftLines) {
  const partsOf = (l) => num(l.parts) ?? 1;
  const total = weftLines.reduce((s, l) => s + partsOf(l), 0) || 1;
  return (l) => partsOf(l) / total;
}

const pct = (v) => (num(v) ?? 0) / 100;

// tempRates: { yarnId: rate } set on this device only (never in the Sheet); see yarnRate.
// tempPrices: { fabricId: price } temporary sale rates, also this device only; see fabricCalc.
// extra.tempDeltas: { tpmYarnId: delta } temporary TPM deltas; extra.tempRpms: { fabricId: { sp, dp } } temporary
// loom RPMs (single and double panna). Both this device only.
export function buildIndex(tables, tempRates, tempPrices, extra = {}) {
  const t = tables || {};
  const by = (rows) => Object.fromEntries((rows || []).map((r) => [r.id, r]));
  const group = (rows, key) => {
    const out = {};
    for (const r of rows || []) (out[r[key]] ||= []).push(r);
    return out;
  };
  const ratesByYarn = group(t.YarnRates, 'yarn_id');
  for (const k of Object.keys(ratesByYarn)) {
    // newest "Rate from" first; two rows on one date: the one saved last is in use (1.36.0)
    ratesByYarn[k].sort((a, b) => String(b.effective_date || '').localeCompare(String(a.effective_date || '')) || String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
  }
  const linesByFabric = group(t.FabricYarns, 'fabric_id');
  for (const k of Object.keys(linesByFabric)) {
    linesByFabric[k].sort((a, b) => (num(a.sort) ?? 0) - (num(b.sort) ?? 0));
  }
  // reeds (1.43.0): default first, then the saved order. The rows win over Fabrics.reed: a fabric with rows shows its
  // default row's text as .reed; reed_sheet keeps what the Sheet's reed cell holds (written back unchanged by a save
  // that does not touch reeds, so a disagreement stays visible until someone chooses).
  const reedsByFabric = group(t.FabricReeds || [], 'fabric_id');
  for (const k of Object.keys(reedsByFabric)) {
    reedsByFabric[k].sort((a, b) => Number(truthy(b.is_default)) - Number(truthy(a.is_default)) || (num(a.sort) ?? 0) - (num(b.sort) ?? 0) || (num(a.reed_count) ?? 0) - (num(b.reed_count) ?? 0));
  }
  const warpJobsByFabric = group(t.WarpJobs || [], 'fabric_id');
  for (const k of Object.keys(warpJobsByFabric)) warpJobsByFabric[k].sort(newestJob);
  const reedOf = (f) => {
    const rows = reedsByFabric[f.id];
    if (!rows || !rows.length) return f.reed;
    const epd = String(rows[0].ends_per_dent ?? '').trim();
    const c = num(rows[0].reed_count);
    if (c === null) return f.reed;
    const text = epd ? `${c}/${epd}` : String(c);
    // same reed as the Sheet's cell: keep the cell as it is (a number stays a number, so shared files do not change)
    return String(f.reed ?? '').trim() === text ? f.reed : text;
  };
  const photosByFabric = group(t.Photos, 'fabric_id');
  for (const k of Object.keys(photosByFabric)) {
    photosByFabric[k].sort((a, b) => (b.is_cover === true || b.is_cover === 'TRUE') - (a.is_cover === true || a.is_cover === 'TRUE') || String(a.created_at || '').localeCompare(String(b.created_at || '')));
  }
  return {
    tables: t,
    tempRates: tempRates || {},
    tempPrices: tempPrices || {},
    tempDeltas: (extra && extra.tempDeltas) || {},
    tempRpms: (extra && extra.tempRpms) || {},
    yarnsById: by(t.Yarns),
    unitsById: by(t.Units),
    // name shown everywhere = stored name + RS; base_name keeps the stored name
    fabricsById: by((t.Fabrics || []).map((f) => ({ ...f, base_name: f.name, name: fabricLabel(f), reed: reedOf(f), reed_sheet: f.reed ?? '' }))),
    ratesByYarn,
    linesByFabric,
    photosByFabric,
    assignmentsByFabric: group(t.Assignments, 'fabric_id'),
    beamsByFabric: group(t.FabricBeams || [], 'fabric_id'),
    saleRatesByFabric: group(t.SaleRates || [], 'fabric_id'),
    warpJobsByFabric,
    reedsByFabric,
    reedStockByUnit: group(t.ReedStock || [], 'unit_id'),
    assignmentsByUnit: group(t.Assignments, 'unit_id'),
    loomGroupsByUnit: group(t.LoomGroups, 'unit_id'),
    tfoTypesByUnit: group(t.TfoTypes, 'unit_id'),
    speedsByUnit: group(t.TfoSpeeds, 'unit_id'),
  };
}

// ---------- fabric names: stored without the RS, shown as name + RS (rounded) ----------
export const rsText = (rs) => String(Math.round(rs));

// Drops a trailing RS from a name ("Natural Crape 53" with RS 52.5 -> "Natural Crape").
export function stripRs(name, rs) {
  const n = String(name || '').trim();
  const r = num(rs);
  if (r === null) return n;
  const m = n.match(/^(.*?)\s*-?\s*(\d+(?:\.\d+)?)$/);
  return m && m[1] && (m[2] === rsText(r) || Number(m[2]) === Math.round(r)) ? m[1].trim() : n;
}

// Name + RS. Names already ending in their RS are not doubled; " (copy)" stays at the end.
// Finished (RFD) fabrics: name + RS + " (RFD)", e.g. "Gajji Silk 41 (RFD)". A stored "(RFD)" is moved to the end.
export function fabricLabel(fabric) {
  const name = String((fabric && fabric.name) || '').trim();
  const rfd = !!fabric && fabric.finish === 'RFD';
  const m = name.match(/^(.*?)((?: \(copy\))*)$/);
  let head = m[1];
  const tail = m[2];
  if (rfd) head = stripRfd(head);
  const suffix = rfd ? ' (RFD)' : '';
  const rs = num(fabric && fabric.reed_space_in);
  if (rs === null || stripRs(head, rs) !== head.trim()) return `${head}${suffix}${tail}`.trim();
  return `${head} ${rsText(rs)}${suffix}${tail}`.trim();
}

// Drops "(RFD)" from a name ("Organza Twill (RFD)" -> "Organza Twill").
export const stripRfd = (name) => String(name || '').replace(/\s*\(RFD\)\s*/gi, ' ').replace(/\s+/g, ' ').trim();

// The fabric row as stored: the shown name swapped back for the stored one.
export function baseFabric(fabric) {
  if (!fabric) return fabric;
  const { base_name, reed_sheet, ...rest } = fabric;
  return base_name === undefined ? rest : { ...rest, name: base_name };
}

export const isTpm = (yarn) => !!yarn && yarn.kind === 'tpm';

export function baseOf(yarn, idx) {
  return isTpm(yarn) ? idx.yarnsById[yarn.base_yarn_id] || null : null;
}

export function yarnDenier(yarn, idx) {
  if (!yarn) return null;
  const c = num(yarn.count);
  if (c && c > 0) return yarn.count_unit === 'Ne' ? NE_TO_DENIER / c : c;
  const base = baseOf(yarn, idx);
  return base ? yarnDenier(base, idx) : null;
}

export function yarnCountLabel(yarn, idx) {
  if (!yarn) return '';
  const c = num(yarn.count);
  if (c && c > 0) return yarn.count_unit === 'Ne' ? `${c}s` : `${c}D`;
  const base = baseOf(yarn, idx);
  return base ? yarnCountLabel(base, idx) : '';
}

// A TPM yarn's rate is its base yarn's rate plus a delta per kg. Blank delta = the default.
export const DEFAULT_TPM_DELTA = 50;
export function tpmDelta(yarn) {
  const d = num(yarn && yarn.tpm_delta);
  return d === null ? DEFAULT_TPM_DELTA : d;
}

// 1.45.0: a TPM yarn's name is built, never typed: "<base yarn name> <TPM> TPM <twist>", e.g. "80/48 BSY 1525 TPM S/Z".
// A blank TPM or twist is left out. Returns '' when the base yarn has no name.
export function tpmYarnName(baseName, tpm, twist) {
  const b = String(baseName ?? '').trim();
  if (!b) return '';
  const t = num(tpm);
  return [b, t !== null && t > 0 ? `${t} TPM` : '', String(twist ?? '').trim()].filter(Boolean).join(' ');
}

// Base yarn: latest rate on or before asOf (yyyy-mm-dd). TPM yarn: base yarn's rate + delta.
// picks: { baseYarnId: 'yyyy-mm-dd' } overrides asOf for that base yarn (the fabric page's rate pickers).
// TPM yarn (1.27.0): rate = base rate (its temporary rate, else master) + delta (its temporary delta, else master).
// A temporary TPM rate is typed as its two parts; there is no whole-rate override any more.
export function yarnRate(yarn, idx, asOf, picks) {
  if (!yarn) return null;
  if (isTpm(yarn)) {
    const base = baseOf(yarn, idx);
    const r = base ? yarnRate(base, idx, asOf, picks) : null;
    if (!r) return null;
    const md = tpmDelta(yarn);
    const td = tempDeltaOf(idx, yarn.id);
    const delta = td ?? md;
    const out = { rate: r.rate + delta, date: r.date, baseRate: r.rate, delta };
    if (!r.temp && td === null) return out;
    const mb = r.temp ? r.masterRate : r.rate;
    return { ...out, temp: true, tempBase: !!r.temp, tempDelta: td !== null, masterBaseRate: mb, masterDelta: md, masterRate: mb === null || mb === undefined ? null : mb + md };
  }
  // A temporary rate (device only, idx.tempRates) beats the dated rates until it is reset.
  const tmp = tempRateOf(idx, yarn.id);
  if (tmp !== null) {
    const m = yarnMasterRate(yarn, idx, asOf, picks);
    return { rate: tmp, date: '', temp: true, masterRate: m ? m.rate : null };
  }
  return yarnMasterRate(yarn, idx, asOf, picks);
}

// The temporary rate set on this device for a yarn (base or TPM), or null.
export function tempRateOf(idx, yarnId) {
  const v = idx && idx.tempRates ? num(idx.tempRates[yarnId]) : null;
  return v !== null && v > 0 ? v : null;
}

// The temporary delta set on this device for a TPM yarn, or null. Zero is allowed.
export function tempDeltaOf(idx, yarnId) {
  const v = idx && idx.tempDeltas ? num(idx.tempDeltas[yarnId]) : null;
  return v !== null && v >= 0 ? v : null;
}

// Temporary loom RPMs set on this device for a fabric: { sp, dp } (either may be null), or null when none.
export function tempRpmOf(idx, fabricId) {
  const v = idx && idx.tempRpms && fabricId ? idx.tempRpms[fabricId] : null;
  if (!v) return null;
  const sp = num(v.sp), dp = num(v.dp);
  const out = { sp: sp !== null && sp > 0 ? sp : null, dp: dp !== null && dp > 0 ? dp : null };
  return out.sp === null && out.dp === null ? null : out;
}

// The temporary sale rate set on this device for a fabric, or null.
export function tempPriceOf(idx, fabricId) {
  const v = idx && idx.tempPrices && fabricId ? num(idx.tempPrices[fabricId]) : null;
  return v !== null && v > 0 ? v : null;
}

// Master (sheet) rate of a base yarn, ignoring any temporary rate.
function yarnMasterRate(yarn, idx, asOf, picks) {
  const on = (picks && picks[yarn.id]) || asOf;
  const rates = (idx.ratesByYarn[yarn.id] || []).filter((r) => num(r.rate) !== null && (!on || String(r.effective_date || '').slice(0, 10) <= on));
  if (rates.length) return { rate: num(rates[0].rate), date: rates[0].effective_date || '' };
  return null;
}

// ---------- outside warping (1.48.0) ----------
// WarpJobs rows of a fabric, newest date first; two on one date: the one saved last first.
function newestJob(a, b) {
  return String(b.effective_date || '').slice(0, 10).localeCompare(String(a.effective_date || '').slice(0, 10)) || String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
}
export const WARP_BASES = ['kg', 'metre', 'in-house'];
// A row that can be used: a charge (kg or metre) with a rate above zero, or "in-house".
export const warpJobOk = (r) => !!r && (r.basis === 'in-house' || ((r.basis === 'kg' || r.basis === 'metre') && (num(r.rate) ?? 0) > 0));

// The row in use on a date (asOf 'yyyy-mm-dd'; blank = now), or null when the fabric has none by then.
export function warpJobRow(fabricId, idx, asOf) {
  const rows = ((idx && idx.warpJobsByFabric) || {})[fabricId] || [];
  return rows.find((r) => warpJobOk(r) && (!asOf || String(r.effective_date || '').slice(0, 10) <= asOf)) || null;
}

// The outside warping charge that applies: { basis: 'kg' | 'metre', rate, date }, or null when warped in-house.
// idx.tryWarpJobs: { fabricId: { basis, rate } | null } stands in for the rows (editor preview, calculator, what-ifs);
// it is never stored.
export function warpJobOf(fabricId, idx, asOf) {
  const t = idx && idx.tryWarpJobs;
  const r = t && Object.prototype.hasOwnProperty.call(t, fabricId) ? t[fabricId] : warpJobRow(fabricId, idx, asOf);
  if (!r || !warpJobOk(r) || r.basis === 'in-house') return null;
  return { basis: r.basis, rate: num(r.rate), date: String(r.effective_date || '').slice(0, 10) };
}
export const warpJobText = (j) => (!j || j.basis === 'in-house' ? 'In-house' : `₹${num(j.rate).toLocaleString('en-IN', { minimumFractionDigits: num(j.rate) % 1 ? 2 : 0, maximumFractionDigits: 3 })}${j.basis === 'kg' ? '/kg of warp' : '/greige m'}`);

// ---------- yarn rate review (1.36.0) ----------
// A base yarn's master rate needs review when nobody has entered or checked it for more than `days` days.
// Checked date = the later of the rate's "Rate from" date and its reviewed_on. Days are calendar days.
// Temporary rates are never looked at. A TPM yarn follows its base yarn.

export const REVIEW_DAYS_DEFAULT = 30;
const DAY_RE = /^\d{4}-\d\d-\d\d$/;
const dayOf = (v) => {
  const d = String(v ?? '').slice(0, 10);
  return DAY_RE.test(d) ? d : '';
};
export function daysBetween(from, to) {
  const ms = (d) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
  return Math.round((ms(to) - ms(from)) / 86400000);
}
export function reviewDays(meta) {
  const n = num(meta && meta.reviewDays);
  return n !== null && n >= 1 ? Math.round(n) : REVIEW_DAYS_DEFAULT;
}

// The master rate row in use for a base yarn: the first row with a rate (rates are sorted newest first).
export function masterRateRow(yarnId, idx) {
  return (idx.ratesByYarn[yarnId] || []).find((r) => num(r.rate) !== null) || null;
}

// status: 'ok' | 'old' (not checked for more than `days`) | 'nodate' | 'future' | 'norate'.
// Returns { status, needs, yarn, base, tpm, row, rateFrom, checked, days }; for a TPM yarn, its base yarn's status.
export function rateReview(yarn, idx, today, days = REVIEW_DAYS_DEFAULT) {
  if (!yarn) return null;
  if (isTpm(yarn)) {
    const base = baseOf(yarn, idx);
    if (!base) return { status: 'norate', needs: false, yarn, base: null, tpm: true, row: null, rateFrom: '', checked: '', days: null };
    return { ...rateReview(base, idx, today, days), yarn, base, tpm: true };
  }
  const row = masterRateRow(yarn.id, idx);
  const out = { yarn, base: yarn, tpm: false, row, rateFrom: '', checked: '', days: null };
  if (!row) return { ...out, status: 'norate', needs: false };
  const rateFrom = dayOf(row.effective_date);
  const rev = dayOf(row.reviewed_on);
  out.rateFrom = rateFrom;
  if (rateFrom && rateFrom > today) return { ...out, status: 'future', needs: true };
  const checked = rateFrom && rev ? (rev > rateFrom ? rev : rateFrom) : rateFrom || rev;
  if (!checked) return { ...out, status: 'nodate', needs: true };
  const d = Math.max(0, daysBetween(checked, today));
  const old = d > days;
  return { ...out, checked, days: d, status: old ? 'old' : 'ok', needs: old };
}

// Base yarns of a fabric (direct or through its TPM yarns) whose rate needs review, one entry per base yarn.
export function fabricReview(calc, idx, today, days = REVIEW_DAYS_DEFAULT) {
  const out = [];
  const seen = new Set();
  for (const x of [...(calc.warp || []), ...(calc.weft || [])]) {
    if (!x.yarn) continue;
    const r = rateReview(x.yarn, idx, today, days);
    if (!r || !r.needs || !r.base || seen.has(r.base.id)) continue;
    seen.add(r.base.id);
    out.push(r);
  }
  return out;
}

// "not checked for 43 days" / "no date" / "future date"
export function reviewText(r) {
  if (!r) return '';
  if (r.status === 'future') return 'future date';
  if (r.status === 'nodate') return 'no date';
  return `not checked for ${r.days} ${r.days === 1 ? 'day' : 'days'}`;
}

export const TFO_CLASSES = ['Non-TPM', 'Warp TPM', 'Weft TPM', 'TPM × TPM'];

export function fabricCalc(fabric, idx, asOf, picks) {
  const missing = [];
  const ppi = num(fabric.ppi);
  const rs = num(fabric.reed_space_in);
  // 1.46.0: greige width is no longer used (his call: only the on-loom reed space matters). The Sheet column stays as it is.
  const width = null;
  const sw = pct(fabric.warp_shortage_pct);
  const sf = pct(fabric.weft_shortage_pct);
  if (!ppi) missing.push('pick');
  if (!rs) missing.push('reed space');
  if (num(fabric.warp_shortage_pct) === null) missing.push('warp shortage');
  if (num(fabric.weft_shortage_pct) === null) missing.push('weft shortage');

  const lines = idx.linesByFabric[fabric.id] || [];
  const warpLines = lines.filter((l) => l.side === 'warp');
  const weftLines = lines.filter((l) => l.side === 'weft');
  if (!warpLines.length) missing.push('warp yarn');
  if (!weftLines.length) missing.push('weft yarn');

  const lineCost = (yarn, gpm) => {
    const r = yarnRate(yarn, idx, asOf, picks);
    return { rate: r ? r.rate : null, temp: !!(r && r.temp), costPerM: r && gpm !== null ? (gpm / 1000) * r.rate : null };
  };

  const warp = warpLines.map((line) => {
    const yarn = idx.yarnsById[line.yarn_id] || null;
    const denier = yarnDenier(yarn, idx);
    const ends = num(line.ends);
    const gpm = denier && ends ? (ends * denier / 9000) * (1 + sw) : null;
    return { line, yarn, denier, ends, gpm, kgPer100: gpm === null ? null : gpm / 10, ...lineCost(yarn, gpm) };
  });

  const shareOf = weftShares(weftLines);
  const weft = weftLines.map((line) => {
    const yarn = idx.yarnsById[line.yarn_id] || null;
    const denier = yarnDenier(yarn, idx);
    const share = shareOf(line);
    const gpm = denier && ppi && rs ? (ppi * rs * share * denier / 9000) * (1 + sf) : null;
    return { line, yarn, denier, share, gpm, kgPer100: gpm === null ? null : gpm / 10, ...lineCost(yarn, gpm) };
  });

  const sum = (arr, k) => (arr.length && arr.every((x) => x[k] !== null) ? arr.reduce((s, x) => s + x[k], 0) : null);
  const totalEnds = warp.length && warp.every((w) => w.ends) ? warp.reduce((s, w) => s + w.ends, 0) : null;
  const warpGpm = sum(warp, 'gpm');
  const weftGpm = sum(weft, 'gpm');
  const totalGpm = warpGpm !== null && weftGpm !== null ? warpGpm + weftGpm : null;
  // GSM on reed space everywhere (1.46.0), shown as "GSM (on reed space)". gsmReed stays null (it was the old fallback).
  const gsm = totalGpm !== null && rs ? totalGpm / (rs * 0.0254) : null;
  const gsmReed = null;
  const rmCost = totalGpm !== null ? sum([...warp, ...weft], 'costPerM') : null;
  if (totalGpm !== null && rmCost === null) missing.push('yarn rate');
  // Outside warping: the charge in use on asOf (picks move yarn rates only). Per greige metre, on the whole warp.
  const warpJob = warpJobOf(fabric.id, idx, asOf);
  const warpJobPerM = !warpJob ? 0 : warpJob.basis === 'metre' ? warpJob.rate : warpGpm !== null ? (warpGpm / 1000) * warpJob.rate : null;
  const greigeCost = rmCost !== null && warpJobPerM !== null ? rmCost + warpJobPerM : null;

  const warpTpm = warp.some((w) => isTpm(w.yarn));
  const weftTpm = weft.some((w) => isTpm(w.yarn));
  const tfoClass = warpTpm && weftTpm ? 'TPM × TPM' : warpTpm ? 'Warp TPM' : weftTpm ? 'Weft TPM' : 'Non-TPM';
  const tpmLines = [...warp, ...weft].filter((x) => isTpm(x.yarn));
  const tpmValues = tpmLines.map((x) => num(x.yarn.tpm)).filter((v) => v !== null);

  const finish = fabric.finish === 'RFD' ? 'RFD' : 'Greige';
  // A temporary sale rate (device only, idx.tempPrices) beats the fabric's selling price until it is reset.
  const masterPrice = num(fabric.price);
  const tempPrice = tempPriceOf(idx, fabric.id);
  const price = tempPrice ?? masterPrice;
  if (price === null) missing.push('selling price');
  let g = 1;
  let finishingCost = 0;
  let rfdCost = null;
  let transport = null;
  if (finish === 'RFD') {
    const f = pct(fabric.rfd_shortage_pct);
    if (num(fabric.rfd_shortage_pct) === null) missing.push('RFD shortage');
    g = f < 1 ? 1 / (1 - f) : null;
    const c = num(fabric.processing_charge) ?? 0;
    const b = pct(fabric.brokering_pct);
    // Transportation: Rs per RFD metre, added as is (not grossed up by shrinkage).
    transport = num(fabric.transport_charge) ?? 0;
    finishingCost = g !== null && price !== null ? c * g + transport + b * price : null;
    rfdCost = greigeCost !== null && finishingCost !== null ? greigeCost * g + finishingCost : null;
  }
  const rmPerSaleM = rmCost !== null && g !== null ? rmCost * g : null;
  const warpJobPerSaleM = warpJobPerM !== null && g !== null ? warpJobPerM * g : null;
  const costPerSaleM = finish === 'RFD' ? rfdCost : greigeCost;
  const realisationPerM = price !== null && costPerSaleM !== null ? price - costPerSaleM : null;
  const picksPerSaleM = ppi && g !== null ? ppi * g : null;
  const realisationPerPick = realisationPerM !== null && picksPerSaleM ? realisationPerM / picksPerSaleM : null;
  // VATAV: discount off the selling price. Blank = none. Brokering stays on the full price.
  const vatavPct = num(fabric.vatav_pct) ?? 0;
  const vatavAmount = price !== null ? price * (vatavPct / 100) : null;
  const netPrice = price !== null ? price - vatavAmount : null;
  const realisationNetPerM = realisationPerM !== null ? realisationPerM - vatavAmount : null;
  const realisationNetPerPick = realisationNetPerM !== null && picksPerSaleM ? realisationNetPerM / picksPerSaleM : null;
  const warpJobPerPick = warpJobPerSaleM !== null && picksPerSaleM ? warpJobPerSaleM / picksPerSaleM : null;

  // Loom RPM: a temporary one (this device only) beats the master's. The Planner keeps its own RPM rule.
  const tRpm = tempRpmOf(idx, fabric.id);
  const masterRpmSp = num(fabric.loom_rpm), masterRpmDp = num(fabric.loom_rpm_dp);
  const rpmTempSp = !!(tRpm && tRpm.sp !== null), rpmTempDp = !!(tRpm && tRpm.dp !== null);
  const rpmSp = rpmTempSp ? tRpm.sp : masterRpmSp;
  const rpmDp = rpmTempDp ? tRpm.dp : masterRpmDp;
  const loomRpm = rpmSp;
  const loomEff = num(fabric.loom_eff_pct);
  const loomMPerDay = loomRpm && loomEff && ppi ? (loomRpm * MIN_PER_DAY * (loomEff / 100)) / (ppi * IN_PER_M) : null;

  return {
    ppi, rs, width, sw, sf, warp, weft, totalEnds, warpGpm, weftGpm, totalGpm,
    kgPer100: totalGpm === null ? null : totalGpm / 10, gsm, gsmReed, rmCost,
    tfoClass, tpmLines, tpmMin: tpmValues.length ? Math.min(...tpmValues) : null, tpmMax: tpmValues.length ? Math.max(...tpmValues) : null,
    finish, price, priceTemp: tempPrice !== null, masterPrice, g, finishingCost: finish === 'RFD' ? finishingCost : null, transport, rfdCost, rmPerSaleM,
    realisationPerM, realisationPerPick, vatavPct, vatavAmount, netPrice, realisationNetPerM, realisationNetPerPick,
    picksPerSaleM, loomMPerDay, missing,
    warpJob, warpJobPerM, warpJobPerSaleM, warpJobPerPick, greigeCost, costPerSaleM,
    fabricId: fabric.id, rpmSp, rpmDp, rpmTempSp, rpmTempDp, rpmTemp: rpmTempSp || rpmTempDp, masterRpmSp, masterRpmDp,
  };
}

// Selling price at which realisation with VATAV per pick equals target (₹ per pick; 0 = no realisation).
// Brokering (RFD) and VATAV are % of the price, so: price = (fixed cost + target × picks) / (1 − VATAV − brokering).
export function priceForPick(calc, fabric, target = 0) {
  if (!calc || calc.picksPerSaleM === null || calc.picksPerSaleM === undefined) return null;
  const v = (calc.vatavPct || 0) / 100;
  let fixed;
  let b = 0;
  // outside warping is part of the cost, per sale metre
  const wj = calc.warpJob ? calc.warpJobPerSaleM : 0;
  if (wj === null) return null;
  if (calc.finish === 'RFD') {
    if (calc.rmPerSaleM === null || calc.g === null) return null;
    b = pct(fabric.brokering_pct);
    fixed = calc.rmPerSaleM + wj + (num(fabric.processing_charge) ?? 0) * calc.g + (calc.transport ?? 0);
  } else {
    if (calc.rmCost === null) return null;
    fixed = calc.rmCost + wj;
  }
  const d = 1 - v - b;
  return d > 0 ? (fixed + (target || 0) * calc.picksPerSaleM) / d : null;
}

// Profit per pick at a unit, on realisation after VATAV.
export function unitProfit(calc, unit) {
  const k = num(unit && unit.cost_per_pick);
  if (k === null || calc.realisationNetPerPick === null) return { costPerPick: k, profitPerPick: null, profitPerM: null };
  const profitPerPick = calc.realisationNetPerPick - k;
  return { costPerPick: k, profitPerPick, profitPerM: calc.picksPerSaleM ? profitPerPick * calc.picksPerSaleM : null };
}

// kg per spindle per day. The RPM entered is already multiplied by 2 (two turns per spindle revolution),
// so it is not doubled here.
export function tfoOutput(rpm, tpm, effPct, denier) {
  const r = num(rpm), t = num(tpm), e = num(effPct), d = num(denier);
  if (!r || !t || !e || !d) return null;
  return (r / t) * MIN_PER_DAY * (e / 100) * (d / 9000000);
}

// TFO efficiency for a speed: the speed's own, else its TFO type's, else the unit's default.
export function tfoEff(speed, type, unit) {
  return num(speed && speed.efficiency) ?? num(type && type.efficiency) ?? num(unit && unit.tfo_default_eff);
}

export const truthy = (v) => v === true || v === 'TRUE' || v === 'true' || v === 1;

// Looms this wide or wider run at the fabric's loom_rpm_dp (the 280 cm RPM), single or double panna.
// Same cut-off as the Planner (planner.js WIDE_LOOM_CM).
export const WIDE_LOOM_CM = 250;
const fmtCm = (w) => String(Math.round(w));

// Loom output per day for single (panna 1) or double (panna 2) panna, at the unit's loom efficiency.
// With a loom width (cm): a wide loom (≥ 250 cm) uses loom_rpm_dp, a narrower one loom_rpm, whatever the panna.
// With no width (unit cards, Basic share, spindle profitability): single panna uses loom_rpm, double loom_rpm_dp.
// Double panna weaves two widths; single panna output is not doubled.
export function loomPerDay(calc, fabric, unit, panna = 1, widthCm = null) {
  const w = num(widthCm);
  const wide = w !== null ? w >= WIDE_LOOM_CM : panna === 2;
  // A temporary RPM on this fabric (carried by its calc, this device only) beats the fabric's master RPM.
  const own = !!calc && (!fabric || calc.fabricId === fabric.id);
  const rpmTemp = own && !!(wide ? calc.rpmTempDp : calc.rpmTempSp);
  const rpm = rpmTemp ? (wide ? calc.rpmDp : calc.rpmSp) : num(wide ? fabric && fabric.loom_rpm_dp : fabric && fabric.loom_rpm);
  const eff = num(unit && unit.loom_eff_pct);
  const mPerDay = rpm && eff && calc.ppi ? ((rpm * MIN_PER_DAY * (eff / 100)) / (calc.ppi * IN_PER_M)) * panna : null;
  return {
    rpm,
    rpmTemp,
    // which fabric RPM this loom uses (1.39.0: the "Set … RPM" links open that box in Edit)
    rpmField: wide ? 'loom_rpm_dp' : 'loom_rpm',
    eff,
    mPerDay,
    warpKg: mPerDay !== null && calc.warpGpm !== null ? (mPerDay * calc.warpGpm) / 1000 : null,
    weftKg: mPerDay !== null && calc.weftGpm !== null ? (mPerDay * calc.weftGpm) / 1000 : null,
    reason: mPerDay !== null ? null : rpm ? (eff ? 'Set the pick on the fabric' : 'Set loom efficiency on the unit') : w !== null && wide && panna === 1 ? `Set double panna RPM on the fabric (used on ${fmtCm(w)} cm looms)` : `Set ${wide ? 'double' : 'single'} panna RPM on the fabric`,
  };
}

export function unitHasTfo(calc, unit, idx) {
  return !!(calc.tpmLines.length && unit && truthy(unit.has_tfo) && (idx.tfoTypesByUnit[unit.id] || []).length);
}

// Spindles per loom for every TFO type of the unit, for one panna. Sums over the fabric's TPM yarn lines.
export function spindlesForUnit(calc, fabric, unit, idx, panna = 1) {
  if (!unit || !truthy(unit.has_tfo) || !calc.tpmLines.length) return [];
  const loom = loomPerDay(calc, fabric, unit, panna === 2 ? 2 : 1);
  const types = idx.tfoTypesByUnit[unit.id] || [];
  const speeds = idx.speedsByUnit[unit.id] || [];
  return types.map((type) => {
    const perYarn = calc.tpmLines.map((x) => {
      const sp = speeds.find((s) => s.tfo_type_id === type.id && s.yarn_id === x.yarn.id);
      const eff = sp ? tfoEff(sp, type, unit) : null;
      const q = sp ? tfoOutput(sp.rpm, x.yarn.tpm, eff, x.denier) : null;
      const kgPerDay = loom.mPerDay !== null && x.gpm !== null ? (loom.mPerDay * x.gpm) / 1000 : null;
      return { yarn: x.yarn, side: x.line.side, speed: sp || null, q, kgPerDay, spindles: q && kgPerDay !== null ? kgPerDay / q : null };
    });
    const complete = perYarn.every((p) => p.spindles !== null);
    const reason = loom.mPerDay === null ? loom.reason : perYarn.some((p) => !p.speed) ? 'No speed set for this TFO type' : complete ? null : 'Speed incomplete';
    return { type, perYarn, total: complete ? perYarn.reduce((s, p) => s + p.spindles, 0) : null, reason, rpmField: loom.rpm ? null : loom.rpmField };
  });
}

// TFO type used for spindle realisation: the old machines (name contains "old"),
// else the type with the most machines, else the first one.
export function refTfoType(types) {
  if (!types || !types.length) return null;
  const old = types.find((t) => /\bold\b/i.test(String(t.name || '')));
  if (old) return old;
  return types.slice().sort((a, b) => (num(b.machines) ?? -1) - (num(a.machines) ?? -1))[0];
}

// Spindle profitability at one unit: profit per pick (realisation with VATAV − the unit's cost per pick)
// ÷ spindles a single-panna loom needs per day for its TPM warp and weft, on the unit's reference TFO type.
// Null for fabrics with no TPM yarn. Profit can be negative.
export function spindleProfit(calc, fabric, unit, idx) {
  if (!calc.tpmLines.length || !unit) return null;
  if (!unitHasTfo(calc, unit, idx)) return { value: null, spindles: null, unit, type: null, reason: 'No TFO division in this unit' };
  const type = refTfoType(idx.tfoTypesByUnit[unit.id] || []);
  const s = spindlesForUnit(calc, fabric, unit, idx, 1).find((x) => x.type.id === type.id);
  const spindles = s ? s.total : null;
  const noSpeed = s ? s.perYarn.filter((p) => !p.speed) : [];
  const missingSpeed = [...new Set(noSpeed.map((p) => p.yarn.name))];
  const profit = unitProfit(calc, unit).profitPerPick;
  let reason = null;
  if (spindles === null) reason = missingSpeed.length ? `No TFO speed for ${missingSpeed.join(', ')}` : (s && s.reason) || 'Spindles not available';
  else if (profit === null) reason = num(unit.cost_per_pick) === null ? 'Set cost per pick on the unit' : 'Realisation not available';
  const value = spindles && profit !== null ? profit / spindles : null;
  // what a "Set …" link fixes (1.39.0): a missing TFO speed (yarn on this type) or a missing loom RPM
  const fix = spindles !== null ? null : noSpeed.length ? { speedYarn: noSpeed[0].yarn.id, speedType: type.id } : s && s.rpmField ? { rpmField: s.rpmField } : null;
  return { value, spindles, unit, type, reason, fix };
}

// ---------- rate pickers ----------
// The yarns whose rate list sets this fabric's cost: each base yarn used (a TPM yarn's rate comes from its base),
// with its dated rates, newest first.
export function rateSources(calc, idx) {
  const out = [];
  for (const x of [...calc.warp, ...calc.weft]) {
    const src = isTpm(x.yarn) ? baseOf(x.yarn, idx) : x.yarn;
    if (!src) continue;
    let s = out.find((o) => o.yarn.id === src.id);
    if (!s) {
      const rates = (idx.ratesByYarn[src.id] || []).filter((r) => num(r.rate) !== null && r.effective_date);
      const dates = [];
      for (const r of rates) if (!dates.some((d) => d.date === String(r.effective_date).slice(0, 10))) dates.push({ date: String(r.effective_date).slice(0, 10), rate: num(r.rate) });
      out.push((s = { yarn: src, dates, usedBy: [], tpm: [], temp: tempRateOf(idx, src.id) }));
    }
    if (x.yarn && !s.usedBy.some((y) => y.id === x.yarn.id)) s.usedBy.push(x.yarn);
    // TPM yarns on this base: each can carry its own temporary delta
    if (isTpm(x.yarn) && !s.tpm.some((t) => t.yarn.id === x.yarn.id)) s.tpm.push({ yarn: x.yarn, delta: tpmDelta(x.yarn), tempDelta: tempDeltaOf(idx, x.yarn.id) });
  }
  return out;
}

// ---------- production per loom ----------
// Panna a loom group can weave: double when two reed spaces fit its reed width (+0.5″), else single;
// null when even one does not fit. Reed width is in cm.
export function groupPanna(rs, group) {
  const w = num(group && group.reed_width_cm);
  const r = num(rs);
  if (!w || !r) return null;
  const inches = w / 2.54 + 0.5;
  return r * 2 <= inches ? 2 : r <= inches ? 1 : null;
}

// Yarn-wise consumption: kg a loom uses per day of each warp and weft yarn (shortage included) at the given
// metres per day. A yarn used twice on the same side is one line. Null kg while a yarn has no g/m.
export function yarnConsumption(calc, mPerDay, looms = null) {
  const out = [];
  for (const [side, lines] of [['warp', calc.warp], ['weft', calc.weft]]) {
    for (const x of lines) {
      if (!x.yarn) continue;
      const kg = mPerDay !== null && mPerDay !== undefined && x.gpm !== null ? (mPerDay * x.gpm) / 1000 : null;
      const hit = out.find((o) => o.side === side && o.yarn.id === x.yarn.id);
      if (hit) {
        hit.kg = hit.kg === null || kg === null ? null : hit.kg + kg;
        continue;
      }
      out.push({ side, yarn: x.yarn, kg });
    }
  }
  return out.map((o) => ({ ...o, allKg: o.kg !== null && looms ? o.kg * looms : null }));
}

// Loom groups of a unit the fabric can run on (a dobby fabric needs a dobby group), with metres and
// warp/weft kg per loom per day at the panna that fits, and the same for all looms of the group.
export function productionForUnit(calc, fabric, unit, idx) {
  const dobbyOnly = String((fabric && fabric.weave) || '').toLowerCase() === 'dobby';
  return (idx.loomGroupsByUnit[unit.id] || [])
    .filter((g) => !dobbyOnly || String(g.shedding || '').toLowerCase() === 'dobby')
    .slice()
    .sort((a, b) => (num(a.reed_width_cm) ?? 0) - (num(b.reed_width_cm) ?? 0) || String(a.shedding || '').localeCompare(String(b.shedding || '')))
    .map((group) => {
      const panna = groupPanna(calc.rs, group);
      const looms = num(group.looms);
      if (!panna) return { group, panna: null, looms, loom: null, reason: calc.rs ? 'Reed space wider than this loom' : 'Set the reed space on the fabric' };
      const loom = loomPerDay(calc, fabric, unit, panna, num(group.reed_width_cm));
      const all = (v) => (v !== null && looms ? v * looms : null);
      return { group, panna, looms, loom, total: { mPerDay: all(loom.mPerDay), warpKg: all(loom.warpKg), weftKg: all(loom.weftKg) }, yarns: yarnConsumption(calc, loom.mPerDay, looms), reason: loom.reason };
    });
}

// Loom realisation: what one loom earns in a day, in ₹ = realisation per pick (with VATAV) × metres a loom
// makes per day × PPI. "Per pick" here is ₹ per metre per pick of PPI (the cost-per-pick convention), so
// per pick × PPI is ₹ per greige metre and no inch-to-metre factor is needed. Null while any input is missing.
export function loomRealisation(calc, loom) {
  if (!loom || loom.mPerDay === null || loom.mPerDay === undefined) return null;
  if (calc.realisationNetPerPick === null || !calc.ppi) return null;
  return calc.realisationNetPerPick * loom.mPerDay * calc.ppi;
}

// One entry per loom width of the unit the fabric can run on (a plain and a dobby group of a width share it):
// the loom's figures at the panna that width weaves, and its loom realisation per day.
export function loomRealisationForUnit(calc, fabric, unit, idx) {
  const out = [];
  if (!unit) return out;
  for (const g of productionForUnit(calc, fabric, unit, idx)) {
    const width = num(g.group.reed_width_cm);
    if (out.some((o) => o.width === width)) continue;
    const loom = g.loom || null;
    const value = loomRealisation(calc, loom);
    let reason = null;
    if (value === null) reason = g.loom ? (g.loom.mPerDay === null ? g.loom.reason : calc.realisationNetPerPick === null ? 'Realisation not available' : 'Set the pick on the fabric') : g.reason;
    out.push({ width, panna: g.panna, loom, value, reason });
  }
  return out;
}

// ---------- TFO output per side ----------
// kg one side of a machine makes per day, for each TPM yarn of the fabric, on every TFO type of the unit.
// RPM is used as stored (already ×2). Efficiency: the speed's own, else the type's, else the unit default.
export function tfoPerSide(calc, unit, idx) {
  if (!unit || !truthy(unit.has_tfo) || !calc.tpmLines.length) return [];
  const speeds = idx.speedsByUnit[unit.id] || [];
  return (idx.tfoTypesByUnit[unit.id] || []).map((type) => {
    const perSide = num(type.spindles_per_side) ?? 252;
    const yarns = [];
    for (const x of calc.tpmLines) {
      let y = yarns.find((o) => o.yarn.id === x.yarn.id);
      if (y) {
        if (!y.sides.includes(x.line.side)) y.sides.push(x.line.side);
        continue;
      }
      const sp = speeds.find((s) => s.tfo_type_id === type.id && s.yarn_id === x.yarn.id) || null;
      const eff = sp ? tfoEff(sp, type, unit) : tfoEff(null, type, unit);
      const q = sp ? tfoOutput(sp.rpm, x.yarn.tpm, eff, x.denier) : null;
      yarns.push({ yarn: x.yarn, sides: [x.line.side], speed: sp, rpm: sp ? num(sp.rpm) : null, eff, kgPerSide: q !== null ? q * perSide : null, reason: sp ? (q === null ? 'Speed or TPM incomplete' : null) : 'No TFO speed set' });
    }
    const effs = [...new Set(yarns.map((y) => y.eff).filter((e) => e !== null))];
    return { type, perSide, yarns, eff: effs.length === 1 ? effs[0] : null };
  });
}

// Spindle requirement (1.40.0, fabric page): for one unit with TFO, one row per loom width of a make (a dobby and a plain
// group of the same make and width are one row; their looms add up), and for every TFO type of the unit the spindles one
// loom needs for its warp TPM yarns and for its weft TPM yarns, each worked out on its own (no total).
// A cell's spindles = the kg of that side's TPM yarn(s) one loom uses per day (shortage included) ÷ kg one spindle twists
// per day on that TFO type (kgPerSide ÷ spindles per side; the RPM is stored already × 2). Cell states:
//   none (no TPM yarn on that side) · value · speed (a TPM yarn has no speed, or an incomplete one, on this type; fix = speedYarn)
//   · blank (the kg is unknown: no yarn weight). A row with no loom RPM has noRpm = rpmField and no cells.
export function spindleRequirement(calc, fabric, unit, idx) {
  if (!unitHasTfo(calc, unit, idx)) return null;
  const tiles = tfoPerSide(calc, unit, idx);
  const rows = [];
  for (const g of productionForUnit(calc, fabric, unit, idx)) {
    const width = num(g.group.reed_width_cm);
    const make = String(g.group.make || '').trim();
    let row = rows.find((r) => r.width === width && r.make === make);
    if (!row) {
      row = { make, width, sheddings: [], looms: null, panna: g.panna, loom: g.loom, noRpm: false, cells: [] };
      rows.push(row);
    }
    const sh = String(g.group.shedding || '').trim();
    if (sh && !row.sheddings.includes(sh)) row.sheddings.push(sh);
    if (g.looms !== null) row.looms = (row.looms || 0) + g.looms;
  }
  for (const row of rows) {
    const loom = row.loom;
    if (!row.panna || !loom) { row.noRpm = false; row.reason = 'Reed space wider than this loom'; continue; }
    if (!loom.rpm) { row.noRpm = loom.rpmField; row.reason = loom.reason; continue; }
    row.cells = tiles.map((tile) => {
      const side = (name) => {
        const lines = calc.tpmLines.filter((x) => x.line.side === name);
        if (!lines.length) return { state: 'none', value: null };
        let total = 0, fix = null, blank = false;
        for (const x of lines) {
          const y = tile.yarns.find((o) => o.yarn.id === x.yarn.id);
          if (!y || y.kgPerSide === null) { if (!fix) fix = x.yarn.id; continue; }
          const q = y.kgPerSide / tile.perSide;
          const kg = loom.mPerDay !== null && x.gpm !== null ? (loom.mPerDay * x.gpm) / 1000 : null;
          if (kg === null || !q) { blank = true; continue; }
          total += kg / q;
        }
        if (fix) return { state: 'speed', value: null, speedYarn: fix };
        if (blank) return { state: 'blank', value: null };
        return { state: 'value', value: total };
      };
      return { type: tile.type, warp: side('warp'), weft: side('weft') };
    });
  }
  // 1.40.1: perSide is the one figure every TFO type of the unit shares; null when the types differ (each tile keeps its own).
  const perSides = [...new Set(tiles.map((t) => t.perSide))];
  return { unit, tiles, rows, perSide: perSides.length === 1 ? perSides[0] : perSides.length ? null : 252, warpYarns: calc.tpmLines.filter((x) => x.line.side === 'warp').map((x) => x.yarn.name), weftYarns: calc.tpmLines.filter((x) => x.line.side !== 'warp').map((x) => x.yarn.name) };
}

// ---------- Compare (1.41.0) ----------
// Loom widths of a unit for the Compare screen: one per make × width (a dobby and a plain group of a width are one),
// narrowest first. key = "<width>" when only one make has that width, else "<width>-<make>".
export function compareWidths(unit, idx) {
  const out = [];
  for (const g of (idx.loomGroupsByUnit[(unit && unit.id) || ''] || [])) {
    const width = num(g.reed_width_cm);
    const make = String(g.make || '').trim();
    if (width === null) continue;
    let w = out.find((o) => o.width === width && o.make.toLowerCase() === make.toLowerCase());
    if (!w) out.push((w = { width, make, sheddings: [], looms: null }));
    const sh = String(g.shedding || '').trim();
    if (sh && !w.sheddings.includes(sh)) w.sheddings.push(sh);
    if (num(g.looms) !== null) w.looms = (w.looms || 0) + num(g.looms);
  }
  out.sort((a, b) => a.width - b.width || a.make.localeCompare(b.make));
  for (const w of out) w.key = out.filter((o) => o.width === w.width).length > 1 ? `${fmtCm(w.width)}-${w.make}` : fmtCm(w.width);
  return out;
}

// Realisation per kg of the fabric's TPM yarn (warp and weft TPM yarns together, shortage included):
// realisation with VATAV per greige metre (per pick × PPI, as in loomRealisation) ÷ kg of TPM yarn in a greige metre.
// It does not depend on the loom: metres per day cancel out. Null with no TPM yarn, no realisation or a yarn weight missing.
export function realisationPerTpmKg(calc) {
  if (!calc.tpmLines.length || calc.realisationNetPerPick === null || !calc.ppi) return null;
  if (calc.tpmLines.some((x) => x.gpm === null)) return null;
  const kgPerM = calc.tpmLines.reduce((s, x) => s + x.gpm, 0) / 1000;
  return kgPerM > 0 ? (calc.realisationNetPerPick * calc.ppi) / kgPerM : null;
}

// Where "Compare ›" on a fabric's Spindle requirement card opens: that unit, the first loom width with an RPM for this
// fabric (else its first width), the unit's first TFO type.
export function compareStart(calc, fabric, unit, idx) {
  const req = spindleRequirement(calc, fabric, unit, idx);
  if (!req) return null;
  const row = req.rows.find((r) => r.cells.length) || req.rows[0] || null;
  const widths = compareWidths(unit, idx);
  const w = row ? widths.find((x) => x.width === row.width && x.make.toLowerCase() === row.make.toLowerCase()) : widths[0];
  return { unit: unit.id, width: w ? w.key : '', type: req.tiles.length ? req.tiles[0].type.id : '' };
}

// One fabric's column on the Compare screen, for one unit × loom width × TFO type.
// Spindles come from spindleRequirement (the fabric page's matrix), so both always agree.
// Per side realisation (₹ per TFO side per day) for warp and for weft = realisation per kg of the fabric's TPM yarn
// × kg of that side's TPM yarn one side of a machine twists per day on that type. With two TPM yarns on one side,
// "kg one side twists" is their mix: the side's kg per metre ÷ the sides that kg needs (Σ gpm ÷ Σ gpm/kgPerSide).
// Cell states as in spindleRequirement: none · value · speed (fix: speedYarn) · blank; realisation adds 'norealisation'.
export function spindleCompare(calc, fabric, unit, idx, { width, make = null, typeId } = {}) {
  const base = { fabric, calc, realisationPerPick: calc.realisationNetPerPick, perKg: realisationPerTpmKg(calc), warpYarns: [], weftYarns: [] };
  base.warpYarns = calc.tpmLines.filter((x) => x.line.side === 'warp').map((x) => x.yarn.name);
  base.weftYarns = calc.tpmLines.filter((x) => x.line.side !== 'warp').map((x) => x.yarn.name);
  if (!calc.tpmLines.length) return { ...base, state: 'notpm', reason: 'No TPM yarn in this fabric' };
  const req = spindleRequirement(calc, fabric, unit, idx);
  if (!req) return { ...base, state: 'notfo', reason: 'No TFO at this unit' };
  const tile = req.tiles.find((t) => t.type.id === typeId) || null;
  if (!tile) return { ...base, state: 'notype', reason: 'TFO type not found' };
  const same = (r) => r.width === num(width) && (make === null || r.make.toLowerCase() === String(make).toLowerCase());
  const row = req.rows.find(same) || null;
  // per side realisation, worked out per side on this TFO type (does not need a loom row)
  const sideReal = (name) => {
    const lines = calc.tpmLines.filter((x) => x.line.side === name);
    if (!lines.length) return { state: 'none', value: null };
    let gpm = 0, sides = 0, fix = null, blank = false;
    for (const x of lines) {
      const y = tile.yarns.find((o) => o.yarn.id === x.yarn.id);
      if (!y || !y.kgPerSide) { if (!fix) fix = x.yarn.id; continue; }
      if (x.gpm === null) { blank = true; continue; }
      gpm += x.gpm;
      sides += x.gpm / y.kgPerSide;
    }
    if (fix) return { state: 'speed', value: null, speedYarn: fix };
    if (blank || !sides) return { state: 'blank', value: null };
    // gpm and sides (Σ gpm ÷ kgPerSide: sides per 1,000 greige metres) let spindleCompareSides add warp and weft up
    if (base.perKg === null) return { state: 'norealisation', value: null, gpm, sides };
    const kgPerSide = gpm / sides;
    return { state: 'value', value: base.perKg * kgPerSide, kgPerSide, gpm, sides };
  };
  const out = { ...base, unit, type: tile.type, perSide: tile.perSide, row, sideReal: { warp: sideReal('warp'), weft: sideReal('weft') } };
  if (!row) {
    const dobby = String((fabric && fabric.weave) || '').toLowerCase() === 'dobby';
    return { ...out, state: 'noloom', reason: dobby ? 'Dobby fabric: no dobby looms of this width' : 'No looms of this width' };
  }
  if (row.noRpm) return { ...out, state: 'norpm', rpmField: row.noRpm, reason: row.reason };
  if (!row.cells.length) return { ...out, state: 'noloom', reason: row.reason || 'Cannot run on this loom' };
  const cell = row.cells.find((c) => c.type.id === typeId);
  return { ...out, state: 'ok', spindles: { warp: cell.warp, weft: cell.weft } };
}

// Compare (1.44.0): one fabric's column with its own TFO type for warp and for weft, plus the two totals.
// Warp figures (spindles, per side realisation) come from spindleCompare on the warp type, weft figures on the weft type,
// so each side still equals the fabric page. Every cell that can need a speed carries typeId (the type its "Set speed" opens).
//   total.spindles: warp + weft spindles per loom per day, unrounded (value) with each side's own figure (parts), so a screen
//     can show the sum of the rounded sides it shows. States: value · speed · blank, as a side cell.
//   total.perSide: ₹ per TFO side per day for the whole loom = loom realisation ÷ total sides, where total sides = warp spindles
//     ÷ warp type's spindles per side + weft spindles ÷ weft type's spindles per side (unrounded). The owner's own form:
//     loom realisation ÷ total spindles × spindles per side. = realisation per kg TPM × TPM kg per loom ÷ total sides, and
//     the loom's metres per day cancel, so like the per side rows it needs no loom RPM. It is the average of the warp and
//     weft per side realisation weighted by their sides; with one TPM side it is that side's figure.
//     States: value · speed (speedYarn, typeId) · blank · norealisation.
// Check (live master, an identity only): warp 318 spindles at ₹5,798/side on a 252-spindle side, weft 131 at ₹7,445 on
// another 252 type → 449 spindles; sides 318/252 + 131/252 = 1.782; (5,798 × 1.262 + 7,445 × 0.520) ÷ 1.782 ≈ ₹6,278.
export function spindleCompareSides(calc, fabric, unit, idx, { width, make = null, warpTypeId, weftTypeId } = {}) {
  const has = { warp: calc.tpmLines.some((x) => x.line.side === 'warp'), weft: calc.tpmLines.some((x) => x.line.side !== 'warp') };
  // a side with no TPM yarn has no type of its own: it takes the other side's (its cells stay 'none')
  if (!has.warp && has.weft) warpTypeId = weftTypeId;
  if (!has.weft && has.warp) weftTypeId = warpTypeId;
  const w = spindleCompare(calc, fabric, unit, idx, { width, make, typeId: warpTypeId });
  const f = weftTypeId === warpTypeId ? w : spindleCompare(calc, fabric, unit, idx, { width, make, typeId: weftTypeId });
  const out = { ...w, warpType: w.type || null, weftType: f.type || null, perSides: { warp: w.perSide ?? null, weft: f.perSide ?? null } };
  delete out.type;
  delete out.perSide;
  if (w.state === 'notpm' || w.state === 'notfo') return out;
  if (w.state === 'notype' || f.state === 'notype') return { ...out, state: 'notype', reason: 'TFO type not found' };
  const tag = (cell, typeId) => (cell ? { ...cell, typeId } : cell);
  out.sideReal = { warp: tag(w.sideReal.warp, warpTypeId), weft: tag(f.sideReal.weft, weftTypeId) };
  const sides = ['warp', 'weft'].filter((k) => has[k]);
  const sumOf = (cells, fn) => {
    for (const k of sides) if (cells[k].state === 'speed') return { state: 'speed', value: null, speedYarn: cells[k].speedYarn, typeId: cells[k].typeId };
    for (const k of sides) if (cells[k].state !== 'value' && cells[k].state !== 'norealisation') return { state: 'blank', value: null };
    return fn();
  };
  const perSide = sumOf(out.sideReal, () => {
    if (sides.some((k) => out.sideReal[k].state === 'norealisation') || out.perKg === null) return { state: 'norealisation', value: null };
    const gpm = sides.reduce((s, k) => s + out.sideReal[k].gpm, 0);
    const n = sides.reduce((s, k) => s + out.sideReal[k].sides, 0);
    return n > 0 ? { state: 'value', value: (out.perKg * gpm) / n } : { state: 'blank', value: null };
  });
  out.total = { spindles: null, perSide };
  if (w.state !== 'ok') return out;
  out.spindles = { warp: tag(w.spindles.warp, warpTypeId), weft: tag(f.spindles.weft, weftTypeId) };
  out.total.spindles = sumOf(out.spindles, () => {
    const parts = sides.map((k) => out.spindles[k].value);
    return { state: 'value', value: parts.reduce((s, v) => s + v, 0), parts };
  });
  return out;
}

// Total spindles as a screen shows it: each side rounded as its own row shows it (× looms), then added, so the column adds up.
export const totalSpindlesShown = (cell, looms = 1) => (cell && cell.state === 'value' ? cell.parts.reduce((s, v) => s + Math.round(v * looms), 0) : null);

// ---------- formatting ----------
export const fmt = {
  rs: (v, dp = 2) => (v === null || v === undefined ? '—' : `₹${Number(v).toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp })}`),
  // Profit per pick per spindle: small numbers, so five decimals, signed.
  spin: (v) => (v === null || v === undefined ? '—' : `${v >= 0 ? '+' : '−'}₹${Math.abs(v).toFixed(5)}`),
  pick: (v) => (v === null || v === undefined ? '—' : `₹${Number(v).toFixed(3)}`),
  signedPick: (v) => (v === null || v === undefined ? '—' : `${v >= 0 ? '+' : '−'}₹${Math.abs(v).toFixed(3)}`),
  n: (v, dp = 1) => (v === null || v === undefined ? '—' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp })),
  rate: (v) => (v === null || v === undefined ? '—' : `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`),
  int: (v) => (v === null || v === undefined ? '—' : Math.round(v).toLocaleString('en-IN')),
  // "2026-10-02" (or a date-time) → "2 Oct 2026"; blank or unreadable → ''.
  date: (v) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? '').trim());
    if (!m) return '';
    const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1];
    return mon ? `${Number(m[3])} ${mon} ${m[1]}` : '';
  },
  // "2026-10-20" → "20 Oct" (the year is added when it is not this year); blank → ''.
  day: (v, now = new Date()) => {
    const full = fmt.date(v);
    if (!full) return '';
    return full.endsWith(` ${now.getFullYear()}`) ? full.slice(0, -5) : full;
  },
};
