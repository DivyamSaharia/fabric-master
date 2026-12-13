// Build spec 9.3: the aiTestRun judge reads items with ChatKeys.silentPick; the app resolves them with findItem (fabrics
// and yarns) and matchUnit (units). For 40 texts on the demo master, both pick the same row or both ask.
import { describe, it, expect } from 'vitest';
import { silentPick } from './keys.js';
import { findItem } from './resolver.js';
import { matchUnit } from './questions/slots.js';
import { sampleTables } from '../sampleData.js';
import { buildIndex } from '../calc.js';

const tables = () => {
  const t = sampleTables();
  // a greige twin of an RFD fabric (same name and RS), and a second unit whose name holds the first one's
  t.Fabrics.push({ id: 'f_crepe_g', name: 'Poly Crepe', weave: 'Plain', reed_space_in: 60, ppi: 80, finish: '' });
  t.Fabrics.push({ id: 'f_nat', name: 'Natural Crape', weave: 'Plain', reed_space_in: 52.5, ppi: 70, finish: '' });
  t.Units.push({ id: 'u_21', name: 'Unit 21', type: 'Airjet', cost_per_pick: 0.2 });
  return t;
};

// the app: one item without asking, or null when it asks (a pick list, Did you mean or a search box)
const appPick = (text, kind, mi) => {
  if (kind === 'unit') {
    const m = matchUnit(text, mi);
    return m.all ? 'all' : m.unit ? m.unit.id : null;
  }
  const r = findItem(text, { idx: mi, aliases: [] }, [kind]);
  return r && r.item ? r.item.id : null;
};
const judgePick = (text, kind, t) => {
  const rows = kind === 'fabric' ? t.Fabrics : kind === 'yarn' ? t.Yarns : t.Units;
  const r = silentPick(text, kind, rows);
  return r ? (r.all ? 'all' : r.id) : null;
};

const TEXTS = [
  // fabrics: exact labels, case and spaces, stored names, name + RS, (RFD), sound-alikes, wrong RS, two hits
  ['fabric', 'Poly Crepe 60 (RFD)'], ['fabric', 'poly crepe 60 (rfd)'], ['fabric', 'Poly Crepe 60'], ['fabric', 'Poly Crepe'],
  ['fabric', 'Georgette 60 (RFD)'], ['fabric', 'Georgette'], ['fabric', 'Georgette 60'], ['fabric', 'PV Plain 60'],
  ['fabric', 'PV  plain'], ['fabric', 'Viscose Nylon Dobby 60'], ['fabric', 'Moss Crepe 60'], ['fabric', 'moss crepe'],
  ['fabric', 'Natural Crape 53'], ['fabric', 'Natural Crape'], ['fabric', 'Natral Crape 53'], ['fabric', 'Poly Crep 60 (RFD)'],
  ['fabric', 'Georgete 60 (RFD)'], ['fabric', 'PV Plain 61'], ['fabric', 'Moss'], ['fabric', 'Gajji Silk 64'],
  // yarns: exact, yarn key, TPM, sound-alikes, unknown
  ['yarn', '75D Polyester FDY'], ['yarn', '75 d poly fdy'], ['yarn', '30s Viscose'], ['yarn', '30s viscos'],
  ['yarn', '75D Polyester FDY 2000 TPM S/Z'], ['yarn', '75D TPMM 2000 S/Z'], ['yarn', '40D Nylon'], ['yarn', '40 nylon'],
  ['yarn', '60s vsf'], ['yarn', '100D Polyester FDY'],
  // units: all, names, squashed, words, digits whole, unknown
  ['unit', 'all units'], ['unit', 'sab unit'], ['unit', 'Unit 2'], ['unit', 'unit2'], ['unit', 'Unit 21'],
  ['unit', 'waterjet'], ['unit', 'Chinese AJ'], ['unit', 'chinese'], ['unit', 'unit'], ['unit', 'Weavelon 2'],
];

describe('silentPick agrees with the app (findItem, matchUnit)', () => {
  it('40 texts: both pick the same row, or both ask', () => {
    expect(TEXTS).toHaveLength(40);
    const t = tables();
    const mi = buildIndex(t, {}, {}, { tempDeltas: {}, tempRpms: {} });
    const rows = TEXTS.map(([kind, text]) => [kind, text, appPick(text, kind, mi), judgePick(text, kind, t)]);
    for (const [kind, text, app, judge] of rows) expect(judge, `${kind} "${text}"`).toBe(app);
    // the set covers both outcomes for every kind
    for (const kind of ['fabric', 'yarn', 'unit']) {
      expect(rows.some((r) => r[0] === kind && r[2] !== null), kind).toBe(true);
      expect(rows.some((r) => r[0] === kind && r[2] === null), kind).toBe(true);
    }
  });
});
