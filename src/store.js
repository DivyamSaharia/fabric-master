// App state: tables, settings, connection status.
// 1.47.0: an edit to something already in the Sheet shows at once and is sent in the background, through an ordered
// queue kept on the device (unsent edits survive closing the app and go when it opens again). New fabrics, new yarns,
// deletes and Chatbot saves still wait for the Sheet, as before. `confirmed` is what the Sheet holds as far as this
// device knows; state.tables is that plus the queued edits.
import { useEffect, useState } from 'preact/hooks';
import { baseFabric, buildIndex, fabricLabel, fmt, isTpm, masterRateRow, num, reviewDays, stripRs, tpmDelta, tpmYarnName, truthy } from './calc.js';
import { applyOps, checkSaveV17, demoBackend, sheetBackend } from './api.js';
import { keepStorage, local, savedCopy, saveQueue } from './storage.js';
import { emptyTables, newId, today } from './schema.js';
import { saleDeletePlan, saleSaveOps } from './saleRates.js';
import { compressImage } from './photos.js';
import { fabricsToReview, reviewList } from './rateReview.js';
import { fabricKeyText } from './chat/keys.js';
import { OLD_SCRIPT_WARP_JOB, copyWarpJob, warpJobSaveOps } from './warpJobs.js';
import { reedListError, reedCount, reedText, reedsOf, textToReeds } from './reeds.js';

const SETTINGS_KEY = 'fm.settings.v1';
// when this device last confirmed its copy is up to date (a light check, no full load)
const CHECKED_KEY = 'fm.cache.checked.v1';
// Edits made by hand that the Sheet's edit trigger can't see (deleting or sorting rows) show up within this time.
const FULL_EVERY_MS = 30 * 60000;
const FILTERS_KEY = 'fm.savedFilters.v1';
const TEMP_RATES_KEY = 'fm.tempRates.v1';
const TEMP_PRICES_KEY = 'fm.tempPrices.v1';
const TEMP_DELTAS_KEY = 'fm.tempDeltas.v1';
const TEMP_RPMS_KEY = 'fm.tempRpms.v1';

const listeners = new Set();
// 1.39.0: temporary rates live in memory only and are cleared when the fabric page is left (app.jsx) or the app is
// closed or reloaded. Copies kept on the device by older versions are dropped once, here.
for (const k of [TEMP_RATES_KEY, TEMP_PRICES_KEY, TEMP_DELTAS_KEY, TEMP_RPMS_KEY]) local.remove(k);

let state = {
  tables: emptyTables(),
  meta: {},
  // read now, so a screen opened straight from a link (e.g. Settings) starts from the saved source
  settings: { mode: 'demo', url: '', key: '', ...(local.get(SETTINGS_KEY, {}) || {}) },
  // temporary yarn rates, this device only: { yarnId: rate }. Never sent to the Sheet.
  tempRates: {},
  // temporary sale rates, this device only: { fabricId: price }. Never sent to the Sheet.
  tempPrices: {},
  // temporary TPM deltas { tpmYarnId: delta } and loom RPMs { fabricId: { sp, dp } }, this device only.
  tempDeltas: {},
  tempRpms: {},
  status: { loading: true, error: null, lastSync: null },
  syncing: false,
  // Retry pressed and still trying
  retrying: false,
  // the copy kept on this device: { ok, at, where, error }
  copy: null,
  toast: null,
  // 1.47.0: the save indicator. phase: 'idle' | 'saving' | 'saved' | 'waiting' (not sent yet: no signal, or the Sheet
  // was busy; tried again by itself) | 'paused' (the key was not accepted). pending: edits still to send.
  // refused: saves the Sheet refused, newest first: [{ id, at, label, error, reopen }]
  save: { phase: 'idle', pending: 0, error: '', refused: [] },
};
// 1.49.2: the real one from the start, not the demo's until init(): a page refreshed on Recent changes asks at once
let backend = makeBackend(state.settings);
// Bumped before and after every write, so a reload that started before a save
// can't put back the old rows when it lands after the save.
let mutationSeq = 0;
let inflight = 0;
let checking = 0;
// Data version (from the Sheet) that state.tables is complete at, or null when the next check must load in full.
let known = null;
// The script in the Sheet is older than v14 (no "version" call): every check is a full load, as before.
let legacy = false;
let lastFull = 0;
let indexCache = { tables: null, temp: null, tp: null, td: null, tr: null, idx: null };
// 1.47.0: the tables as the Sheet holds them (as far as this device knows) and the edits waiting to be sent
let confirmed = emptyTables();
let queue = [];
let refusedList = [];
let draining = null;
let lastError = '';
let authPaused = false;
let retryTimer = null;
let retries = 0;
// a queued edit is on its way to the Sheet right now (a load that lands meanwhile is not applied: it may hold the
// edit's rows before its answer arrives, which would hide the new "last edited" from later edits' guards)
let sendingNow = false;
// a load was set aside for that reason: check again once the send is done (never in a loop while it waits)
let syncAfterSend = false;
let savedTimer = null;
// the editor to open again with a refused save's edits: { kind, id, draft }
let reopenDraft = null;

function set(patch) {
  state = { ...state, ...patch };
  if (patch.tables) migrateTpmTemps();
  listeners.forEach((fn) => fn(state));
}

// Before 1.27.0 a temporary rate typed on a TPM yarn was its whole rate. Once the yarns are known, each such rate R
// becomes a temporary delta R − base rate in use (the base yarn's temporary rate, else its latest master rate), so
// the TPM yarn keeps showing R. With no base rate it is dropped. Runs only while such a rate is left.
function migrateTpmTemps() {
  const yarns = Object.fromEntries((state.tables.Yarns || []).map((y) => [y.id, y]));
  const old = Object.keys(state.tempRates).filter((id) => isTpm(yarns[id]));
  if (!old.length) return;
  const rates = { ...state.tempRates };
  const deltas = { ...state.tempDeltas };
  for (const id of old) {
    const baseId = yarns[id].base_yarn_id;
    const masters = (state.tables.YarnRates || []).filter((r) => r.yarn_id === baseId && num(r.rate) !== null)
      .sort((a, b) => String(b.effective_date || '').localeCompare(String(a.effective_date || '')));
    const b = num(rates[baseId]) ?? (masters.length ? num(masters[0].rate) : null);
    if (b !== null && !(id in deltas)) deltas[id] = Math.max(0, Math.round((rates[id] - b) * 100) / 100);
    delete rates[id];
  }
  state = { ...state, tempRates: rates, tempDeltas: deltas };
}

export const getState = () => state;

export function getIndex() {
  if (indexCache.tables !== state.tables || indexCache.temp !== state.tempRates || indexCache.tp !== state.tempPrices || indexCache.td !== state.tempDeltas || indexCache.tr !== state.tempRpms) {
    indexCache = { tables: state.tables, temp: state.tempRates, tp: state.tempPrices, td: state.tempDeltas, tr: state.tempRpms, idx: buildIndex(state.tables, state.tempRates, state.tempPrices, { tempDeltas: state.tempDeltas, tempRpms: state.tempRpms }) };
  }
  return indexCache.idx;
}

// ---------- temporary yarn rates (this device only) ----------
// Keyed by yarn id. A base yarn's temporary rate moves every TPM yarn on it (base + delta). A TPM yarn's temporary
// rate is typed as its two parts: a temporary delta (tempDeltas) and the base yarn's temporary rate (see calc.yarnRate).
function writeTempRates(next) {
  set({ tempRates: next });
}

export function setTempRate(yarnId, rate) {
  const n = num(rate);
  if (n === null || n <= 0) return false;
  writeTempRates({ ...state.tempRates, [yarnId]: n });
  return true;
}

export function clearTempRate(yarnId) {
  if (!(yarnId in state.tempRates)) return;
  const next = { ...state.tempRates };
  delete next[yarnId];
  writeTempRates(next);
}

function writeTempDeltas(next) {
  set({ tempDeltas: next });
}

// Temporary delta on a TPM yarn: zero or more.
export function setTempDelta(yarnId, delta) {
  const n = num(delta);
  if (n === null || n < 0) return false;
  writeTempDeltas({ ...state.tempDeltas, [yarnId]: Math.round(n * 100) / 100 });
  return true;
}

export function clearTempDelta(yarnId) {
  if (!(yarnId in state.tempDeltas)) return;
  const next = { ...state.tempDeltas };
  delete next[yarnId];
  writeTempDeltas(next);
}

export function clearAllTempRates() {
  if (Object.keys(state.tempRates).length) writeTempRates({});
  if (Object.keys(state.tempDeltas).length) writeTempDeltas({});
}

// Latest master (Sheet) rate of a base yarn, ignoring temporary rates, or null.
function latestMasterRate(idx, yarnId) {
  const rates = (idx.ratesByYarn[yarnId] || []).filter((r) => num(r.rate) !== null);
  return rates.length ? num(rates[0].rate) : null;
}

// Temporary yarn rates whose yarn still exists: base yarns as [{ yarn, rate, masterRate }], and TPM yarns with a
// temporary delta as { yarn, tpm: true, base, tempDelta, delta (master), baseTemp, masterBase, rate, masterRate }.
// A TPM yarn's rate = (base temporary rate, else master) + temporary delta; masterRate = master base + master delta.
export function activeTempRates() {
  const idx = getIndex();
  const bases = Object.entries(state.tempRates)
    .map(([id, rate]) => ({ yarn: idx.yarnsById[id], rate }))
    .filter((x) => x.yarn && !isTpm(x.yarn))
    .map((x) => ({ ...x, masterRate: latestMasterRate(idx, x.yarn.id) }));
  const tpms = Object.entries(state.tempDeltas)
    .map(([id, tempDelta]) => ({ yarn: idx.yarnsById[id], tempDelta }))
    .filter((x) => x.yarn && isTpm(x.yarn))
    .map((x) => {
      const base = idx.yarnsById[x.yarn.base_yarn_id] || null;
      const masterBase = base ? latestMasterRate(idx, base.id) : null;
      const baseTemp = base ? num(state.tempRates[base.id]) : null;
      const delta = tpmDelta(x.yarn);
      const b = baseTemp ?? masterBase;
      return { ...x, tpm: true, base, delta, masterBase, baseTemp, rate: b === null ? null : b + x.tempDelta, masterRate: masterBase === null ? null : masterBase + delta };
    });
  return [...bases, ...tpms].sort((a, b) => String(a.yarn.name).localeCompare(String(b.yarn.name)));
}

const round2 = (v) => Math.round(v * 100) / 100;

// What a base rate change reaches: the base yarn, every TPM yarn made from it, and every fabric using any of them.
export function baseImpact(baseId, idx = getIndex()) {
  const tpm = (idx.tables.Yarns || []).filter((y) => isTpm(y) && y.base_yarn_id === baseId);
  const ids = new Set([baseId, ...tpm.map((y) => y.id)]);
  const fabrics = new Set((idx.tables.FabricYarns || []).filter((l) => ids.has(l.yarn_id) && idx.fabricsById[l.fabric_id]).map((l) => l.fabric_id));
  return { yarns: ids.size, tpmYarns: tpm.length, fabrics: fabrics.size };
}

// Fabrics using one yarn.
export function yarnFabricCount(yarnId, idx = getIndex()) {
  return new Set((idx.tables.FabricYarns || []).filter((l) => l.yarn_id === yarnId && idx.fabricsById[l.fabric_id]).map((l) => l.fabric_id)).size;
}

// Save to master for a TPM yarn's temporary rate: what is typed is what is saved.
//   temporary delta → the TPM yarn's delta in the yarn master
//   temporary base rate (on its base yarn) → a new dated base rate, today; only with withBase
// Returns { ok, error, yarn, base, oldBase, oldDelta, newBase, newDelta, saveDelta, saveBase, impact, replacesToday }.
export function tpmSavePlan(tpmId, withBase = true, idx = getIndex()) {
  const yarn = idx.yarnsById[tpmId];
  if (!yarn || !isTpm(yarn)) return { ok: false, error: 'Not a TPM yarn' };
  const base = idx.yarnsById[yarn.base_yarn_id] || null;
  const td = num(state.tempDeltas[tpmId]);
  const tb = base ? num(state.tempRates[base.id]) : null;
  const saveDelta = td !== null;
  const saveBase = !!withBase && tb !== null;
  const oldBase = base ? latestMasterRate(idx, base.id) : null;
  const oldDelta = tpmDelta(yarn);
  const out = { yarn, base, oldBase, oldDelta, newBase: saveBase ? round2(tb) : oldBase, newDelta: saveDelta ? round2(td) : oldDelta, saveDelta, saveBase, baseTemp: tb };
  if (!saveDelta && !saveBase) return { ...out, ok: false, error: 'Nothing temporary to save on this TPM yarn' };
  if (!base && saveBase) return { ...out, ok: false, error: 'This TPM yarn has no base yarn' };
  out.impact = saveBase ? baseImpact(base.id, idx) : { yarns: 1, tpmYarns: 1, fabrics: yarnFabricCount(tpmId, idx) };
  if (saveBase) {
    const t = (idx.ratesByYarn[base.id] || []).find((r) => String(r.effective_date).slice(0, 10) === today());
    out.replacesToday = t ? num(t.rate) : null;
  }
  return { ...out, ok: true };
}

