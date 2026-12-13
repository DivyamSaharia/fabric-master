// H1–H6 cards (agent B). Change log and deleted lists are canned; Access and Settings lines must never show.
import { describe, it, expect } from 'vitest';
import { reedMismatch } from '../../reeds.js';
import { reviewList } from '../../rateReview.js';
import { entryTitle } from '../../screens/changes.jsx';
import { checkQuestion } from '../keys.js';
import { BUILDERS, logFields, logPartField, lookAlikes } from './cards/h.js';
import { missingRows } from './cards/l.js';
import { DELETED, LOG, S, TODAY, X, blocks, items, kvRow, miB, texts } from './cards.b.fixture.js';

const mi = miB();
const x = X();
const F = mi.fabricsById;
const Yn = mi.yarnsById;
const hidden = LOG.filter((e) => e.type === 'Access' || e.type === 'Settings');
const noHidden = (c) => {
  const t = texts(c);
  for (const e of hidden) {
    expect(t).not.toContain(entryTitle(e));
    if (e.details) expect(t).not.toContain(e.details);
  }
  expect(t).not.toMatch(/gave access|removed access|Review days/);
};

describe('logPartField: H1 field filter on Change log details', () => {
  const ONE = {
    sale_rate: 'Price 44 → 45', sale_date: 'Sale date 2026-10-01 → 2026-10-02', rpm_190: 'Loom RPM 800 → 820', rpm_280: 'Loom RPM double panna blank → 700',
    pick: 'PPI 80 → 82', rs: 'RS 60 → 61', ends: 'warp 75D Polyester FDY: Ends 6000 → 6100', greige_width: 'Greige width 57 → 58',
    warp_shortage: 'Warp shortage % 2 → 3', weft_shortage: 'Weft shortage % 2 → 3', rfd_shortage: 'RFD shortage % 8 → 9', vatav: 'VATAV % 3 → 4',
    processing_charge: 'Processing charge 7.5 → 8', brokering: 'Brokering % 1 → 2', tpm_delta: 'TPM delta 50 → 55', unit: 'added to Unit 2',
    reed: 'reed 100: Ends per dent blank → 3', beam_length: 'beam length on Toyota 190 cm Dobby: Beam length (m) 4000 → 4500', yarn_rate: 'new rate ₹121 from 2026-12-05',
    tfo_speed: '75D Polyester FDY 2000 TPM S/Z on M/C 1–12: RPM 18000 → 19000', weave: 'Weave Plain → Dobby', finish: 'Finish Greige → RFD', name: 'Name Poly Crepe → Poly Crepe 2',
    yarns: 'weft: Yarn 30s Viscose → 40D Nylon',
  };
  it('each line matches its own field and no other', () => {
    for (const [field, details] of Object.entries(ONE)) expect([...logFields(`${details}; via chat`)], field).toEqual([field]);
  });
  it('longest label first: double panna is not 190 cm, TPM delta is not TPM, sale date is not price', () => {
    expect(logPartField('Loom RPM double panna 700 → 720')).toBe('rpm_280');
    expect(logPartField('Loom RPM 700 → 720')).toBe('rpm_190');
    expect(logPartField('TPM 2000 → 2100')).toBe('');
    expect(logPartField('Sale date 2026-10-01 → 2026-10-02')).toBe('sale_date');
    expect(logPartField('new sale rate ₹45 from 2026-10-02')).toBe('sale_rate');
    expect(logPartField('Reed count 100 → 96')).toBe('');
    expect(logPartField('reed 100 added as the default')).toBe('reed');
    expect(logPartField('speed added for 75D Polyester FDY 2000 TPM S/Z on M/C 1–12, RPM 18000')).toBe('tfo_speed');
    expect(logPartField('removed weft 30s Viscose')).toBe('yarns');
  });
});

