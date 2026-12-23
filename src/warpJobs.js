// Outside warping charge per fabric (WarpJobs tab, backend v21; app 1.48.0).
// Warping done outside carries a job charge: ₹ per kg of warp or ₹ per greige metre. Every change is its own dated row;
// the newest date is in use (two on one date: the one saved last). "in-house" ends it. No row = warped in-house.
import { fmt, num, warpJobOf, warpJobOk, warpJobRow, warpJobText } from './calc.js';
import { newId, today } from './schema.js';

const d10 = (v) => String(v || '').slice(0, 10);
const DAY = /^\d{4}-\d\d-\d\d$/;
export const FUTURE_WARP_JOB = "An outside warping charge can't be dated after today.";
export const OLD_SCRIPT_WARP_JOB = 'Update the script in your Google Sheet to save outside warping charges.';

function savedTime(v) {
  const t = Date.parse(v || '');
  return isNaN(t) ? '' : new Date(t).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
}

// History for the fabric page and the Chatbot, newest first: [{ id, basis, rate, date, inUse, saved, text, row }].
export function warpJobHistory(fabricId, idx) {
  const rows = ((idx.warpJobsByFabric || {})[fabricId] || []).filter(warpJobOk);
  const inUse = warpJobRow(fabricId, idx);
  const seen = {};
  for (const r of rows) seen[d10(r.effective_date)] = (seen[d10(r.effective_date)] || 0) + 1;
  return rows.map((r) => ({
    id: r.id, basis: r.basis, rate: r.basis === 'in-house' ? null : num(r.rate), date: d10(r.effective_date), inUse: !!inUse && r.id === inUse.id,
    saved: seen[d10(r.effective_date)] > 1 ? savedTime(r.updated_at) : '', text: warpJobText(r), row: r,
  }));
}

export const sameJob = (a, b) => {
  const x = a && a.basis !== 'in-house' ? a : null, y = b && b.basis !== 'in-house' ? b : null;
  return !x || !y ? !x && !y : x.basis === y.basis && num(x.rate) === num(y.rate);
};

// A typed charge: { rate } ready to use, { rate: null, bad } with what is wrong, or { rate: null, bad: '' } when blank.
// "2,5" is refused, never read as 25; "4,500" is 4500.
const GROUPED = /^\d{1,3}(,\d{2})*,\d{3}(\.\d+)?$/;
export function typedRate(v) {
  const s = String(v ?? '').trim();
  if (!s) return { rate: null, bad: '' };
  if (/^\d[\d,]*,\d*$/.test(s) && !GROUPED.test(s)) return { rate: null, bad: 'Write decimals with a dot, like 2.5.' };
  const n = /^(\d+\.?\d*|\.\d+)$/.test(s) || GROUPED.test(s) ? Math.round(num(s) * 1000) / 1000 : null; // stored as shown: 3 decimals at most
  return n !== null && n > 0 ? { rate: n, bad: '' } : { rate: null, bad: 'Type the charge as a number above zero.' };
}

// A typed charge checked: { basis, rate, date } ready to store, or throws with what is wrong.
export function cleanJob({ basis, rate, date }, now = today()) {
  const d = d10(date) || now;
  if (!DAY.test(d)) throw new Error('Pick the date the charge starts from.');
  if (d > now) throw new Error(FUTURE_WARP_JOB);
  if (basis === 'in-house') return { basis, rate: '', date: d };
  if (basis !== 'kg' && basis !== 'metre') throw new Error('Choose per kg of warp or per metre.');
  const { rate: r, bad } = typedRate(rate);
  if (r === null) throw new Error(bad || 'Enter the outside warping charge, a number above zero.');
  return { basis, rate: r, date: d };
}

// Rows a new charge writes: one new row, or none when that very charge already applies on that date.
export function warpJobSaveOps(fabricId, job, idx, now = today()) {
  const j = cleanJob(job, now);
  if (sameJob(warpJobOf(fabricId, { warpJobsByFabric: idx.warpJobsByFabric || {} }, j.date), j)) return [];
  // shown at once, before the Sheet stamps it: never earlier than the rows it has to beat on the same date
  const last = Math.max(0, ...((idx.warpJobsByFabric || {})[fabricId] || []).map((r) => Date.parse(r.updated_at || '') || 0));
  const at = new Date(Math.max(Date.now(), last + 1)).toISOString();
  return [{ op: 'upsert', table: 'WarpJobs', rows: [{ id: newId('wj'), fabric_id: fabricId, basis: j.basis, rate: j.rate, effective_date: j.date, updated_at: at }] }];
}

// What a copy of a fabric carries: the charge in use with its date, or undefined.
export function copyWarpJob(fabricId, idx) {
  const j = warpJobOf(fabricId, { warpJobsByFabric: idx.warpJobsByFabric || {} });
  return j ? { basis: j.basis, rate: j.rate, date: j.date } : undefined;
}

// What applies once some rows are gone: { basis, rate, date } or null (in-house).
export function warpJobAfterDelete(fabricId, ids, idx) {
  const gone = new Set(ids);
  const left = ((idx.warpJobsByFabric || {})[fabricId] || []).filter((r) => !gone.has(r.id));
  return warpJobOf(fabricId, { warpJobsByFabric: { [fabricId]: left } });
}

export const jobWithDate = (j) => (j ? `${warpJobText(j)}${j.date ? ` from ${fmt.date(j.date)}` : ''}` : 'in-house');
