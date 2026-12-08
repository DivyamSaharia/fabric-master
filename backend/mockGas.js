// Minimal in-memory stand-ins for the Apps Script services Code.gs uses. Test-only.
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';

class Range {
  constructor(sheet, row, col, rows, cols) {
    Object.assign(this, { sheet, row, col, rows, cols });
  }
  getValues() {
    const out = [];
    for (let r = 0; r < this.rows; r++) {
      const line = [];
      for (let c = 0; c < this.cols; c++) line.push(this.sheet.cell(this.row + r, this.col + c));
      out.push(line);
    }
    return out;
  }
  setValues(v) {
    v.forEach((line, r) => line.forEach((x, c) => this.sheet.put(this.row + r, this.col + c, x)));
    return this;
  }
  setValue(x) {
    this.sheet.put(this.row, this.col, x);
    return this;
  }
  getValue() {
    return this.sheet.cell(this.row, this.col);
  }
  setNumberFormat() {
    this.sheet.formatCalls++;
    return this;
  }
  setFontWeight() {
    return this;
  }
}

class Sheet {
  constructor(name) {
    this.name = name;
    this.data = [];
    this.formatCalls = 0;
  }
  getName() { return this.name; }
  cell(r, c) { return (this.data[r - 1] && this.data[r - 1][c - 1] !== undefined) ? this.data[r - 1][c - 1] : ''; }
  put(r, c, v) {
    while (this.data.length < r) this.data.push([]);
    const row = this.data[r - 1];
    while (row.length < c) row.push('');
    // mimic Sheets: an ISO date string in a non-text cell would become a Date; text format keeps strings
    row[c - 1] = v;
  }
  getRange(r, c, rows = 1, cols = 1) { return new Range(this, r, c, rows, cols); }
  getLastRow() {
    for (let i = this.data.length; i > 0; i--) if (this.data[i - 1].some((v) => v !== '' && v !== null && v !== undefined)) return i;
    return 0;
  }
  getLastColumn() { return this.data.reduce((m, r) => Math.max(m, r.reduce((k, v, i) => (v !== '' && v !== undefined ? i + 1 : k), 0)), 0); }
  getMaxRows() { return 1000; }
  getDataRange() { return new Range(this, 1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); }
  setFrozenRows() {}
  deleteRow(r) { this.data.splice(r - 1, 1); }
  // v17
  hideSheet() { this.hidden = true; return this; }
  showSheet() { this.hidden = false; return this; }
  isSheetHidden() { return !!this.hidden; }
  getParent() { return this.book; }
  insertRowsAfter() {}
  setName(n) { this.name = n; return this; }
}

// A second spreadsheet (the "Fabric Master – Sheet Names" file) and the books by id.
function mkBook(id, name) {
  const sheets = [new Sheet('Sheet1')];
  const book = {
    getSheets: () => sheets,
    getSheetByName: (n) => sheets.find((s) => s.name === n) || null,
    insertSheet: (n) => { const s = new Sheet(n); s.book = book; sheets.push(s); return s; },
    deleteSheet: (s) => sheets.splice(sheets.indexOf(s), 1),
    getId: () => id,
    getName: () => name,
    getUrl: () => `https://docs.google.com/spreadsheets/d/${id}`,
    getSpreadsheetTimeZone: () => 'Asia/Kolkata',
  };
  sheets[0].book = book;
  return book;
}

// Sheets API (advanced service) values as batchGet sends them: trailing blanks left out, dates as serial numbers.
function apiValues(sheet, tz = 330) {
  const last = sheet.getLastRow();
  const out = [];
  for (let r = 0; r < last; r++) {
    const row = (sheet.data[r] || []).map((v) => (Object.prototype.toString.call(v) === '[object Date]' ? (v.getTime() + tz * 60000) / 86400000 + 25569 : v));
    while (row.length && (row[row.length - 1] === '' || row[row.length - 1] === undefined || row[row.length - 1] === null)) row.pop();
    out.push(row);
  }
  return out;
}

