// The chat entry matchers (design sections 8 and 9): one written yarn against the yarn master, one fabric name against
// every fabric name, and one construction against every fabric. Pure functions over plain rows; no app imports.
import { fabricKey, parseYarn, soundKey } from './keys.js';

export const dice = (a, b) => {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const big = (s) => { const t = ` ${s} `, m = new Map(); for (let i = 0; i < t.length - 1; i++) { const g = t.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); } return m; };
  const A = big(a), B = big(b);
  let both = 0, na = 0, nb = 0;
  for (const v of A.values()) na += v;
  for (const v of B.values()) nb += v;
  for (const [g, v] of A) both += Math.min(v, B.get(g) || 0);
  return (2 * both) / (na + nb);
};

export const lev = (a, b) => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
};

// ---------- yarns (Y1–Y3) ----------
const sameSet = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const subset = (a, b) => a.every((x) => b.includes(x));
const wordSound = (a, b) => a.some((x) => b.some((y) => x !== y && x.length > 2 && y.length > 2 && (soundKey(x) === soundKey(y) || (soundKey(x).length >= 3 && lev(soundKey(x), soundKey(y)) <= 1 && dice(x, y) >= 0.5))));

export const warpRole = (r) => r === 'BEAM' || r === 'WARP';
// 0: the right side's twin, 2: the wrong side's twin, 1: no role or no side.
export const roleFit = (p, side) => ((side === 'warp' && warpRole(p.role)) || (side === 'weft' && p.role === 'WEFT') ? 0 : (side === 'warp' && p.role === 'WEFT') || (side === 'weft' && warpRole(p.role)) ? 2 : 1);
const twinKey = (p) => JSON.stringify([p.num, p.fil, p.ply, p.tpm, p.twist, p.words]);

// Master yarn rows parsed once: the stored TPM and twist fill what the name leaves out (Y1).
export function parseMaster(yarns) {
  return yarns.map((y) => {
    const p = parseYarn(y.name);
    if (!p.twist && y.twist) p.twist = String(y.twist);
    if (p.tpm === null && y.tpm !== '' && y.tpm !== null && y.tpm !== undefined && Number(y.tpm)) p.tpm = Number(y.tpm);
    return { y, p };
  });
}

// One written yarn against the yarn master. side: 'warp' | 'weft' | ''. aliases: learned names [{ text, side, id }].
// → { q, how: 'alias' | 'exact' | 'ask' | 'none', pick, options: [{ yarn, p, tier, why }] }
// tier 0–2 are the closest ("same", "adds NYLON", "sounds alike"); 3–4 go under "More with this count".
export function matchYarn(text, yarns, side = '', aliases = [], parsed = null) {
  const q = parseYarn(text);
  const key = String(text || '').toUpperCase().replace(/\s+/g, ' ').trim();
  const al = (aliases || []).find((a) => a.text === key && (!a.side || a.side === side));
  if (al) {
    const y = yarns.find((x) => x.id === al.id);
    if (y) return { q, how: 'alias', pick: y, options: [] };
  }
  const rows = parsed || parseMaster(yarns);
  const countOk = (p) => q.num !== null && p.num === q.num && (q.ply || null) === (p.ply || null) && !(q.cls === 'fil' && p.cls === 'spun') && !(q.cls === 'spun' && p.cls === 'fil');
  const filOk = (p) => q.fil === null || p.fil === null || q.fil === p.fil;
  const scored = [];
  for (const { y, p } of rows) {
    if (q.num === null) {
      // no count in the text: words only
      const d = dice(q.words.join(' '), p.words.join(' '));
      const snd = wordSound(q.words, p.words) || (q.words.length && sameSet(q.words.map(soundKey).sort(), p.words.map(soundKey).sort()));
      if (p.num === null && (d >= 0.6 || snd)) scored.push({ yarn: y, p, tier: sameSet(q.words, p.words) ? 0 : 2, why: sameSet(q.words, p.words) ? 'same' : 'similar name' });
      continue;
    }
    if (!countOk(p)) continue;
    const sameTpm = (q.tpm || null) === (p.tpm || null);
    const exactWords = sameSet(q.words, p.words) && q.fil === p.fil && sameTpm && (q.twist || '') === (p.twist || '');
    const exactLoose = sameSet(q.words, p.words) && filOk(p) && sameTpm && (!q.twist || !p.twist || q.twist === p.twist);
    let tier, why;
    if (!filOk(p)) { tier = 4; why = `same count, ${p.fil} filaments`; }
    else if (!sameTpm) { tier = 3; why = p.tpm ? `same count, ${p.tpm} TPM` : 'same count, not twisted'; }
    else if (exactWords) { tier = 0; why = 'same'; }
    else if (exactLoose) { tier = 1; why = 'same, one side leaves out filaments or twist'; }
    else if (subset(q.words, p.words) || subset(p.words, q.words)) { tier = 2; why = q.words.length < p.words.length ? `adds ${p.words.filter((w) => !q.words.includes(w)).join(', ')}` : `leaves out ${q.words.filter((w) => !p.words.includes(w)).join(', ')}`; }
    else if (wordSound(q.words, p.words)) { tier = 2; why = 'sounds alike'; }
    else { tier = 3; why = 'same count, other type'; }
    scored.push({ yarn: y, p, tier, why });
  }
  scored.sort((a, b) => a.tier - b.tier || roleFit(a.p, side) - roleFit(b.p, side));
  // with a side known, a wrong-side twin is hidden when its right-side twin is listed (Y3)
  const shown = side ? scored.filter((s) => !(roleFit(s.p, side) === 2 && scored.some((o) => o !== s && roleFit(o.p, side) < 2 && twinKey(o.p) === twinKey(s.p)))) : scored;
  const t0 = shown.filter((s) => s.tier === 0);
  const top = t0.length ? t0 : shown.filter((s) => s.tier === 1);
  if (top.length) {
    const best = top.filter((s) => roleFit(s.p, side) === roleFit(top[0].p, side));
    if (best.length === 1) return { q, how: 'exact', pick: best[0].yarn, options: shown };
    return { q, how: 'ask', pick: null, options: shown };
  }
  if (!shown.length) return { q, how: 'none', pick: null, options: [] };
  return { q, how: 'ask', pick: null, options: shown };
}