// Writes the plan above in one save: the TPM yarn's delta and/or a dated base rate for today. Then what was saved
// stops being temporary: the TPM yarn's temporary delta, and the base yarn's temporary rate when it was saved.
export async function saveTpmTempToMaster(tpmId, withBase = true) {
  const idx = getIndex();
  const plan = tpmSavePlan(tpmId, withBase, idx);
  if (!plan.ok) throw new Error(plan.error);
  const ops = [];
  if (plan.saveDelta) ops.push({ op: 'upsert', table: 'Yarns', rows: [{ ...plan.yarn, tpm_delta: plan.newDelta }] });
  if (plan.saveBase) {
    const date = today();
    const existing = (idx.ratesByYarn[plan.base.id] || []).find((r) => String(r.effective_date).slice(0, 10) === date);
    ops.push({ op: 'upsert', table: 'YarnRates', rows: [{ id: existing ? existing.id : newId('r'), yarn_id: plan.base.id, rate: plan.newBase, effective_date: date, reviewed_on: '' }] });
  }
  await queueSave(ops, { label: plan.saveBase ? `Rate of ${plan.base.name}` : `Delta of ${plan.yarn.name}`, reopen: { path: `/yarn/${tpmId}` } });
  if (plan.saveDelta) clearTempDelta(tpmId);
  if (plan.saveBase) clearTempRate(plan.base.id);
  savedToast(plan.saveDelta && plan.saveBase ? 'Base rate and delta saved' : plan.saveBase ? 'Base rate saved' : 'Delta saved');
  return plan;
}

// Makes a temporary rate the real one: a new dated rate in the yarn master, then the temporary rate is dropped.
export async function saveTempRateToMaster(yarnId) {
  const idx = getIndex();
  const yarn = idx.yarnsById[yarnId];
  const rate = state.tempRates[yarnId];
  if (!yarn || !rate) return;
  await saveYarn(yarn, rate, today(), { label: `Rate of ${yarn.name}`, reopen: { path: `/yarn/${yarnId}` } });
  clearTempRate(yarnId);
}

// Fabric page (1.38.0): every temporary yarn rate that sets this fabric's cost, saved in one go.
// sources: rateSources() of the fabric. Base yarns with a temporary rate get a new rate dated today; TPM yarns with a
// temporary delta get that delta (their base's temporary rate is saved as the base yarn's own line).
// Returns { bases: [{ yarn, rate, masterRate, replacesToday }], tpms: [{ yarn, newDelta, oldDelta }], fabrics, yarns }.
export function fabricTempYarnPlan(sources, idx = getIndex()) {
  const bases = sources.filter((s) => num(state.tempRates[s.yarn.id]) !== null).map((s) => {
    const t = (idx.ratesByYarn[s.yarn.id] || []).find((r) => String(r.effective_date).slice(0, 10) === today());
    return { yarn: s.yarn, rate: round2(num(state.tempRates[s.yarn.id])), masterRate: latestMasterRate(idx, s.yarn.id), replacesToday: t ? num(t.rate) : null };
  });
  const tpms = sources.flatMap((s) => s.tpm).filter((t) => num(state.tempDeltas[t.yarn.id]) !== null)
    .map((t) => ({ yarn: t.yarn, newDelta: round2(num(state.tempDeltas[t.yarn.id])), oldDelta: tpmDelta(t.yarn) }));
  // everything the save moves: each base yarn with the TPM yarns made from it, and each TPM yarn whose delta changes
  const ids = new Set(tpms.map((t) => t.yarn.id));
  for (const b of bases) {
    ids.add(b.yarn.id);
    for (const y of idx.tables.Yarns || []) if (isTpm(y) && y.base_yarn_id === b.yarn.id) ids.add(y.id);
  }
  const fabrics = new Set((idx.tables.FabricYarns || []).filter((l) => ids.has(l.yarn_id) && idx.fabricsById[l.fabric_id]).map((l) => l.fabric_id));
  return { bases, tpms, yarns: ids.size, fabrics: fabrics.size };
}

// Writes the plan above in one save (all or nothing): a dated base rate for today per base yarn, and the delta per
// TPM yarn. Then what was saved stops being temporary.
export async function saveFabricTempYarns(sources) {
  const idx = getIndex();
  const plan = fabricTempYarnPlan(sources, idx);
  const ops = [];
  for (const b of plan.bases) ops.push(...yarnOps(b.yarn, b.rate, today(), idx).ops.filter((o) => o.table === 'YarnRates'));
  if (plan.tpms.length) ops.push({ op: 'upsert', table: 'Yarns', rows: plan.tpms.map((t) => ({ ...t.yarn, tpm_delta: t.newDelta })) });
  if (!ops.length) return plan;
  const n = plan.bases.length + plan.tpms.length;
  const first = plan.bases.length ? plan.bases[0].yarn : plan.tpms[0].yarn;
  await queueSave(ops, { label: n === 1 ? `Rate of ${first.name}` : `${n} yarn rate changes`, reopen: { path: `/yarn/${first.id}` } });
  for (const b of plan.bases) clearTempRate(b.yarn.id);
  for (const t of plan.tpms) clearTempDelta(t.yarn.id);
  savedToast(n === 1 ? 'Yarn rate saved' : `${n} yarn rate changes saved`);
  return plan;
}

// Clears every temporary yarn rate and delta that sets this fabric's cost.
export function clearFabricTempYarns(sources) {
  for (const s of sources) {
    clearTempRate(s.yarn.id);
    for (const t of s.tpm) clearTempDelta(t.yarn.id);
  }
}

// ---------- temporary sale rates (this device only) ----------
function writeTempPrices(next) {
  set({ tempPrices: next });
}

export function setTempPrice(fabricId, price) {
  const n = num(price);
  if (n === null || n <= 0) return false;
  writeTempPrices({ ...state.tempPrices, [fabricId]: Math.round(n * 100) / 100 });
  return true;
}

export function clearTempPrice(fabricId) {
  if (!(fabricId in state.tempPrices)) return;
  const next = { ...state.tempPrices };
  delete next[fabricId];
  writeTempPrices(next);
}

export function clearAllTempPrices() {
  if (Object.keys(state.tempPrices).length) writeTempPrices({});
}

// Temporary sale rates whose fabric still exists, as [{ fabric, price, masterPrice }].
export function activeTempPrices() {
  const idx = getIndex();
  return Object.entries(state.tempPrices)
    .map(([id, price]) => ({ fabric: idx.fabricsById[id], price }))
    .filter((x) => x.fabric)
    .map((x) => ({ ...x, masterPrice: num(x.fabric.price) }))
    .sort((a, b) => String(a.fabric.name).localeCompare(String(b.fabric.name)));
}

// ---------- temporary loom RPMs (this device only) ----------
// { fabricId: { sp, dp } }: single panna (loom_rpm, 190 cm) and double panna (loom_rpm_dp, 280 cm) RPM to try.
// Used by every fabric figure (calc.fabricCalc → loomPerDay), not by the Planner.
function writeTempRpms(next) {
  set({ tempRpms: next });
}

// which: 'sp' or 'dp'. A blank or zero value clears that one.
export function setTempRpm(fabricId, which, rpm) {
  const n = num(rpm);
  if (n === null || n <= 0) return false;
  writeTempRpms({ ...state.tempRpms, [fabricId]: { ...(state.tempRpms[fabricId] || {}), [which]: Math.round(n) } });
  return true;
}

// which: 'sp', 'dp', or nothing for both.
export function clearTempRpm(fabricId, which) {
  const cur = state.tempRpms[fabricId];
  if (!cur) return;
  const e = { ...cur };
  if (which) delete e[which];
  const next = { ...state.tempRpms };
  if (!which || !Object.keys(e).length) delete next[fabricId];
  else next[fabricId] = e;
  writeTempRpms(next);
}

// Every temporary rate on this device: yarn rates, TPM deltas, sale rates and loom RPMs (1.39.0).
export function clearEveryTemp() {
  const st = state;
  if (!Object.keys(st.tempRates).length && !Object.keys(st.tempDeltas).length && !Object.keys(st.tempPrices).length && !Object.keys(st.tempRpms).length) return false;
  set({ tempRates: {}, tempDeltas: {}, tempPrices: {}, tempRpms: {} });
  return true;
}

export function clearAllTempRpms() {
  if (Object.keys(state.tempRpms).length) writeTempRpms({});
}

// Temporary loom RPMs whose fabric still exists, as [{ fabric, sp, dp, masterSp, masterDp }] (sp/dp null when not set).
export function activeTempRpms() {
  const idx = getIndex();
  return Object.entries(state.tempRpms)
    .map(([id, v]) => ({ fabric: idx.fabricsById[id], sp: num(v.sp), dp: num(v.dp) }))
    .filter((x) => x.fabric && (x.sp !== null || x.dp !== null))
    .map((x) => ({ ...x, masterSp: num(x.fabric.loom_rpm), masterDp: num(x.fabric.loom_rpm_dp) }))
    .sort((a, b) => String(a.fabric.name).localeCompare(String(b.fabric.name)));
}

// Makes the temporary RPMs the fabric's master RPMs (only the ones typed), then drops them.
export async function saveTempRpmToMaster(fabricId) {
  const idx = getIndex();
  const fabric = idx.fabricsById[fabricId];
  const t = state.tempRpms[fabricId];
  if (!fabric || !t) return;
  const lines = idx.linesByFabric[fabricId] || [];
  const units = (idx.assignmentsByFabric[fabricId] || []).map((a) => a.unit_id);
  const row = { ...fabric };
  if (num(t.sp) !== null) row.loom_rpm = num(t.sp);
  if (num(t.dp) !== null) row.loom_rpm_dp = num(t.dp);
  await saveFabric(row, lines, units, undefined, undefined, { label: `Loom RPM of ${fabricName(fabricId, idx)}`, reopen: { path: `/fabric/${fabricId}` }, quiet: true });
  clearTempRpm(fabricId);
  savedToast('Loom RPM saved');
}

// Sale date for a price saved today: India time, whatever the device clock's zone.
export const todayIst = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

// Makes a temporary sale rate the fabric's selling price, with today's sale date, then drops it.
export async function saveTempPriceToMaster(fabricId) {
  const idx = getIndex();
  const fabric = idx.fabricsById[fabricId];
  const price = state.tempPrices[fabricId];
  if (!fabric || !price) return;
  const lines = idx.linesByFabric[fabricId] || [];
  const units = (idx.assignmentsByFabric[fabricId] || []).map((a) => a.unit_id);
  await saveFabric({ ...fabric, price, sale_date: todayIst() }, lines, units, undefined, undefined, { label: `Sale rate of ${fabricName(fabricId, idx)}`, reopen: { path: `/fabric/${fabricId}` } });
  clearTempPrice(fabricId);
}

