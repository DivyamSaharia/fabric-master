// L1–L11 cards (agent B): builders called directly with a resolved slot set; expected values from the screens' own
// functions on the demo master.
import { describe, it, expect } from 'vitest';
import { TFO_CLASSES, fabricCalc, fabricReview, reviewText, weftShares, groupPanna } from '../../calc.js';
import { fabricsToReview } from '../../rateReview.js';
import { reedsOf } from '../../reeds.js';
import { unitsOf } from '../../describe.js';
import { groupOptions, qualities } from '../../planner.js';
import { computeRows, defaultFilters, rpmPath } from '../../screens/fabrics.jsx';
import { BUILDERS } from './cards/l.js';
import { S, TODAY, X, items, kvRow, miB, texts, blocks } from './cards.b.fixture.js';

const mi = miB();
const x = X();
const F = mi.fabricsById;
const Yn = mi.yarnsById;

describe('L1 fabrics using a yarn', () => {
  it('lists every fabric with the yarn, ends or pick share, and through its TPM yarns', () => {
    const c = BUILDERS.L1(S({ yarn: Yn.y_fdy75 }), mi, x);
    const it = items(c);
    expect(it.map((i) => i.label)).toEqual([F.f_crepe.name, F.f_pv.name]);
    const share = weftShares((mi.linesByFabric.f_pv || []).filter((l) => l.side === 'weft'));
    expect(it[1].sub).toBe(`Weft · ${Math.round(share(mi.linesByFabric.f_pv[1]) * 100)}% of picks`);
    expect(it[0].sub).toBe('Warp · 6,000 ends; Weft · 100% of picks · through 75D Polyester FDY 2000 TPM S/Z');
    expect(c.links[0]).toEqual({ label: 'Open 75D Polyester FDY', to: '/yarn/y_fdy75' });
  });
  it('filters by side, and says when none', () => {
    expect(items(BUILDERS.L1(S({ yarn: Yn.y_fdy75, side: 'warp' }), mi, x)).map((i) => i.label)).toEqual([F.f_crepe.name]);
    const c = BUILDERS.L1(S({ yarn: Yn.y_ny20 }), mi, x);
    expect(blocks(c, 'message')[0].text).toBe('No fabric uses 20D Nylon.');
  });
});

describe('L2 fabrics by a property', () => {
  it('matches the Fabrics list filters (computeRows)', () => {
    const c = BUILDERS.L2(S({ filters: { weave: 'plain', finish: 'rfd' }, unit: mi.unitsById.u_2 }), mi, x);
    const rows = computeRows(mi, { unitId: 'u_2', filters: { ...defaultFilters(), weaves: ['Plain'], finish: 'RFD' } });
    expect(items(c).map((i) => i.label)).toEqual(rows.map((r) => r.fabric.name));
    expect(items(c)[0].sub).toBe(`RS 60 · Plain · RFD`);
    expect(c.links[0].to).toBe('/fabrics?unit=u_2');
  });
  it('TFO class, yarn and a realisation range (old-rate rows marked)', () => {
    const c = BUILDERS.L2(S({ filters: { tfo_class: 'weft_tpm' } }), mi, x);
    expect(items(c).map((i) => i.label).sort()).toEqual(computeRows(mi, { filters: { ...defaultFilters(), classes: [TFO_CLASSES[2]] } }).map((r) => r.fabric.name).sort());
    const r = BUILDERS.L2(S({ ranges: [{ field: 'realisation', min: -10, max: 10 }] }), mi, x);
    const review = fabricsToReview(mi, TODAY, 30);
    const want = computeRows(mi, { filters: { ...defaultFilters(), rMin: -10, rMax: 10 }, review });
    expect(items(r).map((i) => i.label)).toEqual(want.map((w) => w.fabric.name));
    expect(items(r).filter((i) => i.tone === 'amber').length).toBe(want.filter((w) => w.oldRates).length);
    expect(r.notes.join(' ')).toMatch(/of these fabrics use/);
  });
  it('asks when nothing is given', () => {
    expect(BUILDERS.L2(S(), mi, x).ask.title).toBe('Name a weave, finish, unit, yarn or range.');
  });
});

