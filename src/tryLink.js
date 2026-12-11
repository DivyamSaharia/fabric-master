// "Try … on the fabric page" links from a Chatbot answer card (1.44.0, build spec section 6). Pure: reads the address
// of a fabric page and says what the page should put in its Try box. The page then sets it with the store's own
// setter, as if typed by hand (1.39.0 rules: this device only, cleared on leaving the fabric).
// #/fabric/<id>?try=<sale|yarn|rpm|delta>&v=<number>[&y=<yarnId>][&w=<sp|dp>]
import { fabricCalc, fmt, isTpm, num, rateSources } from './calc.js';

export const tryPath = (fabricId, { kind, value, yarnId, which }) => {
  const p = new URLSearchParams({ try: kind, v: String(value) });
  if (yarnId) p.set('y', yarnId);
  if (which) p.set('w', which);
  return `/fabric/${fabricId}?${p.toString()}`;
};

// → null (no try link), { bad: true } (out of date or damaged) or { kind, value, yarnId?, which?, label }
export function readTry(query, fabricId, idx) {
  const q = query || {};
  if (!q.try) return null;
  const bad = { bad: true };
  const f = idx && idx.fabricsById ? idx.fabricsById[fabricId] : null;
  if (!f) return bad;
  const raw = String(q.v ?? '').trim();
  const v = /^\d+(\.\d+)?$/.test(raw) ? num(raw) : null;
  if (v === null) return bad;
  if (q.try === 'sale') return v > 0 ? { kind: 'sale', value: v, label: `a sale rate of ${fmt.rate(v)}` } : bad;
  if (q.try === 'rpm') {
    if (!(v > 0) || (q.w !== 'sp' && q.w !== 'dp')) return bad;
    return { kind: 'rpm', value: Math.round(v), which: q.w, label: `${fmt.int(v)} RPM on ${q.w === 'dp' ? '280 cm' : '190 cm'} looms` };
  }
  const calc = fabricCalc(f, idx);
  if (q.try === 'yarn') {
    if (!(v > 0)) return bad;
    const src = rateSources(calc, idx).find((s) => s.yarn.id === q.y);
    return src ? { kind: 'yarn', value: v, yarnId: src.yarn.id, label: `${src.yarn.name} at ${fmt.rate(v)}` } : bad;
  }
  if (q.try === 'delta') {
    if (!(v >= 0)) return bad;
    const y = idx.yarnsById[q.y];
    if (!y || !isTpm(y) || !calc.tpmLines.some((x) => x.yarn.id === y.id)) return bad;
    return { kind: 'delta', value: v, yarnId: y.id, label: `a ${fmt.rate(v)} delta on ${y.name}` };
  }
  return bad;
}
