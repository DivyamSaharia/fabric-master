// A1–A4 cards (agent B), and two checks over every L, Y, U, P, H and A builder: they read the master only (a
// temporary rate set on this device changes no card) and they write nothing.
import { describe, it, expect } from 'vitest';
import { WHATS_NEW, WORDS, wordFor } from '../../guide/topics.js';
import { buildSearchIndex, searchPlaces } from '../../search.js';
import { getState, setTempDelta, setTempPrice, setTempRate, setTempRpm } from '../../store.js';
import { BUILDERS as L } from './cards/l.js';
import { BUILDERS as Y } from './cards/y.js';
import { BUILDERS as U } from './cards/u.js';
import { BUILDERS as P } from './cards/p.js';
import { BUILDERS as H } from './cards/h.js';
import { BUILDERS as A } from './cards/a.js';
import { planRef } from './slots.js';
import { S, X, blocks, items, kvRow, miB, tablesB } from './cards.b.fixture.js';

const mi = miB();
const x = X();

describe('A1 where is it', () => {
  it('the app search, first 5', () => {
    const c = A.A1(S({ words: 'compare spindles' }), mi, x);
    const want = searchPlaces(buildSearchIndex(mi, null).filter((i) => i.id !== 'g:new'), 'compare spindles', 5);
    expect(items(c).map((i) => i.to)).toEqual(want.map((w) => w.go));
    expect(items(c)[0]).toMatchObject({ label: 'Compare spindles', to: '/fabrics/compare' });
  });
  it('drops the asking words when the whole text finds nothing; none', () => {
    const c = A.A1(S({ words: 'where do i enter reed stock' }), mi, x);
    expect(items(c).map((i) => i.to)).toEqual(expect.arrayContaining(['/guide/units']));
    expect(items(A.A1(S({ words: 'planner kaha hai' }), mi, x))[0].to).toBe('/planner');
    expect(blocks(A.A1(S({ words: 'zzqx' }), mi, x), 'message')[0].text).toMatch(/^Nothing matches "zzqx"\./);
  });
});

describe('A2 what it means', () => {
  it('a word of the Guide word list', () => {
    const c = A.A2(S({ words: 'VATAV' }), mi, x);
    const w = wordFor('vatav');
    expect(blocks(c, 'message')[0].text).toBe(`${w[0]}: ${w[1]}`);
    expect(c.links[0].to).toBe('/guide/words');
  });
  it('a word inside the text, the longest first; a topic; none', () => {
    expect(blocks(A.A2(S({ words: 'what is TPM yarn' }), mi, x), 'message')[0].text).toBe(`TPM yarn: ${WORDS.find((w) => w[0] === 'TPM yarn')[1]}`);
    const t = A.A2(S({ words: 'spindle requirement' }), mi, x);
    expect(t.links[0].to).toMatch(/^\/guide\//);
    expect(blocks(A.A2(S({ words: 'zzqx' }), mi, x), 'message')[0].text).toBe('No meaning of "zzqx" is in the Guide.');
  });
});

describe("A3 what's new", () => {
  it('the last 5 lines, newest first', () => {
    const c = A.A3(S(), mi, x);
    expect(items(c).map((i) => i.label)).toEqual(WHATS_NEW.slice(0, 5).map((w) => w[0]));
    expect(items(c)[0].label).toBe(WHATS_NEW[0][0]);
    expect(c.links[0]).toEqual({ label: "Settings · What's new", to: '/guide/new' });
  });
});

describe('A4 is the data up to date', () => {
  it('sync times, versions and the connection', () => {
    const c = A.A4(S(), mi, x);
    expect(kvRow(c, 'Last sync').value).toBe(new Date(x.lastSync).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }));
    expect(kvRow(c, 'App version').value).toBe('1.44.0');
    expect(kvRow(c, 'Script version').value).toBe('19');
    expect(kvRow(c, 'Connection').value).toBe('Connected');
    const off = A.A4(S(), mi, X({ lastSync: '', copyAt: '', statusError: 'Failed to fetch' }));
    expect(kvRow(off, 'Last sync').value).toBe('Never');
    expect(kvRow(off, 'Last full load').value).toBe('Not saved yet');
    expect(kvRow(off, 'Connection').value).toBe('No connection: Failed to fetch');
  });
});