describe('L3 fabrics by a construction range', () => {
  it('pick range and a single RS', () => {
    const c = BUILDERS.L3(S({ ranges: [{ field: 'pick', min: 70, max: 85 }, { field: 'rs', min: 59.5, max: 60.5, single: true, value: 60 }] }), mi, x);
    const want = Object.values(F).filter((f) => { const k = fabricCalc(f, mi); return k.ppi >= 70 && k.ppi <= 85; }).map((f) => f.name).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    expect(items(c).map((i) => i.label)).toEqual(want);
    expect(items(c).find((i) => i.label === F.f_crepe.name).sub).toBe('Pick 80 · RS 60 · 6,000 ends · 100 EPI');
  });
  it('1.46.0: greige width is no longer used: a range or a missing-field ask gets a fixed reply', () => {
    const a = BUILDERS.L3(S({ ranges: [{ field: 'greige_width', min: 40, max: 50 }] }), mi, x);
    expect(JSON.stringify(a)).toContain('Greige width is no longer used.');
    const b = BUILDERS.L6(S({ field: 'greige_width' }), mi, x);
    expect(JSON.stringify(b)).toContain('Greige width is no longer used.');
  });
  it('ends per inch is worked out and noted', () => {
    const c = BUILDERS.L3(S({ ranges: [{ field: 'epi', min: 100, max: 100, single: true, value: 100 }] }), mi, x);
    expect(items(c).map((i) => i.label)).toEqual([F.f_crepe.name]);
    expect(c.notes).toContain('Ends per inch = total ends ÷ reed space (worked out).');
  });
});

describe('L4 fabrics on a reed', () => {
  it('default and other reeds, with ends per dent', () => {
    const c = BUILDERS.L4(S({ reed: 88 }), mi, x);
    expect(items(c)).toEqual([
      { label: F.f_moss.name, sub: 'other reed · 2 ends per dent', to: '/fabric/f_moss' },
      { label: F.f_vn.name, sub: 'default reed', to: '/fabric/f_vn' },
    ]);
    expect(reedsOf('f_moss', mi).find((r) => r.reed_count === 88).is_default).toBe(false);
    expect(items(BUILDERS.L4(S({ reed: 88, defaultOnly: true }), mi, x)).map((i) => i.label)).toEqual([F.f_vn.name]);
    expect(blocks(BUILDERS.L4(S({ reed: 150 }), mi, x), 'message')[0].text).toBe('No fabric runs on reed 150.');
  });
});

describe('L5 find by code or note', () => {
  it('design note, end use', () => {
    expect(items(BUILDERS.L5(S({ words: '16-shaft' }), mi, x))[0]).toEqual({ label: F.f_vn.name, sub: 'Design note: Small diamond, 16-shaft repeat', to: '/fabric/f_vn' });
    expect(items(BUILDERS.L5(S({ words: 'sarees' }), mi, x)).map((i) => i.label)).toEqual([F.f_geo.name, F.f_crepe.name]);
    expect(blocks(BUILDERS.L5(S({ words: '5404' }), mi, x), 'message')[0].text).toBe('No fabric has "5404" in its design note, code or end use.');
  });
});

describe('L6 fabrics missing a field', () => {
  it('280 cm RPM, with the Set link of the fabric editor', () => {
    const c = BUILDERS.L6(S({ field: 'rpm_280' }), mi, x);
    expect(items(c).length).toBe(Object.values(F).filter((f) => f.loom_rpm_dp === undefined || f.loom_rpm_dp === '').length);
    expect(items(c)[0].to).toBe(rpmPath(items(c)[0].to.split('/')[2], 'loom_rpm_dp'));
    expect(items(c)[0].value).toBe('Set 280 cm RPM');
  });
  it('unit filter, sale date, beam length and none', () => {
    const c = BUILDERS.L6(S({ field: 'sale_date', unit: mi.unitsById.u_caj }), mi, x);
    expect(items(c).map((i) => i.label)).toEqual(Object.values(F).filter((f) => !f.sale_date && unitsOf(f.id, mi).some((u) => u.id === 'u_caj')).map((f) => f.name));
    const b = BUILDERS.L6(S({ field: 'beam_length' }), mi, x);
    expect(items(b).find((i) => i.label === F.f_crepe.name).sub).toMatch(/Unit 2/);
    expect(blocks(BUILDERS.L6(S({ field: 'unit' }), mi, x), 'message')[0].text).toBe('None. Every fabric has it.');
  });
  it('asks for a field it does not know', () => {
    expect(BUILDERS.L6(S({ field: 'pick' }), mi, x).ask.kind).toBe('info');
  });
});

