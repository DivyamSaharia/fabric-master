// What the Chatbot fills in on a new fabric when nothing was typed (28 Dec 2026, his rules):
// shortage 15% on a side with a TPM yarn, 10% on any other side, each side on its own;
// VATAV 5% when the warp and the weft each have a viscose yarn, else left blank.
import { baseOf, isTpm } from '../calc.js';
import { parseYarn } from './keys.js';

export const SHORTAGE_TPM = 15;
export const SHORTAGE_OTHER = 10;
export const VATAV_VISCOSE = 5;

const VISCOSE = ['VIS', 'VSF', 'LENZING', 'LIVA', 'ECOVERO'];
const OTHER_FIBRE = ['POLY', 'PV', 'COTTON', 'NYLON'];

// Many yarns have no Material in the master ("60s vsf", "30s lenzing"), so the name decides then. A blend is not viscose.
function viscoseBase(y) {
  if (!y) return false;
  const material = String(y.material || '').trim();
  const words = parseYarn(material || y.name).words;
  return words.some((w) => VISCOSE.includes(w)) && !words.some((w) => OTHER_FIBRE.includes(w));
}

// yarn: a master yarn or the new-yarn card's answers; newBase: the base yarn being created with it
export function yarnTraits(yarn, idx, newBase = null) {
  if (!yarn) return { tpm: false, viscose: false };
  const tpm = isTpm(yarn);
  return { tpm, viscose: viscoseBase(tpm ? newBase || baseOf(yarn, idx) || yarn : yarn) };
}

// lines: { warp, weft } as the resolver holds them → what each side has; known: false while it has no yarn yet
export function sideTraits(lines, idx) {
  // the same new yarn written again carries only the key of its first line, which holds the new base yarn
  const all = [...lines.warp, ...lines.weft];
  const newBase = (l) => l.newBase || (l.shared && (all.find((x) => x.key === l.shared) || {}).newBase) || null;
  const side = (list) => {
    const t = list.filter((l) => l.master || l.newYarn).map((l) => yarnTraits(l.master || l.newYarn, idx, newBase(l)));
    return { known: t.length > 0, tpm: t.some((x) => x.tpm), viscose: t.some((x) => x.viscose) };
  };
  return { warp: side(lines.warp), weft: side(lines.weft) };
}

export function defaultsFor({ warp, weft }) {
  return {
    warp_shortage: warp.tpm ? SHORTAGE_TPM : SHORTAGE_OTHER,
    weft_shortage: weft.tpm ? SHORTAGE_TPM : SHORTAGE_OTHER,
    vatav: warp.viscose && weft.viscose ? VATAV_VISCOSE : null,
  };
}

// "VATAV 3%", "Shortage: 12%", "Weft shortage 15" in a construction: the reading form has no field for them, so they come
// as lines not placed. A figure he wrote wins over the default. → { values, rest: the lines still not placed }
const RATE_LINE = /^(vatav|(?:(warp|weft)\s+)?shortage)\s*%?\s*[:=-]?\s*(\d+(?:\.\d+)?)\s*%?$/i;
export const isRateLine = (line) => RATE_LINE.test(String(line).trim());
export function writtenRates(unplaced) {
  const values = {};
  const rest = [];
  for (const u of unplaced) {
    const m = String(u).trim().match(RATE_LINE);
    const n = m ? Number(m[3]) : null;
    if (n === null || n >= 100) { rest.push(u); continue; }
    if (/^vatav$/i.test(m[1])) values.vatav = n;
    else for (const side of m[2] ? [m[2].toLowerCase()] : ['warp', 'weft']) values[`${side}_shortage`] = n;
  }
  return { values, rest };
}