// One slot set per type (resolved rows from the fixture master).
function everyType(m) {
  const Yn = m.yarnsById, F = m.fabricsById, U2 = m.unitsById.u_2;
  const ref = (id) => planRef(m.tables.TfoBalancePlans.find((p) => p.id === id), m);
  return {
    L1: { yarn: Yn.y_fdy75 }, L2: { ranges: [{ field: 'realisation', min: -5, max: 5 }] }, L3: { ranges: [{ field: 'pick', min: 60, max: 100 }] }, L4: { reed: 88 }, L5: { words: 'crepe' }, L6: { field: 'yarn_rate' }, L7: { num: { days: 10 } }, L8: {}, L9: {}, L10: { unit: U2, width: 190 }, L11: {},
    Y1: { yarn: Yn.y_tpm75 }, Y2: { yarn: Yn.y_fdy75 }, Y3: { yarn: Yn.y_tpm75, date: '2026-11-01' }, Y4: { date: '2026-09-01' }, Y5: {}, Y6: {}, Y7: { yarn: Yn.y_tpm60 }, Y8: { yarn: Yn.y_fdy75 }, Y9: { yarn: Yn.y_tpm75 }, Y10: { words: '75D' },
    U1: { unit: U2 }, U2: {}, U3: {}, U4: { yarn: Yn.y_tpm75 }, U5: { inUseOnly: false }, U6: { unit: U2 }, U7: {},
    P1: {}, P2: {}, P3: {}, P4: { which: 'consumption' }, P5: { plans: [ref('bp1'), ref('bp2')] }, P6: {}, P7: {}, P8: { fabrics: [F.f_crepe] }, P9: {},
    H1: { fabrics: [F.f_crepe] }, H2: {}, H3: { yarn: Yn.y_ny20 }, H4: {}, H5: {}, H6: {},
    A1: { words: 'reed stock' }, A2: { words: 'panna' }, A3: {}, A4: {},
  };
}
const ALL = { ...L, ...Y, ...U, ...P, ...H, ...A };

describe('master only, and read only', () => {
  it('builds a card for every type of this file set', () => {
    const cases = everyType(mi);
    expect(Object.keys(cases).sort()).toEqual(Object.keys(ALL).sort());
    for (const [k, v] of Object.entries(cases)) {
      const out = ALL[k](S(v), mi, x);
      expect(out.ask, k).toBeUndefined();
      expect(out.type, k).toBe(k);
      expect(Array.isArray(out.blocks) && out.blocks.length, k).toBeTruthy();
      expect(JSON.parse(JSON.stringify(out)), k).toEqual(out); // plain JSON
    }
  });
  it('a temporary sale rate, yarn rate, TPM delta and loom RPM on this device change no card, and building writes nothing', () => {
    const tables = tablesB();
    const m1 = miB(tables);
    const before = Object.fromEntries(Object.entries(everyType(m1)).map(([k, v]) => [k, JSON.stringify(ALL[k](S(v), m1, x))]));
    const tablesBefore = JSON.stringify(tables);
    expect(setTempPrice('f_crepe', 61.75)).toBe(true);
    expect(setTempRate('y_fdy75', 199)).toBe(true);
    expect(setTempDelta('y_tpm75', 80)).toBe(true);
    expect(setTempRpm('f_crepe', 'dp', 650)).toBe(true);
    const temps = JSON.stringify([getState().tempPrices, getState().tempRates, getState().tempDeltas, getState().tempRpms]);
    const m2 = miB(tables);
    for (const [k, v] of Object.entries(everyType(m2))) expect(JSON.stringify(ALL[k](S(v), m2, x)), k).toBe(before[k]);
    expect(JSON.stringify([getState().tempPrices, getState().tempRates, getState().tempDeltas, getState().tempRpms])).toBe(temps);
    expect(JSON.stringify(tables)).toBe(tablesBefore);
  });
});