export function useStore() {
  const [, force] = useState(0);
  useEffect(() => {
    const fn = () => force((n) => n + 1);
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, []);
  return state;
}

export function toast(message, kind = 'info') {
  const id = Date.now();
  set({ toast: { id, message, kind } });
  setTimeout(() => {
    if (state.toast && state.toast.id === id) set({ toast: null });
  }, 3200);
}

// A save on any device answers with the data version before and after it. If this device's copy was complete at
// "before", it is complete at "after" once the save's own rows are applied; otherwise the next check loads in full.
function noteWrite({ version, prev }) {
  known = prev && known && prev === known ? version : null;
}

function makeBackend(settings) {
  return settings.mode === 'sheet' && settings.url && settings.key ? sheetBackend(settings.url, settings.key, { onWrite: noteWrite }) : demoBackend();
}

function resetSync() {
  known = null;
  legacy = false;
  lastFull = 0;
}

async function keepCopy(tables, meta, version) {
  const at = new Date().toISOString();
  const r = await savedCopy.set({ tables, meta, at, version: version || null });
  set({ copy: { ...r, at: r.ok ? at : state.copy && state.copy.ok ? state.copy.at : null } });
}
// 1.47.0: a save does not wait for the device copy to be written
const keepCopySoon = (tables, meta, version) => { keepCopy(tables, meta, version).catch(() => {}); };

const later = (a, b) => (!a ? b || null : !b ? a : Date.parse(a) >= Date.parse(b) ? a : b);

export async function init() {
  const settings = { ...state.settings, ...local.get(SETTINGS_KEY, {}) };
  backend = makeBackend(settings);
  resetSync();
  const b = backend;
  set({ settings, status: { loading: true, error: null, lastSync: null } });
  const cached = b.mode === 'sheet' ? await savedCopy.get() : null;
  if (b !== backend) return; // Settings changed while the copy was being read
  if (cached) {
    known = cached.version || null;
    lastFull = Date.parse(cached.at) || 0;
  }
  const seen = cached ? later(cached.at, local.get(CHECKED_KEY)) : null;
  if (cached) confirmed = { ...emptyTables(), ...cached.tables };
  // edits not sent before the app was closed: shown at once and sent now (only for the Sheet they were made on)
  await loadQueue(b.mode === 'sheet' ? settings.url : null);
  if (b !== backend) return;
  set({
    settings,
    tables: cached ? display() : state.tables,
    meta: cached ? cached.meta || {} : {},
    status: { loading: !cached, error: null, lastSync: seen },
    copy: cached ? { ok: true, at: cached.at } : null,
    save: saveStatus(),
  });
  if (b.mode === 'sheet') keepStorage();
  if (queue.length) drain();
  await sync();
}

// Full load of every tab. Shows "Syncing…" while it runs.
export async function refresh() {
  const seq = mutationSeq;
  const b = backend;
  inflight += 1;
  if (inflight === 1) set({ syncing: true });
  let again = false;
  try {
    const { tables, meta, version } = await b.bootstrap();
    if (b !== backend) {
      // data source changed while loading; the new source's own load applies
    } else if (sendingNow) {
      syncAfterSend = true;
    } else if (seq !== mutationSeq) {
      // a save landed while this was loading; its rows are already in. A light check decides whether more is needed.
      again = true;
    } else {
      const at = new Date().toISOString();
      known = version || null;
      lastFull = Date.now();
      confirmed = tables;
      authPaused = false; // the key works (again): what waited goes now
      set({ tables: display(), meta, status: { loading: false, error: null, lastSync: at }, save: saveStatus() });
      if (queue.length && !draining) drain();
      if (b.mode === 'sheet') {
        local.set(CHECKED_KEY, at);
        await keepCopy(tables, meta, known);
      }
    }
  } catch (e) {
    if (b === backend && e.code === 'auth') {
      // The key no longer works (wrong, or the owner removed this person): drop the saved copy too.
      resetSync();
      await savedCopy.remove();
      confirmed = emptyTables();
      // queued edits stay on the device (a new key for the same Sheet sends them), but nothing is sent meanwhile
      authPaused = queue.length > 0;
      set({ tables: emptyTables(), meta: {}, copy: null, status: { loading: false, error: e.message, lastSync: null }, save: saveStatus() });
    } else if (b === backend) set({ status: { ...state.status, loading: false, error: e.message } });
  } finally {
    inflight -= 1;
    if (inflight === 0) set({ syncing: false });
  }
  if (again) await sync();
}

// The routine check: asks the Sheet for its data version (a light call) and loads in full only when it moved,
// when this device has no complete copy, every 30 minutes, or when forced. No spinner for the light call.
export async function sync({ force = false } = {}) {
  const b = backend;
  if (b.mode !== 'sheet' || force || legacy || !known || Date.now() - lastFull >= FULL_EVERY_MS) return refresh();
  const seq = mutationSeq;
  checking += 1;
  let v;
  try {
    v = await b.version();
  } catch (e) {
    if (b !== backend) return;
    if (/Unknown action/.test(e.message || '')) {
      legacy = true; // the script in the Sheet is older than v14
      return refresh();
    }
    if (e.code === 'auth') return refresh();
    set({ status: { ...state.status, loading: false, error: e.message } });
    return;
  } finally {
    checking -= 1;
  }
  if (b !== backend || seq !== mutationSeq) return; // a save landed meanwhile; the next check decides
  if (v && v === known) {
    const at = new Date().toISOString();
    local.set(CHECKED_KEY, at);
    set({ status: { loading: false, error: null, lastSync: at } });
    return;
  }
  return refresh();
}

// The Retry button: shows that it is trying, then says how it went.
export async function retry() {
  if (state.retrying) return;
  set({ retrying: true });
  try {
    if (queue.length && !authPaused) await retrySaves(); // 1.47.0: edits waiting on this device go first
    await sync();
  } finally {
    set({ retrying: false });
  }
  if (state.status.error) toast('Still no connection to your Google Sheet. The app will try again by itself when the signal is back.', 'error');
  else toast('Connected. Your data is up to date.');
}

// Keeps phone and laptop in step: reloads from the Sheet when the app comes back
// into view, and every minute while it is open.
export function startAutoSync({ everyMs = 60000, staleMs = 15000 } = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
  const stale = (ms) => {
    const t = Date.parse(state.status.lastSync || '');
    return !t || Date.now() - t >= ms;
  };
  const busy = () => backend.mode !== 'sheet' || inflight > 0 || checking > 0 || state.retrying || document.visibilityState === 'hidden';
  const check = (ms) => {
    if (busy() || (state.status.loading && !state.status.error)) return;
    if (stale(ms)) sync();
  };
  const onWake = () => {
    if (queue.length && !authPaused) retrySaves();
    check(staleMs);
  };
  // the signal is back: try at once rather than at the next minute (queued edits first)
  const onOnline = () => {
    if (queue.length && !authPaused) retrySaves();
    if (!busy()) sync();
  };
  document.addEventListener('visibilitychange', onWake);
  window.addEventListener('focus', onWake);
  window.addEventListener('online', onOnline);
  const timer = setInterval(() => check(everyMs - 2000), everyMs);
  return () => {
    document.removeEventListener('visibilitychange', onWake);
    window.removeEventListener('focus', onWake);
    window.removeEventListener('online', onOnline);
    clearInterval(timer);
  };
}

export async function saveSettings(settings) {
  const prev = state.settings;
  const next = { ...state.settings, ...settings };
  local.set(SETTINGS_KEY, next);
  backend = makeBackend(next);
  resetSync();
  confirmed = emptyTables();
  // 1.47.0: edits waiting for one Sheet are never sent to another (Settings asks first, unsentEdits())
  if (backend.mode !== 'sheet' || prev.url !== next.url) await dropQueue();
  authPaused = false;
  lastError = '';
  set({ settings: next, tables: emptyTables(), copy: null, status: { loading: true, error: null, lastSync: null }, save: saveStatus() });
  // a copy from another Sheet or key must never show up for this one
  if (backend.mode !== 'sheet' || prev.url !== next.url || prev.key !== next.key) {
    local.remove(CHECKED_KEY);
    await savedCopy.remove();
  }
  await refresh();
  if (queue.length) drain();
}

export async function testConnection(url, key) {
  return sheetBackend(url, key).ping();
}

export function resetDemo() {
  demoBackend().reset();
  return refresh();
}

// extra (1.37.0): { via: 'chat', expect: [{ table, id, updated_at }] } for a save from the Chatbot (S9, S10).
// 1.47.0: a save that waits for the Sheet (new fabrics and yarns, deletes, the Chatbot, and everything in demo mode).
// Edits still in the queue go first, so the Sheet gets them in the order they were made; with no signal it fails as
// before. Only the saved rows are applied (no full load), and the device copy is written without waiting for it.
export async function commit(ops, extra) {
  if (!ops.length) return;
  await flushQueue();
  mutationSeq += 1;
  try {
    let applied;
    try {
      applied = extra ? await backend.batch(ops, extra) : await backend.batch(ops);
    } catch (e) {
      // Beam lengths need backend v8; an older script in the Sheet doesn't know the FabricBeams tab.
      if (/Unknown table FabricBeams/.test(e.message || '')) throw new Error('The script in your Google Sheet is an older version. Update it to save beam lengths.');
      if (/Unknown table TfoBalance/.test(e.message || '')) throw new Error('The script in your Google Sheet is an older version. Update it to save TFO plans.');
      if (/Unknown table SaleRates/.test(e.message || '')) throw new Error('The script in your Google Sheet is an older version. Update it to save sale rate history.');
      if (/Unknown table (FabricReeds|ReedStock)/.test(e.message || '')) throw new Error('Update the script in your Google Sheet to save reeds.');
      if (/Unknown table WarpJobs/.test(e.message || '')) throw new Error(OLD_SCRIPT_WARP_JOB);
      throw e;
    }
    confirmed = applyOps(confirmed, applied || ops);
    set({ tables: display() });
    // no full load after a save: the Sheet sent back the saved rows, and noteWrite has kept the version
    if (backend.mode === 'sheet') keepCopySoon(confirmed, state.meta, known);
  } finally {
    mutationSeq += 1;
  }
}

// ---------- the save queue (1.47.0) ----------
// queueSave(ops, meta): an edit to rows already in the Sheet. Checked on the device first (the same checks the Sheet
// runs, so most refusals still show at once in the editor), written to device storage, shown, then sent in order.
// Demo mode has no network: it saves at once. meta: { label, reopen: { kind, id, path, draft } } for the banner when
// the Sheet refuses it. Each item carries a saveId (backend v20 never writes one twice) and guard: the rows it changes
// with "last edited" as the Sheet had them when the edit was made (G1: refused only if it would overwrite a change).

// queued edits show on top of the Sheet's rows; not after a key was refused on load (the tables are emptied then)
const emptied = () => Object.values(confirmed).every((rows) => !rows || !rows.length);
const display = () => (authPaused && emptied() ? confirmed : queue.reduce((t, item) => applyOps(t, item.ops), confirmed));
const backendVersion = () => num(state.meta && state.meta.backend) ?? 0;

function saveStatus(phase) {
  const pending = queue.length;
  let p = phase;
  if (!p) {
    if (authPaused && pending) p = 'paused';
    else if (pending) p = lastError ? 'waiting' : 'saving';
    else p = state.save && state.save.phase === 'saved' ? 'saved' : 'idle';
  }
  return { phase: p, pending, error: lastError, refused: refusedList };
}

async function persistQueue() {
  if (backend.mode !== 'sheet') return;
  if (!queue.length && !refusedList.length) await saveQueue.remove();
  else await saveQueue.set({ url: state.settings.url, items: queue, refused: refusedList });
}

async function loadQueue(url) {
  queue = [];
  refusedList = [];
  if (!url) return;
  const v = await saveQueue.get();
  if (!v || v.url !== url) return;
  queue = (v.items || []).filter((i) => i && Array.isArray(i.ops));
  refusedList = (v.refused || []).slice(0, 5);
}

async function dropQueue() {
  queue = [];
  refusedList = [];
  lastError = '';
  await saveQueue.remove();
}

// The rows an edit changes that the Sheet already has, with their "last edited" as the Sheet had it.
function guardFor(ops) {
  const pendingNew = new Set();
  for (const item of queue) for (const op of item.ops) if (op.op === 'upsert') for (const r of op.rows) if (!(confirmed[op.table] || []).some((x) => x.id === r.id)) pendingNew.add(`${op.table}:${r.id}`);
  const out = new Map();
  for (const op of ops) {
    const ids = op.op === 'upsert' ? op.rows.map((r) => r.id) : op.ids || [];
    const byId = new Map((confirmed[op.table] || []).map((r) => [r.id, r]));
    for (const id of ids) {
      const k = `${op.table}:${id}`;
      const row = byId.get(id);
      if (!row || pendingNew.has(k) || out.has(k)) continue;
      out.set(k, { table: op.table, id, updated_at: String(row.updated_at || '') });
    }
  }
  return [...out.values()];
}

export async function queueSave(ops, meta = {}) {
  if (!ops.length) return;
  if (backend.mode !== 'sheet') {
    await commit(ops);
    return;
  }
  checkSaveV17(state.tables, ops, {});
  const item = { id: newId('q'), at: new Date().toISOString(), ops, guard: guardFor(ops), label: meta.label || '', reopen: meta.reopen || null };
  queue = [...queue, item];
  await persistQueue();
  if (savedTimer) clearTimeout(savedTimer);
  set({ tables: display(), save: saveStatus() });
  drain();
}

const TRANSIENT = /no connection|no answer|timed out|timeout|lock|too many|try again|server error|service|unexpected reply|quota|internal|rate limit|unavailable/i;
// A refusal is an answer from the Sheet (the save can't go as it is); anything else is tried again.
export function isRefusal(e) {
  const code = e && e.code;
  if (code === 'refused' || code === 'stale' || code === 'owner' || code === 'readonly') return true;
  if (code === 'busy' || code === 'timeout' || code === 'auth') return false;
  if (code) return true;
  return !TRANSIENT.test((e && e.message) || ''); // backend v19 sends no code with a refusal
}

const RETRY_S = [3, 8, 20, 45, 90, 120];
function scheduleRetry() {
  if (retryTimer) clearTimeout(retryTimer);
  const s = RETRY_S[Math.min(retries, RETRY_S.length - 1)];
  retries += 1;
  retryTimer = setTimeout(() => { retryTimer = null; drain(); }, s * 1000);
}

// After a confirmed save, later queued edits of the same rows expect the new "last edited" (they were made on top):
// a later guard moves when it holds what this device knew before the save (the Sheet's row as this device had it, or
// the value the confirmed save itself was sent with).
function moveGuards(applied, before, sent) {
  const moved = new Map();
  for (const op of applied || []) if (op.op === 'upsert') for (const r of op.rows || []) moved.set(`${op.table}:${r.id}`, String(r.updated_at || ''));
  if (!moved.size) return;
  const prior = new Map((sent || []).map((g) => [`${g.table}:${g.id}`, g.updated_at]));
  for (const item of queue) {
    for (const g of item.guard || []) {
      const k = `${g.table}:${g.id}`;
      if (!moved.has(k)) continue;
      if (g.updated_at === (before.get(k) ?? g.updated_at) || (prior.has(k) && g.updated_at === prior.get(k))) g.updated_at = moved.get(k);
    }
  }
}

function friendly(e) {
  const m = String((e && e.message) || 'The Sheet refused it.');
  if (e && e.code === 'stale') return /Deleted/.test(m) ? 'It was deleted on another device.' : 'Someone changed it on another device since.';
  return m;
}

async function refuse(item, e) {
  queue = queue.filter((x) => x !== item);
  refusedList = [{ id: item.id, at: new Date().toISOString(), label: item.label || 'An edit', error: friendly(e), reopen: item.reopen }, ...refusedList].slice(0, 5);
  await persistQueue();
  // the Sheet holds something this device has not seen: the next check loads in full
  known = null;
  set({ tables: display(), save: saveStatus() });
}

// Sends queued edits one at a time, in order. Stops at the first one that can't be sent now (no signal, busy) and tries
// again by itself; a refused one is taken out (the screen goes back to what the Sheet holds) and the rest go on.
function drain() {
  if (draining) return draining;
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  draining = (async () => {
    let refusedAny = false;
    try {
      while (queue.length && !authPaused && backend.mode === 'sheet') {
        const item = queue[0];
        set({ save: saveStatus(lastError ? 'waiting' : 'saving') });
        const extra = { saveId: item.id };
        if (backendVersion() >= 20 && item.guard && item.guard.length) extra.guard = item.guard;
        const b = backend;
        let data;
        mutationSeq += 1;
        sendingNow = true;
        try {
          data = await b.batchQueued(item.ops, extra);
        } catch (e) {
          if (b !== backend) break;
          if (e.code === 'auth') {
            authPaused = true;
            lastError = e.message;
            set({ tables: display(), save: saveStatus() });
            break;
          }
          if (isRefusal(e)) {
            refusedAny = true;
            await refuse(item, e);
            continue;
          }
          lastError = e.message || 'Not sent yet';
          set({ save: saveStatus('waiting') });
          scheduleRetry();
          break;
        } finally {
          sendingNow = false;
          mutationSeq += 1;
        }
        if (b !== backend || queue[0] !== item) break;
        const before = new Map();
        for (const op of data.ops || []) if (op.op === 'upsert') for (const r of op.rows || []) { const old = (confirmed[op.table] || []).find((x) => x.id === r.id); before.set(`${op.table}:${r.id}`, String((old && old.updated_at) || '')); }
        confirmed = applyOps(confirmed, data.ops && data.ops.length ? data.ops : item.ops);
        queue = queue.slice(1);
        moveGuards(data.ops, before, item.guard);
        if (data.repeated) known = null; // sent twice (the first answer was lost): load in full next time
        lastError = '';
        retries = 0;
        await persistQueue();
        set({ tables: display(), save: saveStatus(queue.length ? 'saving' : 'saved') });
        keepCopySoon(confirmed, state.meta, known);
      }
    } finally {
      draining = null;
    }
    if (syncAfterSend) {
      syncAfterSend = false;
      sync();
    }
    if (!queue.length && state.save.phase === 'saved') {
      if (state.status.error) sync(); // the Sheet answers again: clear the old "No connection" banner
      if (savedTimer) clearTimeout(savedTimer);
      savedTimer = setTimeout(() => { if (!queue.length && state.save.phase === 'saved') set({ save: saveStatus('idle') }); }, 2500);
    }
    if (refusedAny) sync();
  })();
  return draining;
}

// Waits until the queue is empty. Throws when an edit can't be sent now (no signal, or the key is not accepted).
async function flushQueue() {
  if (!queue.length || backend.mode !== 'sheet') return;
  await drain();
  if (queue.length) throw new Error(lastError || 'Earlier changes are not saved yet. Try again when they are.');
}

// The Retry button of the indicator, and the signal coming back.
export function retrySaves() {
  retries = 0;
  if (queue.length) return drain();
  return Promise.resolve();
}

export function dismissRefused(id) {
  refusedList = refusedList.filter((r) => r.id !== id);
  persistQueue().catch(() => {});
  set({ save: saveStatus() });
}

// "Open" on the banner: the editor opens again with the refused edits (taken once by the editor).
export function setReopenDraft(reopen) {
  reopenDraft = reopen && reopen.draft ? reopen : null;
}
export function takeDraft(kind, id) {
  if (!reopenDraft || reopenDraft.kind !== kind || reopenDraft.id !== id) return null;
  const d = reopenDraft.draft;
  reopenDraft = null;
  return d;
}

// Edits made on this device that the Sheet does not have yet (Settings asks before switching Sheets).
export const unsentEdits = () => queue.length;

// A save's own toast ("Fabric saved"): only where the save waited for the Sheet (demo mode). A queued edit shows in
// the save indicator instead (Saving… / Saved / Not saved), so the toast never says saved before the Sheet has it.
function savedToast(message) {
  if (backend.mode !== 'sheet') toast(message);
}
const fabricName = (id, idx = getIndex()) => (idx.fabricsById[id] ? fabricLabel(idx.fabricsById[id]) : 'A fabric');
const yarnName = (id, idx = getIndex()) => (idx.yarnsById[id] ? idx.yarnsById[id].name : 'A yarn');

export const backendMode = () => backend.mode;

// Who this device is signed in as, from the Sheet: { name, role: 'owner' | 'editor' }, or null.
export const me = () => (backend.mode === 'sheet' && state.meta && state.meta.me) || null;
export const fetchLog = (limit) => backend.log(limit);
export const people = {
  list: () => backend.people(),
  add: (name) => backend.addPerson(name),
  rename: (id, name) => backend.renamePerson(id, name),
  remove: (id) => backend.removePerson(id),
};

// ---------- domain actions ----------

// beams: optional [{ loom_group_id, beam_length_m }]. Left out = keep as is (except for units the fabric no longer has).
// The rows (fabricOps) and the sending (commit) are split (1.37.0, S2), so the chat builds its rows with the same code.
// reeds (1.43.0): optional [{ id?, reed_count, ends_per_dent, is_default }]. Given: the fabric's FabricReeds rows become
// these and Fabrics.reed the default's text. Left out: the rows are not touched and the Sheet's reed text is written back
// as it is (unless the caller changed fabric.reed itself, e.g. the Chatbot with a text that is not a reed count).
// job (1.48.0): optional outside warping charge { basis, rate, date }: adds a dated WarpJobs row when it changes what applies
// on that date. Left out = the charge and its history are not touched.
export function fabricOps(fabric, lines, unitIds, beams, idx = getIndex(), reeds, job) {
  const shown = fabric && fabric.id ? idx.fabricsById[fabric.id] : null;
  fabric = baseFabric(fabric);
  const isNew = !fabric.id || !idx.fabricsById[fabric.id];
  const f = { ...fabric, id: fabric.id || newId('f'), created_at: fabric.created_at || new Date().toISOString() };
  const reedOps = [];
  if (reeds === undefined) {
    if (shown && String(f.reed ?? '') === String(shown.reed ?? '')) f.reed = shown.reed_sheet ?? '';
  } else {
    const err = reedListError(reeds);
    if (err) throw new Error(err);
    const old = (idx.reedsByFabric && idx.reedsByFabric[f.id]) || [];
    const taken = new Set();
    const pickId = (r) => {
      const byId = r.id && old.find((o) => o.id === r.id && !taken.has(o.id));
      const byCount = old.find((o) => !taken.has(o.id) && num(o.reed_count) === reedCount(r.reed_count) && !reeds.some((x) => x !== r && x.id === o.id));
      const hit = byId || byCount;
      if (hit) { taken.add(hit.id); return hit.id; }
      return newId('fr');
    };
    const defAt = Math.max(0, reeds.findIndex((r) => r.is_default === true || truthy(r.is_default)));
    const order = reeds.map((r, i) => ({ r, def: i === defAt })).sort((a, b) => Number(b.def) - Number(a.def));
    const rows = order.map(({ r, def }, i) => ({ id: pickId(r), fabric_id: f.id, reed_count: reedCount(r.reed_count), ends_per_dent: String(r.ends_per_dent ?? '').trim(), is_default: def, sort: i + 1 }));
    // only rows that change are sent (the backend skips unchanged ones anyway; this keeps the Change log quiet)
    const same = (a, o) => num(o.reed_count) === a.reed_count && String(o.ends_per_dent ?? '').trim() === a.ends_per_dent && truthy(o.is_default) === a.is_default && (num(o.sort) ?? 0) === a.sort;
    const changed = rows.filter((a) => { const o = old.find((x) => x.id === a.id); return !o || !same(a, o); });
    const keepR = new Set(rows.map((r) => r.id));
    const dropR = old.filter((o) => !keepR.has(o.id)).map((o) => o.id);
    if (dropR.length) reedOps.push({ op: 'delete', table: 'FabricReeds', ids: dropR });
    if (changed.length) reedOps.push({ op: 'upsert', table: 'FabricReeds', rows: changed });
    f.reed = rows.length ? reedText(rows[0].reed_count, rows[0].ends_per_dent) : '';
  }
  const oldLines = idx.linesByFabric[f.id] || [];
  const keep = lines.map((l, i) => ({ ...l, id: l.id || newId('l'), fabric_id: f.id, sort: i + 1 }));
  const keepIds = new Set(keep.map((l) => l.id));
  const dropLines = oldLines.filter((l) => !keepIds.has(l.id)).map((l) => l.id);
  const oldAssign = idx.assignmentsByFabric[f.id] || [];
  const wanted = new Set(unitIds);
  const dropAssign = oldAssign.filter((a) => !wanted.has(a.unit_id)).map((a) => a.id);
  const have = new Set(oldAssign.map((a) => a.unit_id));
  const addAssign = [...wanted].filter((u) => !have.has(u)).map((u) => ({ id: newId('a'), fabric_id: f.id, unit_id: u }));
  const ops = [{ op: 'upsert', table: 'Fabrics', rows: [f] }, { op: 'upsert', table: 'FabricYarns', rows: keep }];
  // a new price or sale date goes into the sale rate history
  ops.push(...saleSaveOps(isNew ? undefined : (idx.tables.Fabrics || []).find((x) => x.id === f.id), f, idx.saleRatesByFabric[f.id] || []));
  if (dropLines.length) ops.push({ op: 'delete', table: 'FabricYarns', ids: dropLines });
  if (addAssign.length) ops.push({ op: 'upsert', table: 'Assignments', rows: addAssign });
  if (dropAssign.length) ops.push({ op: 'delete', table: 'Assignments', ids: dropAssign });
  const wantedGroups = new Set([...wanted].flatMap((u) => (idx.loomGroupsByUnit[u] || []).map((g) => g.id)));
  const oldBeams = idx.beamsByFabric[f.id] || [];
  if (beams === undefined) {
    const dropB = oldBeams.filter((b) => !wantedGroups.has(b.loom_group_id)).map((b) => b.id);
    if (dropB.length) ops.push({ op: 'delete', table: 'FabricBeams', ids: dropB });
  } else {
    const want = beams.filter((b) => wantedGroups.has(b.loom_group_id) && num(b.beam_length_m) !== null);
    const rows = want.map((b) => {
      const old = oldBeams.find((o) => o.loom_group_id === b.loom_group_id);
      return { id: old ? old.id : newId('fb'), fabric_id: f.id, loom_group_id: b.loom_group_id, beam_length_m: num(b.beam_length_m) };
    });
    const keepB = new Set(rows.map((r) => r.id));
    const dropB = oldBeams.filter((b) => !keepB.has(b.id)).map((b) => b.id);
    if (rows.length) ops.push({ op: 'upsert', table: 'FabricBeams', rows });
    if (dropB.length) ops.push({ op: 'delete', table: 'FabricBeams', ids: dropB });
  }
  ops.push(...reedOps);
  if (job !== undefined) ops.push(...warpJobSaveOps(f.id, job, idx));
  return { ops, id: f.id, isNew };
}

// The Chatbot's reed rows (1.43.0, design section 9): made by fixed code from the reed text the chat saves. Undefined when
// the text is the fabric's own (rows untouched) or does not start with a reed count (stored as written, rows untouched).
// Every case adds or changes a row; none removes one.
export function chatReeds(fabric, idx = getIndex()) {
  const shown = fabric && fabric.id ? idx.fabricsById[fabric.id] : null;
  const text = String((fabric && fabric.reed) ?? '').trim();
  if (!text || (shown && text === String(shown.reed ?? '').trim())) return undefined;
  return textToReeds(text, shown ? reedsOf(shown.id, idx) : []) || undefined;
}

// meta.warpJob (1.48.0): an outside warping charge to add with this save (see fabricOps).
// meta (1.47.0): { label, reopen, draft, quiet } for an edit of a fabric already in the Sheet (queued); a new fabric waits.
// draft: the editor's own state, so a refused save can open the editor again with the edits.
export async function saveFabric(fabric, lines, unitIds, beams, reeds, meta = {}) {
  const idx = getIndex();
  const { ops, id, isNew } = fabricOps(fabric, lines, unitIds, beams, idx, reeds, canWarpJob() ? meta.warpJob : undefined);
  if (isNew) {
    await commit(ops);
    toast('Fabric added');
    return id;
  }
  const label = meta.label || `Changes to ${fabricLabel({ ...idx.fabricsById[id], ...fabric })}`;
  const reopen = meta.reopen || (meta.draft ? { kind: 'fabric', id, path: `/fabric/${id}/edit`, draft: meta.draft } : { path: `/fabric/${id}` });
  await queueSave(ops, { label, reopen });
  if (!meta.quiet) savedToast('Fabric saved');
  return id;
}

export async function setAssignments(fabricId, unitIds) {
  const idx = getIndex();
  const fabric = idx.fabricsById[fabricId];
  const lines = idx.linesByFabric[fabricId] || [];
  await saveFabric(fabric, lines, unitIds, undefined, undefined, { label: `Units of ${fabricName(fabricId, idx)}` });
}

// A name whose key is free (1.37.0, B1): "X (copy)", then "X (copy 2)", "X (copy 3)" … so Duplicate twice never collides.
export function copyName(base, rs, finish, fabrics) {
  const taken = new Set(fabrics.map((f) => fabricKeyText(f.base_name ?? f.name, f.reed_space_in, f.finish)));
  const clean = String(base || '').replace(/(?: \(copy(?: \d+)?\))+$/, '');
  for (let n = 1; n < 100; n++) {
    const name = n === 1 ? `${clean} (copy)` : `${clean} (copy ${n})`;
    if (!taken.has(fabricKeyText(name, rs, finish))) return name;
  }
  return `${clean} (copy ${Date.now()})`;
}

export async function duplicateFabric(fabricId) {
  const idx = getIndex();
  const src = idx.fabricsById[fabricId];
  const lines = (idx.linesByFabric[fabricId] || []).map(({ id, fabric_id, updated_at, updated_by, ...rest }) => rest);
  const units = (idx.assignmentsByFabric[fabricId] || []).map((a) => a.unit_id);
  const beams = (idx.beamsByFabric[fabricId] || []).map((b) => ({ loom_group_id: b.loom_group_id, beam_length_m: b.beam_length_m }));
  const { id, created_at, updated_at, updated_by, created_by, ...rest } = src;
  return saveFabric({ ...rest, base_name: undefined, name: copyName(src.base_name ?? src.name, src.reed_space_in, src.finish, Object.values(idx.fabricsById)) }, lines, units, beams, copyReeds(fabricId, idx), { warpJob: copyWarpJob(fabricId, idx) });
}

// A copy's reeds (1.43.0): the source's reed rows as they are; a source with text and no rows gives a copy with text
// and no rows (undefined = the copy's reed text is the source's, untouched).
export function copyReeds(fabricId, idx = getIndex()) {
  const rows = (idx.reedsByFabric && idx.reedsByFabric[fabricId]) || [];
  return rows.length ? rows.map((r, i) => ({ reed_count: num(r.reed_count), ends_per_dent: String(r.ends_per_dent ?? ''), is_default: i === 0 })) : undefined;
}

// Name for a copy at a new RS: the stored name without its RS, or "(copy)" if that name + RS is taken (same key as the backend).
function rsCopyName(fabric, oldRs, newRs, fabrics) {
  const base = stripRs(fabric.base_name ?? fabric.name, oldRs);
  const taken = fabrics.some((f) => fabricKeyText(f.base_name ?? f.name, f.reed_space_in, f.finish) === fabricKeyText(base, newRs, fabric.finish));
  return taken ? copyName(base, newRs, fabric.finish, fabrics) : base;
}

// What "Duplicate for new RS" will create: warp ends and greige width scale with RS;
// the sale rate is the one entered, or scaled with RS.
export function rsCopyPlan(fabricId, newRs, price) {
  const idx = getIndex();
  const fabric = idx.fabricsById[fabricId];
  const oldRs = num(fabric.reed_space_in);
  const k = oldRs ? newRs / oldRs : null;
  const oldPrice = num(fabric.price);
  const width = num(fabric.greige_width_in);
  const lines = (idx.linesByFabric[fabricId] || []).map(({ id, fabric_id, updated_at, updated_by, ...rest }) => rest);
  return {
    fabric,
    oldRs,
    price: price !== null ? price : oldPrice === null || k === null ? null : Math.round(oldPrice * k * 100) / 100,
    width: width === null || k === null ? null : Math.round(width * k * 100) / 100,
    warp: lines.filter((l) => l.side === 'warp').map((l) => ({
      name: (idx.yarnsById[l.yarn_id] || {}).name || 'Yarn',
      from: num(l.ends),
      to: num(l.ends) === null || k === null ? null : Math.round(num(l.ends) * k),
    })),
    lines: lines.map((l) => (l.side === 'warp' && num(l.ends) !== null && k !== null ? { ...l, ends: Math.round(num(l.ends) * k) } : l)),
    units: (idx.assignmentsByFabric[fabricId] || []).map((a) => a.unit_id),
    beams: (idx.beamsByFabric[fabricId] || []).map((b) => ({ loom_group_id: b.loom_group_id, beam_length_m: b.beam_length_m })),
    reeds: copyReeds(fabricId, idx),
    name: oldRs ? rsCopyName(fabric, oldRs, newRs, Object.values(idx.fabricsById)) : '',
  };
}

export async function duplicateForRs(fabricId, newRs, price) {
  const plan = rsCopyPlan(fabricId, newRs, price);
  const { id, created_at, updated_at, updated_by, created_by, ...rest } = plan.fabric;
  return saveFabric(
    { ...rest, base_name: undefined, name: plan.name, reed_space_in: newRs, price: plan.price ?? '', greige_width_in: plan.width ?? rest.greige_width_in ?? '' },
    plan.lines,
    plan.units,
    plan.beams,
    plan.reeds,
    { warpJob: copyWarpJob(fabricId, getIndex()) },
  );
}

// Delete from the fabric page. With backend v17 (or demo) it goes through chatDelete, so every row is copied to the
// hidden Deleted tab first and the owner can restore it for 30 days (X13); an older script takes the old path.
export async function deleteFabric(fabricId) {
  const idx = getIndex();
  if (canChat()) {
    const f = idx.fabricsById[fabricId];
    await chatDeleteItem({ kind: 'fabric', id: fabricId, from: 'page', updatedAt: f ? f.updated_at || '' : undefined, deleteId: newId('d') });
    toast('Fabric deleted');
    return;
  }
  const ops = [
    { op: 'delete', table: 'FabricYarns', ids: (idx.linesByFabric[fabricId] || []).map((l) => l.id) },
    { op: 'delete', table: 'Assignments', ids: (idx.assignmentsByFabric[fabricId] || []).map((a) => a.id) },
    { op: 'delete', table: 'FabricBeams', ids: (idx.beamsByFabric[fabricId] || []).map((b) => b.id) },
    { op: 'delete', table: 'SaleRates', ids: (idx.saleRatesByFabric[fabricId] || []).map((r) => r.id) },
    { op: 'delete', table: 'FabricReeds', ids: ((idx.reedsByFabric || {})[fabricId] || []).map((r) => r.id) },
    { op: 'delete', table: 'WarpJobs', ids: ((idx.warpJobsByFabric || {})[fabricId] || []).map((r) => r.id) },
    { op: 'delete', table: 'Fabrics', ids: [fabricId] },
  ].filter((o) => o.ids.length);
  await flushQueue();
  for (const p of idx.photosByFabric[fabricId] || []) await backend.deletePhoto(p);
  await commit(ops);
  if ((idx.photosByFabric[fabricId] || []).length) await refresh();
  toast('Fabric deleted');
}

export const FUTURE_RATE = "A yarn rate can't be dated after today.";

// The rate row a new master rate writes (R7, R8): a new row, or the row already on that date, changed.
// reviewed_on: today when "Rate from" is before today (a backdated rate counts as checked today), blank when it is today.
export function newRateRow(yarnId, rate, rateDate, idx = getIndex(), now = today()) {
  const date = rateDate || now;
  if (date > now) throw new Error(FUTURE_RATE);
  const existing = (idx.ratesByYarn[yarnId] || []).find((r) => String(r.effective_date || '').slice(0, 10) === date) || null;
  const row = { id: existing ? existing.id : newId('r'), yarn_id: yarnId, rate: Number(rate), effective_date: date, reviewed_on: date < now ? now : '' };
  return { row, existing };
}

// The yarn's rows: the yarn and, for a base yarn with a rate, its dated rate row (1.37.0: split from saveYarn, S2).
// 1.45.0: every save of a TPM yarn builds its name from the base yarn, TPM and twist (tpmYarnName), whatever screen it comes
// from. pendingNames: { yarnId: name } for a base yarn saved in the same write (the Chatbot's new base yarn).
// Renaming a base yarn renames its TPM yarns in the same write.
export function yarnOps(yarn, rate, rateDate, idx = getIndex(), pendingNames = {}) {
  const y = { ...yarn, id: yarn.id || newId('y') };
  const baseName = (id) => pendingNames[id] ?? ((idx.yarnsById || {})[id] || {}).name;
  if (isTpm(y)) {
    const built = tpmYarnName(baseName(y.base_yarn_id), y.tpm, y.twist);
    if (built) y.name = built;
  }
  const rows = [y];
  const was = (idx.yarnsById || {})[y.id];
  if (!isTpm(y) && was && String(was.name) !== String(y.name)) {
    for (const c of Object.values(idx.yarnsById || {})) {
      if (!isTpm(c) || c.base_yarn_id !== y.id) continue;
      const name = tpmYarnName(y.name, c.tpm, c.twist);
      if (name && name !== c.name) rows.push({ ...c, name });
    }
  }
  const ops = [{ op: 'upsert', table: 'Yarns', rows }];
  if (yarn.kind !== 'tpm' && rate !== null && rate !== undefined && rate !== '') {
    ops.push({ op: 'upsert', table: 'YarnRates', rows: [newRateRow(y.id, rate, rateDate, idx).row] });
  }
  return { ops, id: y.id };
}

// Quick calculator push (1.46.0): new yarns and the fabric in one write, so a failed save leaves nothing half done.
// plan: calcTool.pushPlan's { yarns: [{ yarn, rate, rateDate }], fabric, lines, unitIds }. Returns the new fabric id.
export function calcPushOps(plan, idx = getIndex()) {
  const ops = [];
  const pendingNames = Object.fromEntries(plan.yarns.map((ny) => [ny.yarn.id, ny.yarn.name]));
  for (const ny of plan.yarns) ops.push(...yarnOps(ny.yarn, ny.rate, ny.rateDate, idx, pendingNames).ops);
  const f = fabricOps(plan.fabric, plan.lines, plan.unitIds, undefined, idx, undefined, canWarpJob() ? plan.warpJob : undefined);
  ops.push(...f.ops);
  return { ops, id: f.id };
}

export async function saveCalcToMaster(plan) {
  const { ops, id } = calcPushOps(plan);
  await commit(ops);
  toast(plan.yarns.length ? `Fabric and ${plan.yarns.length} yarn${plan.yarns.length === 1 ? '' : 's'} added` : 'Fabric added');
  return id;
}

// meta (1.47.0): as saveFabric's. An edit of a yarn already in the Sheet is queued; a new yarn waits.
export async function saveYarn(yarn, rate, rateDate, meta = {}) {
  const idx = getIndex();
  const { ops, id } = yarnOps(yarn, rate, rateDate, idx);
  if (!yarn.id || !idx.yarnsById[yarn.id]) {
    await commit(ops);
    toast('Yarn added');
    return id;
  }
  const label = meta.label || `Changes to ${String((ops[0].rows[0] || {}).name || yarn.name || 'a yarn')}`;
  const reopen = meta.reopen || (meta.draft ? { kind: 'yarn', id, path: `/yarn/${id}`, draft: meta.draft } : { path: `/yarn/${id}` });
  await queueSave(ops, { label, reopen });
  savedToast('Yarn saved');
  return id;
}

// ---------- yarn rate review (1.36.0) ----------

export const OLD_SCRIPT_REVIEW = 'Update the script in your Google Sheet to review rates.';
export const RATE_GONE = 'This rate was changed on another device. The list is up to date now.';

// The review limit in days (Settings, stored with the Sheet; 30 when the Sheet sends none).
export const reviewDaysNow = () => reviewDays(state.meta);
// Reviewing needs backend v16 (meta.backend; a Sheet that sends none is older).
export const canReview = () => backend.mode === 'demo' || (num(state.meta && state.meta.backend) ?? 0) >= 16;

async function commitReview(ops, label = 'A rate review') {
  if (!canReview()) throw new Error(OLD_SCRIPT_REVIEW);
  try {
    await queueSave(ops, { label, reopen: { path: '/yarns/review' } });
  } catch (e) {
    if (/That rate no longer exists/.test(e.message || '')) {
      await refresh();
      throw new Error(RATE_GONE);
    }
    throw e;
  }
}

// Same rate (R6): writes reviewed_on on the rate row in use, nothing else. date: today, or a day from the rate's
// "Rate from" date up to today. Returns what Undo needs.
export async function confirmRate(yarnId, date) {
  const idx = getIndex();
  const now = today();
  const d = date || now;
  const row = masterRateRow(yarnId, idx);
  if (!row) throw new Error('This yarn has no rate to check.');
  const from = String(row.effective_date || '').slice(0, 10);
  if (from && from > now) throw new Error('This rate is dated after today. Fix its date on the yarn page.');
  if (d > now) throw new Error("A check can't be dated after today.");
  if (from && d < from) throw new Error(`Pick a day from ${fmt.date(from)} (the rate's date) to today.`);
  const prev = String(row.reviewed_on || '');
  await commitReview([{ op: 'upsert', table: 'YarnRates', rows: [{ id: row.id, reviewed_on: d }] }], `Rate check of ${yarnName(yarnId, idx)}`);
  return { kind: 'same', yarnId, rowId: row.id, prev, date: d };
}

// Puts reviewed_on back as it was (Undo of Same rate), or clears it (Remove check on the yarn page).
export async function setRateCheck(rowId, reviewedOn) {
  await commitReview([{ op: 'upsert', table: 'YarnRates', rows: [{ id: rowId, reviewed_on: reviewedOn || '' }] }]);
}

// New rate from the review screen (R7): any day up to today, not before the rate in use. Returns what Undo needs.
export async function saveReviewedRate(yarnId, rate, date) {
  const idx = getIndex();
  const now = today();
  const d = date || now;
  const n = num(rate);
  if (n === null || n <= 0) throw new Error('Enter the rate per kg');
  if (d > now) throw new Error(FUTURE_RATE);
  const inUse = masterRateRow(yarnId, idx);
  const from = inUse ? String(inUse.effective_date || '').slice(0, 10) : '';
  if (from && from <= now && d < from) throw new Error(`Pick a day from ${fmt.date(from)} (the rate in use) to today.`);
  const { row, existing } = newRateRow(yarnId, Math.round(n * 100) / 100, d, idx, now);
  await commitReview([{ op: 'upsert', table: 'YarnRates', rows: [row] }], `Rate of ${yarnName(yarnId, idx)}`);
  return { kind: 'new', yarnId, rowId: row.id, created: !existing, prev: existing ? { rate: existing.rate, reviewed_on: String(existing.reviewed_on || '') } : null };
}

// Undo of a review done in this visit (R11).
export async function undoReview(done) {
  if (done.kind === 'same') return setRateCheck(done.rowId, done.prev);
  if (done.created) return commitReview([{ op: 'delete', table: 'YarnRates', ids: [done.rowId] }]);
  return commitReview([{ op: 'upsert', table: 'YarnRates', rows: [{ id: done.rowId, rate: done.prev.rate, reviewed_on: done.prev.reviewed_on }] }]);
}

// The review list and the fabrics it touches, worked out once per data change, limit and day.
let reviewCache = {};
export function reviewInfo(idx = getIndex()) {
  const days = reviewDaysNow();
  const now = today();
  if (reviewCache.idx !== idx || reviewCache.days !== days || reviewCache.now !== now) {
    reviewCache = { idx, days, now, list: reviewList(idx, now, days), fabrics: fabricsToReview(idx, now, days) };
  }
  return reviewCache;
}

// Owner only (Settings): the number of days after which a rate needs review.
export async function setReviewDays(days) {
  const n = num(days);
  if (n === null || Math.round(n) !== n || n < 7 || n > 365) throw new Error('Enter whole days from 7 to 365.');
  if (!canReview()) throw new Error(OLD_SCRIPT_REVIEW);
  await backend.setReviewDays(n);
  if (backend.mode === 'demo') set({ meta: { ...state.meta, reviewDays: n } });
  else await refresh();
  toast(`Yarn rates are reviewed after ${n} days`);
}

export function yarnUsage(yarnId) {
  const idx = getIndex();
  const fabrics = new Set((idx.tables.FabricYarns || []).filter((l) => l.yarn_id === yarnId).map((l) => l.fabric_id));
  const tpmChildren = (idx.tables.Yarns || []).filter((y) => y.base_yarn_id === yarnId);
  return { fabrics: fabrics.size, tpmChildren: tpmChildren.length };
}

// Deletes sale rate history rows. Deleting the rate in use brings back the next older one (price and sale date).
export async function deleteSaleRates(fabricId, ids) {
  const idx = getIndex();
  const fabric = (idx.tables.Fabrics || []).find((x) => x.id === fabricId);
  if (!fabric) return;
  const plan = saleDeletePlan(fabric, idx.saleRatesByFabric[fabricId] || [], ids);
  if (!plan.ops.length) return;
  await commit(plan.ops);
  const n = plan.ops[0].ids.length;
  toast(n === 1 ? 'Sale rate deleted' : `${n} sale rates deleted`);
}

// ---------- outside warping (1.48.0, backend v21) ----------
export const canWarpJob = () => backend.mode === 'demo' || backendVersion() >= 21;

// Adds a dated charge ({ basis: 'kg' | 'metre' | 'in-house', rate, date }) to a fabric's history. An edit of a fabric
// already in the Sheet, so it shows at once and goes through the queue. Returns false when nothing changes.
export async function saveWarpJob(fabricId, job) {
  if (!canWarpJob()) throw new Error(OLD_SCRIPT_WARP_JOB);
  const idx = getIndex();
  if (!idx.fabricsById[fabricId]) throw new Error('That fabric no longer exists.');
  const ops = warpJobSaveOps(fabricId, job, idx);
  if (!ops.length) return false;
  await queueSave(ops, { label: `Outside warping of ${fabricName(fabricId, idx)}`, reopen: { path: `/fabric/${fabricId}` } });
  savedToast('Outside warping saved');
  return true;
}

// Deletes charges from the history. Deleting the one in use brings back the one before it (waits for the Sheet, as sale rates do).
export async function deleteWarpJobs(fabricId, ids) {
  const have = new Set(((getIndex().warpJobsByFabric || {})[fabricId] || []).map((r) => r.id));
  const list = ids.filter((id) => have.has(id));
  if (!list.length) return;
  await commit([{ op: 'delete', table: 'WarpJobs', ids: list }]);
  toast(list.length === 1 ? 'Outside warping charge deleted' : `${list.length} outside warping charges deleted`);
}

export async function deleteRates(ids) {
  if (!ids.length) return;
  await commit([{ op: 'delete', table: 'YarnRates', ids }]);
  toast(ids.length === 1 ? 'Rate deleted' : `${ids.length} rates deleted`);
}

export async function deleteYarn(yarnId) {
  const idx = getIndex();
  if (canChat()) {
    const y = idx.yarnsById[yarnId];
    await chatDeleteItem({ kind: 'yarn', id: yarnId, from: 'page', updatedAt: y ? y.updated_at || '' : undefined, deleteId: newId('d') });
    toast('Yarn deleted');
    return;
  }
  await commit([
    { op: 'delete', table: 'YarnRates', ids: (idx.ratesByYarn[yarnId] || []).map((r) => r.id) },
    { op: 'delete', table: 'TfoSpeeds', ids: (idx.tables.TfoSpeeds || []).filter((s) => s.yarn_id === yarnId).map((s) => s.id) },
    { op: 'delete', table: 'Yarns', ids: [yarnId] },
  ].filter((o) => o.ids.length));
  toast('Yarn deleted');
}

// stock (1.43.0): optional [{ id?, width_cm, reed_count, qty }], the unit's whole reed stock. Left out = keep as is.
// Either way, stock of a loom width the unit no longer has goes (the edit screen's confirm says so).
export function unitStockOps(unitId, loomGroups, stock, idx = getIndex()) {
  const widths = new Set(loomGroups.map((g) => num(g.reed_width_cm)).filter((w) => w !== null));
  const old = (idx.reedStockByUnit && idx.reedStockByUnit[unitId]) || [];
  const ops = [];
  if (stock === undefined) {
    const drop = old.filter((r) => !widths.has(num(r.width_cm))).map((r) => r.id);
    if (drop.length) ops.push({ op: 'delete', table: 'ReedStock', ids: drop });
    return ops;
  }
  const seen = new Set();
  const rows = [];
  for (const r of stock) {
    const w = num(r.width_cm);
    if (!widths.has(w)) continue;
    const c = reedCount(r.reed_count);
    if (c === null) throw new Error(`A reed count is a whole number from 20 to 200 (${String(r.reed_count ?? '').trim() || 'blank'})`);
    const qRaw = String(r.qty ?? '').trim();
    const q = /^\d+$/.test(qRaw) ? Number(qRaw) : null;
    if (q === null) throw new Error(`Reeds of ${c} at ${w} cm: enter a whole number of 0 or more`);
    const k = `${w}#${c}`;
    if (seen.has(k)) throw new Error(`Reed ${c} is twice in the ${w} cm stock`);
    seen.add(k);
    const have = old.find((o) => num(o.width_cm) === w && num(o.reed_count) === c);
    rows.push({ id: (r.id && old.some((o) => o.id === r.id) ? r.id : null) || (have && have.id) || newId('rs'), unit_id: unitId, width_cm: w, reed_count: c, qty: q });
  }
  const keep = new Set(rows.map((r) => r.id));
  const drop = old.filter((o) => !keep.has(o.id)).map((o) => o.id);
  const changed = rows.filter((r) => { const o = old.find((x) => x.id === r.id); return !o || num(o.width_cm) !== r.width_cm || num(o.reed_count) !== r.reed_count || num(o.qty) !== r.qty; });
  if (drop.length) ops.push({ op: 'delete', table: 'ReedStock', ids: drop });
  if (changed.length) ops.push({ op: 'upsert', table: 'ReedStock', rows: changed });
  return ops;
}

export async function saveUnit(unit, loomGroups, tfoTypes, stock, meta = {}) {
  const idx = getIndex();
  const u = { ...unit, id: unit.id || newId('u'), has_tfo: truthy(unit.has_tfo) };
  const lg = loomGroups.map((g) => ({ ...g, id: g.id || newId('lg'), unit_id: u.id }));
  const tt = tfoTypes.filter((t) => String(t.name || '').trim()).map((t) => ({ ...t, id: t.id || newId('tt'), unit_id: u.id }));
  const dropLg = (idx.loomGroupsByUnit[u.id] || []).filter((g) => !lg.some((x) => x.id === g.id)).map((g) => g.id);
  const dropTt = (idx.tfoTypesByUnit[u.id] || []).filter((t) => !tt.some((x) => x.id === t.id)).map((t) => t.id);
  const dropSp = (idx.speedsByUnit[u.id] || []).filter((s) => dropTt.includes(s.tfo_type_id)).map((s) => s.id);
  const ops = [{ op: 'upsert', table: 'Units', rows: [u] }];
  if (lg.length) ops.push({ op: 'upsert', table: 'LoomGroups', rows: lg });
  if (tt.length) ops.push({ op: 'upsert', table: 'TfoTypes', rows: tt });
  if (dropLg.length) ops.push({ op: 'delete', table: 'LoomGroups', ids: dropLg });
  if (dropSp.length) ops.push({ op: 'delete', table: 'TfoSpeeds', ids: dropSp });
  if (dropTt.length) ops.push({ op: 'delete', table: 'TfoTypes', ids: dropTt });
  const dropFb = (idx.tables.FabricBeams || []).filter((b) => dropLg.includes(b.loom_group_id)).map((b) => b.id);
  if (dropFb.length) ops.push({ op: 'delete', table: 'FabricBeams', ids: dropFb });
  ops.push(...unitStockOps(u.id, lg, stock, idx));
  // 1.47.0: an edit of a unit already in the Sheet is queued; a new unit waits
  if (!unit.id || !idx.unitsById[unit.id]) {
    await commit(ops);
    toast('Unit added');
    return u.id;
  }
  await queueSave(ops, { label: `Changes to ${u.name || 'a unit'}`, reopen: meta.draft ? { kind: 'unit', id: u.id, path: `/unit/${u.id}/edit`, draft: meta.draft } : { path: `/unit/${u.id}` } });
  savedToast('Unit saved');
  return u.id;
}

export async function deleteUnit(unitId) {
  const idx = getIndex();
  await commit([
    { op: 'delete', table: 'Assignments', ids: (idx.assignmentsByUnit[unitId] || []).map((a) => a.id) },
    { op: 'delete', table: 'FabricBeams', ids: (idx.tables.FabricBeams || []).filter((b) => (idx.loomGroupsByUnit[unitId] || []).some((g) => g.id === b.loom_group_id)).map((b) => b.id) },
    { op: 'delete', table: 'TfoSpeeds', ids: (idx.speedsByUnit[unitId] || []).map((s) => s.id) },
    { op: 'delete', table: 'ReedStock', ids: ((idx.reedStockByUnit || {})[unitId] || []).map((r) => r.id) },
    { op: 'delete', table: 'TfoTypes', ids: (idx.tfoTypesByUnit[unitId] || []).map((t) => t.id) },
    { op: 'delete', table: 'LoomGroups', ids: (idx.loomGroupsByUnit[unitId] || []).map((g) => g.id) },
    { op: 'delete', table: 'Units', ids: [unitId] },
  ].filter((o) => o.ids.length));
  toast('Unit deleted');
}

export async function saveSpeed(speed) {
  const idx = getIndex();
  const dupe = (idx.speedsByUnit[speed.unit_id] || []).find((s) => s.id !== speed.id && s.yarn_id === speed.yarn_id && s.tfo_type_id === speed.tfo_type_id);
  const row = { ...speed, id: speed.id || (dupe && dupe.id) || newId('sp') };
  await queueSave([{ op: 'upsert', table: 'TfoSpeeds', rows: [row] }], { label: `TFO speed of ${yarnName(row.yarn_id, idx)}`, reopen: { path: `/unit/${row.unit_id}` } });
  savedToast('Speed saved');
}

// Planner "Save to master" (1.39.0). A loom RPM typed in a plan becomes the master RPM of every fabric in that quality
// (a greige fabric and its RFD copies share one Planner row): field is 'loom_rpm' (190 cm) or 'loom_rpm_dp' (280 cm).
// One write for all of them.
export async function saveLoomRpmToMaster(fabricIds, field, rpm) {
  const n = num(rpm);
  if (n === null || n <= 0) throw new Error('RPM must be a number above zero');
  if (field !== 'loom_rpm' && field !== 'loom_rpm_dp') throw new Error('Unknown RPM field');
  const idx = getIndex();
  const ops = [];
  for (const id of fabricIds) {
    const f = idx.fabricsById[id];
    if (!f) continue;
    const lines = idx.linesByFabric[id] || [];
    const units = (idx.assignmentsByFabric[id] || []).map((a) => a.unit_id);
    ops.push(...fabricOps({ ...f, [field]: n }, lines, units).ops);
  }
  if (!ops.length) throw new Error('Fabric not found');
  await queueSave(ops, { label: `Loom RPM of ${fabricName(fabricIds[0], idx)}`, reopen: { path: '/planner' } });
  savedToast('Loom RPM saved to master');
}

// A TFO RPM typed in a plan becomes the unit's TFO speed for that yarn on that TFO type (its efficiency is kept).
export async function saveTfoRpmToMaster(unitId, yarnId, typeId, rpm) {
  const n = num(rpm);
  if (n === null || n <= 0) throw new Error('RPM must be a number above zero');
  const idx = getIndex();
  const have = (idx.speedsByUnit[unitId] || []).find((s) => s.yarn_id === yarnId && s.tfo_type_id === typeId);
  const row = have ? { ...have, rpm: n } : { id: newId('sp'), unit_id: unitId, yarn_id: yarnId, tfo_type_id: typeId, rpm: n, efficiency: '' };
  await queueSave([{ op: 'upsert', table: 'TfoSpeeds', rows: [row] }], { label: `TFO speed of ${yarnName(yarnId, idx)}`, reopen: { path: '/planner' } });
  savedToast('TFO speed saved to master');
}

// Planner reed "Save to master" (1.43.0, design 7.4). Every fabric of the quality (a greige fabric and its RFD copies)
// gets the reed: asDefault makes it the default (the old default stays as another reed); otherwise it is added as
// another reed, except on a fabric with no reed, where it becomes the default. Ends per dent stays blank. One write.
// pairs: [{ fabricIds, count, asDefault }] (Save all sends several).
export function reedMasterOps(pairs, idx = getIndex()) {
  const ops = [];
  const want = new Map(); // fabric id → reeds list being built
  for (const { fabricIds, count, asDefault } of pairs) {
    const c = reedCount(count);
    if (c === null) throw new Error('A reed count is a whole number from 20 to 200');
    for (const id of fabricIds) {
      if (!idx.fabricsById[id]) continue;
      const list = want.get(id) || reedsOf(id, idx).map((r) => ({ ...r }));
      const have = list.find((r) => r.reed_count === c);
      if (!list.length) list.push({ id: null, reed_count: c, ends_per_dent: '', is_default: true });
      else if (asDefault) {
        if (!have) list.push({ id: null, reed_count: c, ends_per_dent: '', is_default: false });
        for (const r of list) r.is_default = r.reed_count === c;
      } else if (!have) list.push({ id: null, reed_count: c, ends_per_dent: '', is_default: false });
      want.set(id, list);
    }
  }
  if (!want.size) throw new Error('Fabric not found');
  for (const [id, list] of want) {
    const f = idx.fabricsById[id];
    ops.push(...fabricOps(f, idx.linesByFabric[id] || [], (idx.assignmentsByFabric[id] || []).map((a) => a.unit_id), undefined, idx, list).ops);
  }
  return ops;
}

export async function saveReedsToMaster(pairs) {
  await queueSave(reedMasterOps(pairs), { label: pairs.length === 1 ? `Reed ${pairs[0].count}` : `${pairs.length} reeds`, reopen: { path: '/planner' } });
  savedToast(pairs.length === 1 ? 'Reed saved to master' : `${pairs.length} reeds saved to master`);
}

// The fabric page's amber line when the Sheet's reed text and the default reed row disagree (1.43.0, section 4).
// useSheet: the Sheet's text becomes the default reed (Chatbot rules; a text that is not a reed count removes the rows
// and stays as written). Otherwise the default row's text is written over the Sheet's.
export async function settleReed(fabricId, useSheet) {
  const idx = getIndex();
  const f = idx.fabricsById[fabricId];
  if (!f) throw new Error('Fabric not found');
  const current = reedsOf(fabricId, idx);
  let list = current;
  if (useSheet) list = textToReeds(f.reed_sheet, current) || [];
  const ops = fabricOps({ ...f, reed: useSheet ? f.reed_sheet : f.reed }, idx.linesByFabric[fabricId] || [], (idx.assignmentsByFabric[fabricId] || []).map((a) => a.unit_id), undefined, idx, list).ops;
  // a Sheet text that is not a reed count is kept as written
  if (useSheet && !list.length) for (const o of ops) if (o.table === 'Fabrics' && o.op === 'upsert') o.rows = o.rows.map((r) => ({ ...r, reed: f.reed_sheet }));
  await queueSave(ops, { label: `Reed of ${fabricName(fabricId, idx)}`, reopen: { path: `/fabric/${fabricId}` } });
  savedToast('Reed saved');
}

export async function deleteSpeed(id) {
  await commit([{ op: 'delete', table: 'TfoSpeeds', ids: [id] }]);
  toast('Speed removed');
}

export async function addPhoto(fabricId, file) {
  const idx = getIndex();
  const existing = idx.photosByFabric[fabricId] || [];
  const image = await compressImage(file, 1600, 0.82);
  const thumb = await compressImage(file, 360, 0.72);
  const photo = { id: newId('p'), fabric_id: fabricId, caption: '', is_cover: existing.length === 0, created_at: new Date().toISOString() };
  await flushQueue();
  mutationSeq += 1;
  try {
    const row = await backend.uploadPhoto({ photo, image, thumb });
    confirmed = applyOps(confirmed, [{ op: 'upsert', table: 'Photos', rows: [row] }]);
    set({ tables: display() });
  } finally {
    mutationSeq += 1;
  }
  toast('Photo added');
}

export async function setCover(photo) {
  const idx = getIndex();
  const rows = (idx.photosByFabric[photo.fabric_id] || []).map((p) => ({ ...p, is_cover: p.id === photo.id }));
  await queueSave([{ op: 'upsert', table: 'Photos', rows }], { label: `Cover photo of ${fabricName(photo.fabric_id, idx)}`, reopen: { path: `/fabric/${photo.fabric_id}` } });
  savedToast('Cover photo set');
}

export async function deletePhoto(photo) {
  await flushQueue();
  mutationSeq += 1;
  let tables;
  try {
    await backend.deletePhoto(photo);
    confirmed = applyOps(confirmed, [{ op: 'delete', table: 'Photos', ids: [photo.id] }]);
    tables = display();
    set({ tables });
  } finally {
    mutationSeq += 1;
  }
  if (truthy(photo.is_cover)) {
    const rest = buildIndex(tables).photosByFabric[photo.fabric_id] || [];
    if (rest.length) await setCover(rest[0]);
  }
  toast('Photo deleted');
}

// ---------- TFO plans ----------
// A saved plan is a TfoBalancePlans row plus its inputs as TfoBalanceLines (planner.planToLines).
// Saving writes the plan row and replaces its lines in one call.
export async function savePlan({ id, unitId, date, name, notes, lines, summary }) {
  const idx = getIndex();
  const planId = id || newId('bp');
  const old = (idx.tables.TfoBalanceLines || []).filter((l) => l.plan_id === planId).map((l) => l.id);
  const prev = id ? (idx.tables.TfoBalancePlans || []).find((p) => p.id === id) : null;
  const row = { id: planId, unit_id: unitId, plan_date: date, name, notes: notes ?? (prev ? prev.notes || '' : ''), summary: JSON.stringify(summary || {}) };
  if (!prev) row.created_at = new Date().toISOString();
  const rows = lines.map((l, i) => ({ id: newId('bl'), plan_id: planId, kind: l.kind, ref: l.ref, value: l.value, sort: i + 1 }));
  const ops = [];
  if (old.length) ops.push({ op: 'delete', table: 'TfoBalanceLines', ids: old });
  ops.push({ op: 'upsert', table: 'TfoBalancePlans', rows: [row] });
  if (rows.length) ops.push({ op: 'upsert', table: 'TfoBalanceLines', rows });
  // 1.47.0: a saved plan saved again is queued; a new plan waits
  if (prev) {
    await queueSave(ops, { label: `Plan ${name || ''}`.trim(), reopen: { path: '/planner' } });
    savedToast('Plan updated');
  } else {
    await commit(ops);
    toast('Plan saved');
  }
  return planId;
}

export async function deletePlan(id) {
  const idx = getIndex();
  const lines = (idx.tables.TfoBalanceLines || []).filter((l) => l.plan_id === id).map((l) => l.id);
  const ops = [];
  if (lines.length) ops.push({ op: 'delete', table: 'TfoBalanceLines', ids: lines });
  ops.push({ op: 'delete', table: 'TfoBalancePlans', ids: [id] });
  await commit(ops);
  toast('Plan deleted');
}

export async function duplicatePlan(id) {
  const idx = getIndex();
  const src = (idx.tables.TfoBalancePlans || []).find((p) => p.id === id);
  if (!src) return null;
  const lines = (idx.tables.TfoBalanceLines || []).filter((l) => l.plan_id === id).sort((a, b) => (num(a.sort) ?? 0) - (num(b.sort) ?? 0));
  let summary = {};
  try { summary = JSON.parse(src.summary || '{}'); } catch { summary = {}; }
  return savePlan({ unitId: src.unit_id, date: String(src.plan_date || '').slice(0, 10), name: `${src.name || 'Plan'} (copy)`, notes: src.notes || '', lines, summary });
}

// ---------- planning sheet photo import ----------
// What an import teaches the app: article codes for fabrics that had none (into the design note, as the master
// writes them, e.g. "Bright Satin-48 (0402)") and sheet names you confirmed. The names are not in the app's own
// Sheet: they live in a spreadsheet of their own ("Fabric Master – Sheet Names"), kept by the backend script.
const NAMES_CACHE = 'fm.sheetNames.cache.v1';
let namesList = null;

// Confirmed sheet names for a unit. Falls back to the last copy on this phone when the Sheet can't be reached.
export async function loadSheetNames(unitId) {
  try {
    namesList = await backend.sheetNames();
    local.set(NAMES_CACHE, namesList);
  } catch {
    namesList = namesList || local.get(NAMES_CACHE, []) || [];
  }
  return namesList.filter((a) => !a.unit_id || a.unit_id === unitId);
}

export async function saveImportMemory({ unitId, aliases = [], codes = [] }) {
  const tidy = (s) => String(s || '').toUpperCase().replace(/\s+/g, ' ').replace(/\s*\(\s*/g, '(').replace(/\s*\)\s*/g, ')').trim();
  // codes first: they are part of the Fabrics table, so they are kept even if the names can't be saved
  if (codes.length) await queueSave([{ op: 'upsert', table: 'Fabrics', rows: codes.map((c) => ({ id: c.fabricId, design_note: c.design_note })) }], { label: codes.length === 1 ? `Article code of ${fabricName(codes[0].fabricId)}` : `${codes.length} article codes`, reopen: { path: '/planner' } });
  if (!aliases.length) return;
  const known = namesList || local.get(NAMES_CACHE, []) || [];
  const rows = [];
  for (const a of aliases) {
    const text = tidy(a.text);
    const old = known.find((x) => x.unit_id === unitId && Number(x.width_cm) === Number(a.width) && tidy(x.sheet_text) === text);
    if (old && old.fabric_id === a.fabricId) continue;
    if (rows.some((r) => Number(r.width_cm) === Number(a.width) && r.sheet_text === text)) continue;
    rows.push({ unit_id: unitId, width_cm: Number(a.width), sheet_text: text, fabric_id: a.fabricId, fabric_name: a.fabricName || '' });
  }
  if (!rows.length) return;
  try {
    namesList = await backend.saveSheetNames(rows);
    local.set(NAMES_CACHE, namesList);
  } catch (e) {
    if (/Unknown action/.test(e.message || '')) throw new Error('The script in your Google Sheet is an older version. Update it to remember sheet names.');
    throw e;
  }
}

export function setPendingShare(pending) {
  set({ pendingShare: pending });
}

export const getPhoto = (photo, size) => backend.getPhoto(photo, size);
export const saveExportToDrive = (args) => backend.saveExport(args);

export const savedFilters = {
  list: () => local.get(FILTERS_KEY, []),
  save(name, filters) {
    const list = savedFilters.list().filter((f) => f.name !== name);
    list.push({ name, filters });
    local.set(FILTERS_KEY, list);
  },
  remove(name) {
    local.set(FILTERS_KEY, savedFilters.list().filter((f) => f.name !== name));
  },
};

// ---------- the Chatbot (1.37.0) ----------
// The chat needs backend v17 (meta.backend; an older script hides the button, B6). Demo mode has its own canned answers.
export const canChat = () => backend.mode === 'demo' || (num(state.meta && state.meta.backend) ?? 0) >= 17;
export const aiMeta = () => (state.meta && state.meta.ai) || { on: false, pictures: false, deletes: false, left: 0, cap: 0, reason: 'nometa' };
export const isOwner = () => backend.mode === 'demo' || !!(state.meta && state.meta.me && state.meta.me.role === 'owner');
export const OLD_SCRIPT_CHAT = 'Update the script in your Google Sheet to use the Chatbot.';

// The AI call (A11): app → backend `ai` → Claude API. Returns { proposal, model, left } or throws with e.code.
export async function askAi(payload) {
  if (!canChat()) throw new Error(OLD_SCRIPT_CHAT);
  const data = await backend.ai(payload);
  if (data && data.left !== undefined && state.meta && state.meta.ai) set({ meta: { ...state.meta, ai: { ...state.meta.ai, left: data.left } } });
  return data;
}

// A save from the chat: the chat's tables only, with the last-edited times it saw (S9, S10).
export async function chatCommit(ops, expect = []) {
  if (!canChat()) throw new Error(OLD_SCRIPT_CHAT);
  await commit(ops, { via: 'chat', expect });
}

// chatDelete (X7): the backend collects and removes the rows itself; the device copy drops the same rows.
export async function chatDeleteItem({ kind, id, name, updatedAt, deleteId, from }) {
  if (!canChat()) throw new Error(OLD_SCRIPT_CHAT);
  await flushQueue();
  mutationSeq += 1;
  try {
    const r = await backend.chatDelete({ deleteId, kind, id, name, updatedAt, from: from || 'chat' });
    const idx = getIndex();
    const ops = kind === 'fabric'
      ? [
        { op: 'delete', table: 'FabricYarns', ids: (idx.linesByFabric[id] || []).map((l) => l.id) },
        { op: 'delete', table: 'Assignments', ids: (idx.assignmentsByFabric[id] || []).map((a) => a.id) },
        { op: 'delete', table: 'FabricBeams', ids: (idx.beamsByFabric[id] || []).map((b) => b.id) },
        { op: 'delete', table: 'SaleRates', ids: (idx.saleRatesByFabric[id] || []).map((x) => x.id) },
        { op: 'delete', table: 'FabricReeds', ids: ((idx.reedsByFabric || {})[id] || []).map((x) => x.id) },
        { op: 'delete', table: 'WarpJobs', ids: ((idx.warpJobsByFabric || {})[id] || []).map((x) => x.id) },
        { op: 'delete', table: 'Photos', ids: (idx.photosByFabric[id] || []).map((p) => p.id) },
        { op: 'delete', table: 'Fabrics', ids: [id] },
      ]
      : [
        { op: 'delete', table: 'YarnRates', ids: (idx.ratesByYarn[id] || []).map((x) => x.id) },
        { op: 'delete', table: 'TfoSpeeds', ids: (idx.tables.TfoSpeeds || []).filter((x) => x.yarn_id === id).map((x) => x.id) },
        { op: 'delete', table: 'Yarns', ids: [id] },
      ];
    confirmed = applyOps(confirmed, ops.filter((o) => o.ids.length));
    set({ tables: display() });
    if (backend.mode === 'sheet') { known = null; keepCopySoon(confirmed, state.meta, null); } // the next check loads in full: other devices' rows may have landed meanwhile
    return r;
  } finally {
    mutationSeq += 1;
  }
}

// chatRestore (X9): the rows come back from the Sheet, so the device loads in full afterwards.
export async function chatRestoreItem(deleteId) {
  if (!canChat()) throw new Error(OLD_SCRIPT_CHAT);
  await flushQueue();
  const r = await backend.chatRestore({ deleteId });
  await refresh();
  return r;
}

export const listDeleted = () => (canChat() ? backend.chatDeleted() : Promise.resolve([]));

// ---------- Chatbot questions (1.44.0, backend v19) ----------
// Questions need backend v19 (its form carries the question; older scripts send questions to "outside"). Demo answers them.
export const canAsk = () => backend.mode === 'demo' || (num(state.meta && state.meta.backend) ?? 0) >= 19;
// Read only, marked as a question: the backend refuses every write with via 'question' and leaves out access and
// settings lines (build spec 2.7). The last 500 changes are the most the backend sends.
export const questionLog = () => backend.log(500, 'question');
export const questionDeleted = () => (canChat() ? backend.chatDeleted('question') : Promise.resolve([]));

// Learned names (section 14): read when the chat opens; written after a save (S8). Shared by everyone with a key.
// An open Chatbot draft shows a mark on its tab, which draws again only when the store changes (1.49.2).
const CHAT_DRAFT_FLAG = 'fm.chat.draft.v1';
export function noteChatDraft(open) {
  if (!!local.get(CHAT_DRAFT_FLAG, false) === open) return;
  local.set(CHAT_DRAFT_FLAG, open);
  set({});
}

const CHAT_NAMES_CACHE = 'fm.chatNames.cache.v1';
let chatNamesList = null;
export async function loadChatNames() {
  try {
    chatNamesList = canChat() ? await backend.chatNames() : [];
    local.set(CHAT_NAMES_CACHE, chatNamesList);
  } catch {
    chatNamesList = chatNamesList || local.get(CHAT_NAMES_CACHE, []) || [];
  }
  return chatNamesList;
}
export const chatNamesNow = () => chatNamesList || local.get(CHAT_NAMES_CACHE, []) || [];
export async function saveChatNames(rows) {
  if (!rows || !rows.length) return chatNamesNow();
  try {
    chatNamesList = await backend.saveChatNames(rows);
    local.set(CHAT_NAMES_CACHE, chatNamesList);
  } catch {
    /* losing a learned name costs a repeated question, nothing else (S8) */
  }
  return chatNamesNow();
}

// Owner only (Settings → Chatbot): the switches and limits, stored with the Sheet.
export async function setAiSettings(p) {
  if (!canChat()) throw new Error(OLD_SCRIPT_CHAT);
  const r = await backend.setAi(p);
  if (r && r.settings && state.meta) {
    const s = r.settings;
    const me_ = state.meta.me || {};
    const on = s.on && s.hasKey !== false && !(s.offFor || []).includes(me_.id || 'owner');
    set({ meta: { ...state.meta, ai: { ...(state.meta.ai || {}), on, pictures: s.pictures, deletes: s.deletes, cap: s.dailyCap, left: Math.min(state.meta.ai ? state.meta.ai.left : s.dailyCap, s.dailyCap), reason: !on ? (s.on ? 'person' : 'off') : '' } } });
  }
  return r;
}
export const aiStatus = () => backend.aiStatus();
