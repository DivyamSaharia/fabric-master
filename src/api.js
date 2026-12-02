// Two backends with the same interface:
// - demo: data kept on this phone (localStorage + IndexedDB), seeded with sample data
// - sheet: your Google Sheet through the Apps Script web app in backend/Code.gs
import { local, blobs } from './storage.js';
import { sampleTables } from './sampleData.js';
import { emptyTables, TABLE_NAMES } from './schema.js';

const DEMO_KEY = 'fm.demo.v1';
const NAMES_KEY = 'fm.sheetNames.v1';
const DEMO_REVIEW_KEY = 'fm.demo.reviewDays.v1';

// Same checks as backend v16 (Code.gs checkSave_ / reviewer_), so the demo behaves like the Sheet.
function localDay(offset = 0) {
  const d = new Date(Date.now() + offset * 86400000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function checkRateSave(tables, ops) {
  const limit = localDay(1);
  const blank = (v) => v === '' || v === null || v === undefined;
  const ids = new Set((tables.YarnRates || []).map((r) => r.id));
  for (const op of ops) {
    if (op.op !== 'upsert' || op.table !== 'YarnRates') continue;
    for (const r of op.rows || []) {
      for (const h of ['effective_date', 'reviewed_on']) {
        const d = blank(r[h]) ? '' : String(r[h]).slice(0, 10);
        if (/^\d{4}-\d\d-\d\d$/.test(d) && d > limit) throw new Error(`A yarn rate can't be dated after today (${d}).`);
      }
      if (r.id && !ids.has(r.id) && (blank(r.yarn_id) || blank(r.rate))) throw new Error('That rate no longer exists.');
    }
  }
}
function fillReviewer(tables, ops, who) {
  const byId = new Map((tables.YarnRates || []).map((r) => [r.id, r]));
  return ops.map((op) => {
    if (op.op !== 'upsert' || op.table !== 'YarnRates') return op;
    return {
      ...op,
      rows: op.rows.map((r) => {
        const { reviewed_by: _ignored, ...row } = r;
        if (!('reviewed_on' in row)) return row;
        const cur = byId.get(row.id);
        if (cur && String(cur.reviewed_on || '') === String(row.reviewed_on || '')) return row;
        return { ...row, reviewed_by: row.reviewed_on ? who : '' };
      }),
    };
  });
}

// Merge confirmed planning-sheet names into a list (same unit + width + text replaces).
export function mergeNames(list, rows) {
  const out = [...list];
  const k = (r) => `${r.unit_id}|${Number(r.width_cm)}|${r.sheet_text}`;
  for (const r of rows) {
    const at = out.findIndex((x) => k(x) === k(r));
    const row = { unit_id: r.unit_id, width_cm: Number(r.width_cm), sheet_text: r.sheet_text, fabric_id: r.fabric_id, fabric_name: r.fabric_name || '' };
    if (at >= 0) out[at] = row;
    else out.push(row);
  }
  return out;
}

export function applyOps(tables, ops) {
  const next = { ...tables };
  for (const op of ops) {
    const rows = next[op.table] ? [...next[op.table]] : [];
    if (op.op === 'upsert') {
      const pos = new Map(rows.map((r, i) => [r.id, i]));
      for (const row of op.rows) {
        if (pos.has(row.id)) rows[pos.get(row.id)] = { ...rows[pos.get(row.id)], ...row };
        else {
          pos.set(row.id, rows.length);
          rows.push(row);
        }
      }
    } else if (op.op === 'delete') {
      const ids = new Set(op.ids);
      for (let i = rows.length - 1; i >= 0; i--) if (ids.has(rows[i].id)) rows.splice(i, 1);
    }
    next[op.table] = rows;
  }
  return next;
}

function stamp(ops) {
  const ts = new Date().toISOString();
  return ops.map((op) => (op.op === 'upsert' ? { ...op, rows: op.rows.map((r) => ({ ...r, updated_at: ts })) } : op));
}

async function notInDemo() {
  throw new Error('Connect your Google Sheet first.');
}

export function demoBackend() {
  const read = () => {
    const t = local.get(DEMO_KEY);
    if (t) return { ...emptyTables(), ...t };
    const seeded = { ...emptyTables(), ...sampleTables() };
    local.set(DEMO_KEY, seeded);
    return seeded;
  };
  return {
    mode: 'demo',
    async ping() {
      return { ok: true };
    },
    async bootstrap() {
      return { tables: read(), meta: { backend: 16, reviewDays: Number(local.get(DEMO_REVIEW_KEY)) || 30 } };
    },
    async batch(ops) {
      const t = read();
      checkRateSave(t, ops);
      const stamped = stamp(fillReviewer(t, ops, 'Demo'));
      local.set(DEMO_KEY, applyOps(t, stamped));
      return stamped;
    },
    async setReviewDays(days) {
      local.set(DEMO_REVIEW_KEY, days);
      return { reviewDays: days };
    },
    async uploadPhoto({ photo, image, thumb }) {
      await blobs.set(`full:${photo.id}`, image);
      await blobs.set(`thumb:${photo.id}`, thumb);
      const row = { ...photo, file_id: `local:${photo.id}`, thumb_file_id: `local:${photo.id}` };
      const [op] = await this.batch([{ op: 'upsert', table: 'Photos', rows: [row] }]);
      return op.rows[0];
    },
    async getPhoto(photo, size) {
      return blobs.get(`${size}:${photo.id}`);
    },
    async deletePhoto(photo) {
      await blobs.remove(`full:${photo.id}`);
      await blobs.remove(`thumb:${photo.id}`);
      await this.batch([{ op: 'delete', table: 'Photos', ids: [photo.id] }]);
    },
    async saveExport() {
      return null;
    },
    async log() {
      return [];
    },
    // Names confirmed in the planning-sheet photo import; kept on this phone in demo mode.
    async sheetNames() {
      return local.get(NAMES_KEY, []) || [];
    },
    async saveSheetNames(rows) {
      const next = mergeNames(local.get(NAMES_KEY, []) || [], rows);
      local.set(NAMES_KEY, next);
      return next;
    },
    people: notInDemo,
    addPerson: notInDemo,
    renamePerson: notInDemo,
    removePerson: notInDemo,
    reset() {
      local.remove(DEMO_KEY);
      local.remove(DEMO_REVIEW_KEY);
    },
  };
}

// onWrite({ version, prev }): called after every save the Sheet accepted (backend v14 and later).
export function sheetBackend(url, key, { onWrite } = {}) {
  async function call(action, payload = {}) {
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        // text/plain keeps this a "simple" request, so Apps Script needs no CORS preflight
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ key, action, ...payload }),
        redirect: 'follow',
      });
    } catch {
      throw new Error('No connection to your Google Sheet. Check the signal and try again.');
    }
    let data;
    try {
      data = await res.json();
    } catch {
      throw new Error('The Sheet sent an unexpected reply. Check the web app URL in Settings.');
    }
    if (!data.ok) {
      const err = new Error(data.error || 'The Sheet refused the request.');
      // 'auth': the key is wrong or its access was removed
      if (data.code) err.code = data.code;
      throw err;
    }
    if (onWrite && data.version && 'prev' in data) onWrite({ version: data.version, prev: data.prev });
    return data;
  }
  return {
    mode: 'sheet',
    ping: () => call('ping'),
    // The light check: the Sheet's data version only (backend v14; older scripts answer "Unknown action").
    async version() {
      return (await call('version')).version || null;
    },
    async bootstrap() {
      const data = await call('bootstrap');
      const tables = { ...emptyTables() };
      for (const t of TABLE_NAMES) tables[t] = data.tables[t] || [];
      return { tables, meta: data.meta || {}, version: data.version || null };
    },
    async batch(ops) {
      const data = await call('batch', { ops });
      return data.ops;
    },
    async uploadPhoto({ photo, image, thumb }) {
      const data = await call('uploadPhoto', { photo, image, thumb });
      await blobs.set(`full:${data.row.id}`, image);
      await blobs.set(`thumb:${data.row.id}`, thumb);
      return data.row;
    },
    async getPhoto(photo, size) {
      const cacheKey = `${size}:${photo.id}`;
      const cached = await blobs.get(cacheKey);
      if (cached) return cached;
      const data = await call('photo', { id: photo.id, size });
      if (data.dataUrl) await blobs.set(cacheKey, data.dataUrl);
      return data.dataUrl || null;
    },
    async deletePhoto(photo) {
      await call('deletePhoto', { id: photo.id });
      await blobs.remove(`full:${photo.id}`);
      await blobs.remove(`thumb:${photo.id}`);
    },
    async saveExport({ name, mime, base64 }) {
      const data = await call('saveExport', { name, mime, base64 });
      return data.url || null;
    },
    // Change log, newest first: { when, who, action, type, item, details, ref }
    async log(limit = 200) {
      const data = await call('log', { limit });
      return data.entries || [];
    },
    // Names confirmed in the photo import, kept in their own spreadsheet ("Fabric Master – Sheet Names").
    async sheetNames() {
      return (await call('sheetNames')).names || [];
    },
    async saveSheetNames(rows) {
      return (await call('saveSheetNames', { rows })).names || [];
    },
    // Owner only (backend v16): days after which a yarn rate needs review.
    async setReviewDays(days) {
      return call('setReviewDays', { days });
    },
    // Owner only: everyone with a key, and adding, renaming or removing a person.
    async people() {
      return (await call('people')).people || [];
    },
    async addPerson(name) {
      return (await call('addPerson', { name })).person;
    },
    async renamePerson(id, name) {
      return (await call('renamePerson', { id, name })).people || [];
    },
    async removePerson(id) {
      return (await call('removePerson', { id })).people || [];
    },
  };
}
