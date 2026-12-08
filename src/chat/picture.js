// Pictures (design section 6): shrink to 1,568 px on the long side for the AI (P1); read a ruled table with the app's own
// OCR as the free second reader (P2); compare the two readings field by field (P3).
import { cellImage, findLines, tableRows } from '../sheetImport/grid.js';
import { fileToPixels, pixelsToCanvas } from '../sheetImport/engine.js';
import { makeOcr } from '../sheetImport/ocrParams.js';
import { splitLine, splitYarns } from './reader.js';

export const AI_MAX_SIDE = 1568;
export const AI_MAX_BYTES = 1.5 * 1024 * 1024;

// A picture file → { dataUrl (JPEG for the AI), pixels (for the OCR and the crops) }.
export async function preparePicture(file) {
  const px = await fileToPixels(file);
  const scale = Math.min(1, AI_MAX_SIDE / Math.max(px.width, px.height));
  const c = document.createElement('canvas');
  c.width = Math.round(px.width * scale);
  c.height = Math.round(px.height * scale);
  c.getContext('2d').drawImage(px.canvas || pixelsToCanvas(px), 0, 0, c.width, c.height);
  let q = 0.85;
  let dataUrl = c.toDataURL('image/jpeg', q);
  while (dataUrl.length * 0.75 > AI_MAX_BYTES && q > 0.4) {
    q -= 0.1;
    dataUrl = c.toDataURL('image/jpeg', q);
  }
  return { dataUrl, pixels: px, width: c.width, height: c.height };
}

const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9.]/g, '');

// The OCR reading of a ruled key/value table (P2). Returns { found: false } when the picture holds no ruled table,
// else { found: true, fields: { name, rs, pick, reed, weave, warp: [...], weft: [...] }, crops: { field: canvas } }.
// Each table row is read as "key | value": the first cell is matched against the reader's keys (T1).
export async function readTablePicture(pixels, worker, onProgress = () => {}) {
  let lines;
  try {
    lines = findLines(pixels);
  } catch {
    return { found: false };
  }
  if (!lines || !lines.ys || lines.ys.length < 3 || !lines.xs || lines.xs.length < 3) return { found: false };
  const rows = tableRows(pixels, lines);
  if (!rows || rows.length < 2) return { found: false };
  const xs = lines.xs;
  const ocr = makeOcr(worker, pixelsToCanvas);
  const fields = { warp: [], weft: [] };
  const crops = {};
  let lastSide = null;
  const read = async (x0, y0, x1, y1) => {
    const img = cellImage(pixels, x0, y0, x1, y1);
    if (!img) return '';
    try { return ((await ocr(img, 'text')).text || '').replace(/\s+/g, ' ').trim(); } catch { return ''; }
  };
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    onProgress(i / rows.length);
    // key in the first column, value in the rest of the row (merged or not)
    const kt = await read(xs[0], r.y0, xs[1], r.y1);
    const vt = await read(xs[1], r.y0, xs[xs.length - 1], r.y1);
    const kv = kt ? splitLine(`${kt}: ${vt}`) : null;
    const crop = () => pixelsToCanvas(cellImageRaw(pixels, { x0: xs[1], y0: r.y0, x1: xs[xs.length - 1], y1: r.y1 }) || { width: 1, height: 1, data: new Uint8ClampedArray(4) });
    if (kv && kv.value) {
      if (kv.field === 'warp' || kv.field === 'weft') { fields[kv.field].push(...splitYarns(kv.value, kv.field)); lastSide = kv.field; crops[`${kv.field}:${fields[kv.field].length - 1}`] = crop(); continue; }
      lastSide = null;
      fields[kv.field] = kv.value;
      crops[kv.field] = crop();
    } else if (!kt && lastSide && vt) {
      fields[lastSide].push(...splitYarns(vt, lastSide));
      crops[`${lastSide}:${fields[lastSide].length - 1}`] = crop();
    } else lastSide = null;
  }
  const got = Object.keys(fields).filter((k) => (Array.isArray(fields[k]) ? fields[k].length : fields[k]));
  return got.length ? { found: true, fields, crops } : { found: false };
}

function cellImageRaw(px, c) {
  try { return cellImage(px, c.x0, c.y0, c.x1, c.y1, { pad: 2, targetText: 48 }); } catch { return null; }
}

// P3: the AI's fabric against a second reading (the OCR fields or a second AI reading) → { amber: { key: text } }.
// Capitals and spaces are ignored. A field only one reading has is amber too.
export function compareReadings(a, b, labels = ['AI', 'second reading']) {
  const amber = {};
  const scalar = ['name', 'rs', 'pick', 'reed', 'weave', 'finish', 'greige_width', 'price', 'loom_rpm'];
  for (const k of scalar) {
    const x = norm(a[k]), y = norm(b[k]);
    if (!x && !y) continue;
    if (x !== y) amber[k] = `${labels[0]}: ${a[k] || '—'} · ${labels[1]}: ${b[k] || '—'}`;
  }
  for (const side of ['warp', 'weft']) {
    const la = a[side] || [], lb = b[side] || [];
    const n = Math.max(la.length, lb.length);
    for (let i = 0; i < n; i++) {
      const p = la[i] || {}, q = lb[i] || {};
      if (norm(p.yarn) !== norm(q.yarn)) amber[`${side}:${i}`] = `${labels[0]}: ${p.yarn || '—'} · ${labels[1]}: ${q.yarn || '—'}`;
      const nk = side === 'warp' ? 'ends' : 'number';
      if (norm(p[nk]) !== norm(q[nk])) amber[`${side}:${i}:${nk}`] = `${labels[0]}: ${p[nk] || '—'} · ${labels[1]}: ${q[nk] || '—'}`;
    }
  }
  return amber;
}

// Every value from a single reading is amber (P3, P9).
export function allAmber(a, label = 'one reading only') {
  const amber = {};
  for (const k of ['name', 'rs', 'pick', 'reed', 'weave', 'finish', 'greige_width', 'price', 'loom_rpm']) if (a[k]) amber[k] = label;
  for (const side of ['warp', 'weft']) (a[side] || []).forEach((l, i) => { amber[`${side}:${i}`] = label; if (l.ends || l.number) amber[`${side}:${i}:${side === 'warp' ? 'ends' : 'number'}`] = label; });
  return amber;
}

// The OCR worker, loaded only when a picture is read (same files as the planning-sheet import, cached after the first use).
let workerPromise = null;
export async function ocrWorker(onStatus) {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker } = await import('tesseract.js');
      const base = new URL('./ocr/', window.location.href).href;
      return createWorker('eng', 1, { workerPath: `${base}worker.min.js`, corePath: base, langPath: base.replace(/\/$/, ''), gzip: true, workerBlobURL: false, logger: (m) => { if (onStatus && m && m.status) onStatus(m.status, m.progress); } });
    })().catch((e) => { workerPromise = null; throw e; });
  }
  return workerPromise;
}