// ---------- fabric names (F5) ----------
const wordLike = (x, y) => x === y || soundKey(x) === soundKey(y) || (Math.min(soundKey(x).length, soundKey(y).length) >= 4 && lev(soundKey(x), soundKey(y)) <= 1) || (Math.min(x.length, y.length) >= 5 && dice(x, y) >= 0.75);

// same | sound | close | part | no. a, b: fabricKey results.
export function nameLike(a, b) {
  if (!a.text || !b.text) return 'no';
  const numsSame = a.nums.join(',') === b.nums.join(',');
  if (a.text === b.text && numsSame) return 'same';
  if (!numsSame) return 'no';
  if (a.sound === b.sound || a.sound.replace(/ /g, '') === b.sound.replace(/ /g, '')) return 'sound';
  const bothBlend = a.words.length !== a.core.length && b.words.length !== b.core.length;
  const A = bothBlend ? a.words : a.core.length ? a.core : a.words;
  const B = bothBlend ? b.words : b.core.length ? b.core : b.words;
  if (A.length === B.length && A.every((x, i) => wordLike(x, B[i]))) return A.every((x, i) => soundKey(x) === soundKey(B[i])) ? 'sound' : 'close';
  const [S, L] = A.length <= B.length ? [A, B] : [B, A];
  const big = (w) => w.length >= 3;
  if (S.filter(big).length && S.filter(big).every((x) => L.includes(x))) return 'part';
  return 'no';
}

// Name check of a new name against every fabric: [{ fabric, how }] for every fabric that is not 'no'.
export function nameHits(name, rs, fabrics, isNew = true) {
  const k = fabricKey(name, rs, isNew);
  return fabrics.map((f) => ({ fabric: f, how: nameLike(k, fabricKey(f.name, f.reed_space_in, false)) })).filter((x) => x.how !== 'no');
}

// ---------- constructions (F6) ----------
// f: { rs, ppi, warp: [{ yarn, ends }], weft: [{ yarn, parts }] } with yarn = yarn id.
const yarnSet = (lines) => [...new Set((lines || []).map((l) => l.yarn))].sort().join('+');
export function constructionLike(a, b) {
  if (yarnSet(a.warp) !== yarnSet(b.warp) || yarnSet(a.weft) !== yarnSet(b.weft)) return 'no';
  const ends = (f) => f.warp.reduce((s, l) => s + (Number(l.ends) || 0), 0);
  const dRs = Math.abs(Number(a.rs) - Number(b.rs));
  const dP = Math.abs(Number(a.ppi) - Number(b.ppi));
  const ea = ends(a), eb = ends(b);
  const dE = ea && eb ? Math.abs(ea - eb) / Math.max(ea, eb) : 1;
  if (dRs <= 0.5 && dP <= 0.5 && dE <= 0.005) return 'same';
  if (dRs <= 1 && dP <= 2 && dE <= 0.03) return 'near';
  return 'no';
}

// A fabric row and its lines as constructionLike wants them.
export function constructionOf(fabric, lines) {
  return {
    rs: fabric.reed_space_in,
    ppi: fabric.ppi,
    warp: (lines || []).filter((l) => l.side === 'warp').map((l) => ({ yarn: l.yarn_id, ends: l.ends })),
    weft: (lines || []).filter((l) => l.side === 'weft').map((l) => ({ yarn: l.yarn_id, parts: l.parts })),
  };
}