describe('H1 who changed an item', () => {
  it('lines for the item, newest first; Access and Settings never shown', () => {
    const c = BUILDERS.H1(S({ fabrics: [F.f_crepe] }), mi, x);
    expect(items(c).map((i) => i.label)).toEqual(['Ishaan changed Poly Crepe 60 (RFD)', 'Divyam changed Poly Crepe 60 (RFD)']);
    expect(items(c)[0]).toMatchObject({ sub: 'Price 44 → 45; via chat', value: '12 Dec 2026, 10:05' });
    expect(c.notes).toEqual(['Searches the last 500 changes.']);
    expect(c.links[0]).toEqual({ label: 'All its changes', to: '/changes?ref=f_crepe' });
    noHidden(c);
  });
  it('with a field', () => {
    const c = BUILDERS.H1(S({ fabrics: [F.f_crepe], field: 'rpm_280' }), mi, x);
    expect(items(c).map((i) => i.sub)).toEqual(['Loom RPM double panna blank → 700']);
    expect(blocks(BUILDERS.H1(S({ fabrics: [F.f_crepe], field: 'rpm_190' }), mi, x), 'message')[0].text).toBe('No change to Poly Crepe 60 (RFD) of that field found.');
  });
  it('a yarn; an empty log (demo) still says what it searched', () => {
    expect(items(BUILDERS.H1(S({ yarn: Yn.y_fdy75, field: 'yarn_rate' }), mi, x))[0].label).toBe('Kamlesh changed 75D Polyester FDY');
    const c = BUILDERS.H1(S({ fabrics: [F.f_geo] }), mi, X({ log: [] }));
    expect(blocks(c, 'message')[0].text).toBe('No change to Georgette 60 (RFD) found.');
    expect(c.notes).toContain('Searches the last 500 changes.');
  });
});

describe('H2 changes in a period or by a person', () => {
  it('today by default; never Access or Settings lines', () => {
    const c = BUILDERS.H2(S(), mi, x);
    expect(items(c).map((i) => i.label)).toEqual(['Ishaan changed Poly Crepe 60 (RFD)']);
    expect(c.notes).toEqual(['Today: 12 Dec 2026', 'Searches the last 500 changes.']);
    noHidden(c);
  });
  it('a person over a period', () => {
    const c = BUILDERS.H2(S({ person: 'Kamlesh', period: { from: '2026-12-01', to: TODAY, label: 'This month' } }), mi, x);
    expect(items(c).map((i) => i.label)).toEqual(['Kamlesh changed 75D Polyester FDY', 'Kamlesh added 20D Nylon']);
    const d = BUILDERS.H2(S({ person: 'Divyam', period: { from: '2026-12-01', to: TODAY, label: 'This month' } }), mi, x);
    expect(items(d).map((i) => i.label)).toEqual(['Divyam changed Poly Crepe 60 (RFD)']);
    noHidden(d);
  });
});

describe('H3 when an item was added', () => {
  it('a fabric from its created_at', () => {
    const c = BUILDERS.H3(S({ fabrics: [F.f_crepe] }), mi, x);
    expect(kvRow(c, 'Added').value).toMatch(/^18 Oct 2026, /);
    expect(kvRow(c, 'By').value).toBe('Not recorded');
  });
  it('a yarn from its first log line; none', () => {
    const c = BUILDERS.H3(S({ yarn: Yn.y_ny20 }), mi, x);
    expect(kvRow(c, 'Added').value).toBe('8 Dec 2026, 11:00');
    expect(kvRow(c, 'By').value).toBe('Kamlesh');
    expect(c.notes).toContain('Searches the last 500 changes.');
    expect(blocks(BUILDERS.H3(S({ yarn: Yn.y_fdy75 }), mi, x), 'message')[0].text).toBe('Added before the last 500 changes, or before the change log began.');
    noHidden(BUILDERS.H3(S({ fabrics: [{ ...F.f_crepe, created_at: '' }] }), mi, x));
  });
});

describe('H4 recently deleted (owner only)', () => {
  it('names, kinds, who and when for the last 30 days', () => {
    const c = BUILDERS.H4(S(), mi, x);
    expect(items(c)).toEqual([
      { label: 'Old Chiffon 44', sub: 'Fabric · 5 Dec 2026 · Divyam' },
      { label: '90D Old', sub: 'Yarn · 25 Nov 2026 · Divyam · restored' },
    ]);
    expect(texts(c)).not.toContain('Too Old 50');
    expect(texts(c)).not.toContain('counts');
    expect(c.notes).toContain('Restore is in Settings → Chatbot → Recently deleted.');
  });
  it('a non-owner gets the info step', () => {
    expect(BUILDERS.H4(S(), mi, X({ owner: false })).ask).toMatchObject({ kind: 'info', title: 'Only the owner can see Recently deleted.' });
    expect(DELETED.length).toBe(3);
  });
});