describe('L7 old sale rates', () => {
  it('older than N days, oldest first; no sale date apart', () => {
    const c = BUILDERS.L7(S({ num: { days: 60 } }), mi, x);
    expect(items(c, 0)).toEqual([{ label: F.f_crepe.name, value: '71 days', sub: '2 Oct 2026', to: '/fabric/f_crepe' }]);
    expect(items(c, 1).map((i) => i.label)).toEqual(Object.values(F).filter((f) => !f.sale_date && f.price).map((f) => f.name).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })));
    expect(blocks(BUILDERS.L7(S({ num: { days: 90 } }), mi, x), 'message')[0].text).toBe('No sale rate is older than 90 days.');
  });
});

describe('L8 fabrics on old yarn rates', () => {
  it('equals fabricsToReview, with each yarn and its review text', () => {
    const c = BUILDERS.L8(S(), mi, x);
    const ids = fabricsToReview(mi, TODAY, 30);
    expect(items(c).length).toBe(ids.size);
    const geo = items(c).find((i) => i.label === F.f_geo.name);
    const rev = fabricReview(fabricCalc(F.f_geo, mi), mi, TODAY, 30);
    expect(geo.sub).toBe(rev.map((r) => `${r.base.name} (${reviewText(r)})`).join(', '));
    expect(c.notes).toContain('A rate counts as old after 30 days.');
    expect(c.notes).toContain(`${ids.size} of these fabrics use yarn rates to review.`);
  });
});

describe('L9 not on any unit', () => {
  it('none in the demo; a fabric with no assignment is listed', () => {
    expect(blocks(BUILDERS.L9(S(), mi, x), 'message')[0].text).toBe('Every fabric is on a unit.');
    const t = miB(); // a fresh index (fresh tables) for this one
    const t2 = { ...t.tables, Assignments: t.tables.Assignments.filter((a) => a.fabric_id !== 'f_pv') };
    const mi2 = miB(t2);
    expect(items(BUILDERS.L9(S(), mi2, x)).map((i) => i.label)).toEqual([F.f_pv.name]);
  });
});

describe('L10 fabrics a loom group can run', () => {
  it('the Planner quality picker for the group, TPM first, with panna', () => {
    const g = mi.loomGroupsByUnit.u_2.find((x2) => x2.id === 'lg1');
    const c = BUILDERS.L10(S({ unit: mi.unitsById.u_2, group: g }), mi, x);
    const o = groupOptions(qualities(mi), g, mi);
    expect(items(c).map((i) => i.label)).toEqual([...o.tpm, ...o.other].map((q) => q.label));
    const p = groupPanna(F.f_vn.reed_space_in, g);
    expect(items(c).find((i) => i.label === F.f_vn.name).sub).toBe(`${p === 2 ? 'double' : 'single'} panna`);
  });
  it('width picks the group; a unit with no looms says so', () => {
    const c = BUILDERS.L10(S({ unit: mi.unitsById.u_2, width: 280 }), mi, x);
    expect(c.title).toBe('Fabrics for Unit 2 · Toyota · 280 cm · Plain');
    expect(items(c).some((i) => i.label === F.f_vn.name)).toBe(false); // dobby needs dobby looms
    expect(blocks(BUILDERS.L10(S({ unit: mi.unitsById.u_wj }), mi, x), 'message')[0].text).toBe('No loom groups entered for Waterjet yet.');
    expect(BUILDERS.L10(S({ unit: mi.unitsById.u_2 }), mi, x).ask.id).toBe('q:group');
  });
});

describe('L11 fabric count', () => {
  it('counts by finish, weave, TFO class and unit', () => {
    const c = BUILDERS.L11(S(), mi, x);
    const rows = computeRows(mi, {});
    expect(kvRow(c, 'Fabrics').value).toBe(String(rows.length));
    const t = blocks(c, 'table');
    expect(t[0].rows).toEqual([['Greige', String(rows.filter((r) => r.calc.finish === 'Greige').length)], ['RFD', String(rows.filter((r) => r.calc.finish === 'RFD').length)]]);
    expect(t[2].rows.map((r) => r[0])).toEqual(TFO_CLASSES);
    expect(t[3].rows.find((r) => r[0] === 'Unit 2')[1]).toBe(String(rows.filter((r) => r.units.some((u) => u.id === 'u_2')).length));
    const dobby = BUILDERS.L11(S({ filters: { weave: 'dobby' } }), mi, x);
    expect(kvRow(dobby, 'Fabrics').value).toBe('1');
    expect(texts(dobby)).toMatch(/Matching Dobby/);
  });
});