// opts.sheetsApi: the "Sheets" advanced service is switched on in the script project.
export function loadCodeGs(opts = {}) {
  const props = {};
  const files = {};
  const folders = {};
  const books = {};
  const ss = mkBook('ss1', 'Fabric Master DB');
  books.ss1 = ss;
  const sheets = ss.getSheets();
  // v17: the Claude API, canned. tests set gas.fetch.reply (an object or a function of the request) and read gas.fetch.calls.
  const fetch = { calls: [], reply: null, status: 200 };
  // v17: zip files the test registers by name: zips[name] = [blobs]; Utilities.unzip returns them
  const zips = {};
  const triggers = [];
  const fileHandle = (fid) => ({ getId: () => fid, getName: () => files[fid].blob.name, getBlob: () => files[fid].blob, getUrl: () => `https://drive.google.com/file/d/${fid}` });
  const mkFolder = (name) => {
    const id = `fold_${Object.keys(folders).length + 1}`;
    const own = [];
    const folder = {
      id, name,
      getId: () => id,
      createFolder: (n) => mkFolder(n),
      createFile: (blob) => {
        const fid = `file_${Object.keys(files).length + 1}`;
        files[fid] = { blob, trashed: false };
        own.push(fid);
        return fileHandle(fid);
      },
      getFiles: () => { let i = 0; const live = own.filter((f) => !files[f].trashed); return { hasNext: () => i < live.length, next: () => fileHandle(live[i++]) }; },
    };
    folders[id] = folder;
    return folder;
  };
  const root = mkFolder('My Drive');
  const ctx = {
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      getUi: () => { throw new Error('no ui in tests'); },
      create: (name) => { const id = `book_${Object.keys(books).length + 1}`; books[id] = mkBook(id, name); return books[id]; },
      openById: (id) => { if (!books[id]) throw new Error('no book'); return books[id]; },
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        const req = { url, opts, body: opts && opts.payload ? JSON.parse(opts.payload) : null, headers: (opts && opts.headers) || {} };
        fetch.calls.push(req);
        const r = typeof fetch.reply === 'function' ? fetch.reply(req) : fetch.reply;
        if (r && r.throw) throw new Error(r.throw);
        const status = r && r.status !== undefined ? r.status : fetch.status;
        const body = r && r.body !== undefined ? r.body : r;
        return { getResponseCode: () => status, getContentText: () => (typeof body === 'string' ? body : JSON.stringify(body || {})) };
      },
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; }, deleteProperty: (k) => { delete props[k]; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, tryLock() { return true; }, releaseLock() {} }) },
    // v17: time-based triggers (aiTestRun continues itself); gas.triggers lists the live ones
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => { const i = triggers.indexOf(t); if (i !== -1) triggers.splice(i, 1); },
      newTrigger: (fn) => ({ timeBased: () => ({ after: (ms) => ({ create: () => { const t = { getHandlerFunction: () => fn, after: ms }; triggers.push(t); return t; } }) }) }),
    },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      sleep() {},
      // the spreadsheet's zone is India time (+05:30)
      formatDate: (d, _tz, fmt) => {
        if (fmt === 'Z') return '+0530';
        const ist = new Date(d.getTime() + 330 * 60000).toISOString();
        return String(fmt).includes('HH') ? ist.slice(0, 19).replace('T', ' ') : ist.slice(0, 10);
      },
      base64Decode: (s) => [...Buffer.from(s, 'base64')],
      base64Encode: (bytes) => Buffer.from(bytes).toString('base64'),
      newBlob: (bytes, type, name) => ({ bytes, type, name, getBytes: () => bytes, getContentType: () => type, getName: () => name, getDataAsString: () => Buffer.from(bytes).toString('utf8') }),
      unzip: (blob) => zips[blob.name] || [],
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ text: s, setMimeType() { return this; }, getContent() { return s; } }) },
    DriveApp: {
      getFileById: (id) => {
        if (id === 'ss1') return { getParents: () => ({ hasNext: () => true, next: () => root }) };
        const f = files[id];
        if (!f) throw new Error('no file');
        return { getBlob: () => f.blob, getName: () => f.blob.name, setTrashed: (t) => { f.trashed = t; } };
      },
      getFolderById: (id) => { if (!folders[id]) throw new Error('no folder'); return folders[id]; },
      getRootFolder: () => root,
      getFoldersByName: () => ({ hasNext: () => false }),
    },
    Logger: { log() {} },
    console: { log() {}, error: console.error },
  };
  const calls = { batchGet: 0 };
  if (opts.sheetsApi) {
    ctx.Sheets = {
      Spreadsheets: {
        Values: {
          batchGet: (id, args) => {
            calls.batchGet += 1;
            if (id !== 'ss1') throw new Error('wrong spreadsheet');
            return {
              valueRanges: args.ranges.map((r) => {
                const name = r.replace(/^'|'$/g, '').replace(/''/g, "'");
                const sh = sheets.find((s) => s.name === name);
                if (!sh) throw new Error(`Unable to parse range: ${r}`);
                return { range: r, values: apiValues(sh) };
              }),
            };
          },
        },
      },
    };
  }
  vm.createContext(ctx);
  // a plain path: under jsdom, URL is jsdom's own and fs won't take it
  const here = decodeURIComponent(String(import.meta.url).replace(/^file:\/\//, ''));
  vm.runInContext(fs.readFileSync(here.replace(/[^/]*$/, 'Code.gs'), 'utf8'), ctx);
  const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
  return { ctx, ss, sheets, props, files, post, calls, fetch, books, zips, root, triggers };
}