describe('H5 look-alikes and duplicates', () => {
  it('none in the demo master', () => {
    expect(blocks(BUILDERS.H5(S(), mi, x), 'message')[0].text).toBe('No look-alikes found.');
  });
  it('sound-alike fabric names (same RS and finish), near constructions, yarn doubles, double speed rows', () => {
    const t = { ...mi.tables };
    t.Fabrics = [...t.Fabrics, { ...t.Fabrics.find((f) => f.id === 'f_pv'), id: 'f_pv2', name: 'P V Plain' }, { ...t.Fabrics.find((f) => f.id === 'f_moss'), id: 'f_moss2', name: 'Mos Crepe', ppi: 85 }];
    t.FabricYarns = [...t.FabricYarns, ...t.FabricYarns.filter((l) => l.fabric_id === 'f_pv').map((l) => ({ ...l, id: `${l.id}b`, fabric_id: 'f_pv2' })), ...t.FabricYarns.filter((l) => l.fabric_id === 'f_moss').map((l) => ({ ...l, id: `${l.id}m`, fabric_id: 'f_moss2' }))];
    t.Yarns = [...t.Yarns, { id: 'y_fdy75b', name: '75D Polyester FDY', kind: 'base', material: 'Polyester', form: 'FDY', count: 75, count_unit: 'D', filaments: 36, lustre: 'SD' }];
    t.TfoSpeeds = [...t.TfoSpeeds, { ...t.TfoSpeeds[0], id: 'sp9' }];
    const mi2 = miB(t);
    const found = lookAlikes(mi2);
    expect(found.fabrics.map((p) => p.label)).toContain('Mos Crepe 60 · Moss Crepe 60');
    expect(found.constructions.map((p) => p.label)).toEqual(expect.arrayContaining(['Mos Crepe 60 · Moss Crepe 60']));
    expect(found.yarns[0]).toMatchObject({ label: '75D Polyester FDY · 75D Polyester FDY', sub: 'same yarn name' });
    expect(found.tfo_speeds[0].sub).toBe('2 speed rows at Unit 2');
    const c = BUILDERS.H5(S({ which: 'yarns' }), mi2, x);
    expect(blocks(c, 'list').length).toBe(1);
  });
});

describe('H6 master data health', () => {
  it('counts with drill-downs as raw slots; zero rows left out', () => {
    const c = BUILDERS.H6(S(), mi, x);
    const it = items(c);
    const rpm = it.find((i) => i.label === 'Fabrics with no 280 cm RPM');
    expect(rpm.value).toBe(String(missingRows('rpm_280', null, mi).length));
    expect(rpm.ask).toEqual({ type: 'L6', slots: { field: 'rpm_280', unit: '' } });
    expect(checkQuestion({ ...rpm.ask.slots, type: rpm.ask.type })).toMatchObject({ type: 'L6', field: 'rpm_280' });
    expect(it.find((i) => i.label === 'Yarn rates to review')).toMatchObject({ value: String(reviewList(mi, TODAY, 30).count), ask: { type: 'Y5', slots: {} } });
    expect(it.find((i) => i.label === 'Yarns with no rate').ask).toEqual({ type: 'Y6', slots: { which: 'no_rate' } });
    expect(it.some((i) => i.value === '0')).toBe(false);
    expect(it.find((i) => i.label === 'Fabrics on no unit')).toBeUndefined();
  });
  it('a unit; Sheet reed text differs lists its fabrics', () => {
    const c = BUILDERS.H6(S({ unit: mi.unitsById.u_2 }), mi, x);
    expect(items(c).find((i) => i.label.startsWith('Fabrics with no sale date')).ask.slots.unit).toBe('Unit 2');
    const t = { ...mi.tables, Fabrics: mi.tables.Fabrics.map((f) => (f.id === 'f_vn' ? { ...f, reed: '80' } : f)) };
    const mi2 = miB(t);
    expect(reedMismatch('f_vn', mi2)).toBeTruthy();
    const d = BUILDERS.H6(S(), mi2, x);
    expect(items(d).find((i) => i.label === 'Sheet reed text differs')).toEqual({ label: 'Sheet reed text differs', value: '1' });
    expect(items(d, 1)[0]).toEqual({ label: 'Viscose Nylon Dobby 60', sub: 'Sheet says 80, reeds say 88', to: '/fabric/f_vn' });
  });
});
