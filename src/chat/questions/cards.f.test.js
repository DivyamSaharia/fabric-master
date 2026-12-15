// Cards F1–F27 (build spec 5.4, 8.1): built through resolveQuestion from a canned question on the demo master (plus the
// shared fixture rows); expected strings are worked out with the fabric page's own functions.
import { describe, it, expect } from 'vitest';
import { buildIndex, fabricCalc, fmt, loomPerDay, loomRealisation, priceForPick, productionForUnit, spindleRequirement, tfoPerSide, unitProfit, yarnConsumption } from '../../calc.js';
import { saleHistory, pastRateView } from '../../saleRates.js';
import { getState } from '../../store.js';
import { sampleTables } from '../../sampleData.js';
import { tablesB } from './cards.b.fixture.js';
import { ask, cardOf, kvRow, sideRow, msg } from './cards.a.helpers.js';

const idx = () => buildIndex(tablesB(), {}, {}, {});
const calcOf = (id) => { const i = idx(); return fabricCalc(i.fabricsById[id], i); };

describe('F1–F6', () => {
  it('F1 realisation: figures, footer and fixed line', () => {
    const r = ask('F1', { fabrics: ['Poly Crepe'] });
    const c = r.card;
    const k = calcOf('f_crepe');
    expect(kvRow(c, 'With VATAV').value).toBe(`${fmt.pick(k.realisationNetPerPick)} / pick`);
    expect(kvRow(c, 'With VATAV').sub).toBe(`${fmt.rs(k.realisationNetPerM)} / RFD m`);
    expect(kvRow(c, 'Without VATAV').value).toBe(`${fmt.pick(k.realisationPerPick)} / pick`);
    expect(kvRow(c, 'Sale rate').value).toBe(`${fmt.rs(k.price)} / RFD m`);
    expect(kvRow(c, 'VATAV').value).toBe('3%');
    expect(c.footer).toMatch(/^Master as of /);
    expect(c.money).toBe(true);
    expect(r.line).toBe('Realisation: Poly Crepe 60 (RFD)');
    expect(c.links[0].to).toBe('/fabric/f_crepe');
  });
  it('F1 lists what is missing', () => {
    const t = tablesB();
    t.Fabrics.push({ id: 'f_bare', name: 'Bare Satin', reed_space_in: 50, finish: 'Greige' });
    expect(msg(cardOf('F1', { fabrics: ['Bare Satin'] }, { tables: t }))).toMatch(/^To see every figure, add: pick/);
  });
  it('F2 profit per unit; no unit with a cost per pick says so', () => {
    const c = cardOf('F2', { fabrics: ['Poly Crepe'], unit: 'Unit 2' });
    const i = idx();
    const p = unitProfit(calcOf('f_crepe'), i.unitsById.u_2);
    expect(c.blocks[0].rows[0]).toEqual(['Unit 2', fmt.pick(p.costPerPick), fmt.signedPick(p.profitPerPick), fmt.rs(p.profitPerM)]);
    const t = tablesB();
    t.Assignments = t.Assignments.filter((a) => a.fabric_id !== 'f_pv');
    expect(msg(cardOf('F2', { fabrics: ['PV Plain'] }, { tables: t }))).toBe('PV Plain 60 is not in any unit with a cost per pick. Name a unit to see its profit.');
  });
  it('F3 sale rate now and days since', () => {
    const c = cardOf('F3', { fabrics: ['Poly Crepe'] });
    expect(kvRow(c, 'Sale rate').value).toBe('₹45.00 / RFD m');
    expect(kvRow(c, 'Sale date').value).toBe(fmt.date('2026-10-02'));
    expect(kvRow(c, 'Days since the sale date').value).toBe('71 days');
  });
  it('F4 history equals saleHistory; none says so', () => {
    const i = idx();
    const h = saleHistory(i.tables.Fabrics.find((f) => f.id === 'f_crepe'), i.saleRatesByFabric.f_crepe);
    const c = cardOf('F4', { fabrics: ['Poly Crepe'] });
    expect(c.blocks[0].items.map((x) => x.label)).toEqual(h.map((x) => fmt.rs(x.rate)));
    expect(c.blocks[0].items[0].value).toBe('In use');
    const t = tablesB();
    t.Fabrics.push({ id: 'f_bare', name: 'Bare Satin', reed_space_in: 50, finish: 'Greige' });
    expect(msg(cardOf('F4', { fabrics: ['Bare Satin'] }, { tables: t }))).toBe('No sale rate saved for Bare Satin 50.');
  });
  it('F5 by rate and by date (rate in use that day); neither asks', () => {
    const i = idx();
    const row = i.tables.Fabrics.find((f) => f.id === 'f_crepe');
    const h = saleHistory(row, i.saleRatesByFabric.f_crepe).find((x) => x.rate === 42);
    const v = pastRateView(row, h, i);
    const c = cardOf('F5', { fabrics: ['Poly Crepe'], numbers: { rate: '42' } });
    expect(sideRow(c, 'Realisation with VATAV / pick').values).toEqual([fmt.pick(v.then.realisationNetPerPick), fmt.pick(v.now.realisationNetPerPick)]);
    const d = cardOf('F5', { fabrics: ['Poly Crepe'], date: '1 Sep' });
    expect(d.notes.join(' ')).toMatch('No sale rate on 1 Sep 2026; the rate from 14 Aug 2026 was in use.');
    expect(ask('F5', { fabrics: ['Poly Crepe'] })).toMatchObject({ type: 'question', kind: 'info' });
    expect(msg(cardOf('F5', { fabrics: ['Poly Crepe'], numbers: { rate: '99' } }))).toBe('No sale rate of ₹99 in the history of Poly Crepe 60 (RFD).');
  });
  it('F6 today\'s sale rate on the yarn rates of a past date', () => {
    const i = idx();
    const v = pastRateView(i.tables.Fabrics.find((f) => f.id === 'f_pv'), { rate: 39, date: '2026-09-01' }, i);
    const c = cardOf('F6', { fabrics: ['PV Plain'], date: '1 Sep' });
    expect(sideRow(c, 'RM cost / greige m').values).toEqual([fmt.rs(v.then.rmCost), fmt.rs(v.now.rmCost)]);
    expect(c.blocks.find((b) => b.kind === 'table').rows.some((r) => r[1].startsWith('₹110'))).toBe(true);
  });
});

describe('F7–F11 what-ifs', () => {
  it('F7: master column equals F1, what-if column equals fabricCalc on the trial index; Try link; the store has no temp', () => {
    const c = cardOf('F7', { fabrics: ['Poly Crepe'], numbers: { rate: '₹61.75' } });
    const i = idx();
    const t = fabricCalc(i.fabricsById.f_crepe, { ...i, tempPrices: { f_crepe: 61.75 } });
    expect(sideRow(c, 'Realisation with VATAV / pick').values).toEqual([kvRow(cardOf('F1', { fabrics: ['Poly Crepe'] }), 'With VATAV').value.replace(' / pick', ''), fmt.pick(t.realisationNetPerPick)]);
    expect(sideRow(c, 'Profit at Unit 2 / pick').values[1]).toBe(fmt.signedPick(unitProfit(t, i.unitsById.u_2).profitPerPick));
    expect(c.tries).toEqual([{ label: 'Try ₹61.75 on the fabric page', to: '/fabric/f_crepe?try=sale&v=61.75' }]);
    const st = getState();
    expect([st.tempPrices, st.tempRates, st.tempDeltas, st.tempRpms]).toEqual([{}, {}, {}, {}]);
    expect(ask('F7', { fabrics: ['Poly Crepe'], numbers: { rate: '0' } })).toMatchObject({ kind: 'info' });
  });
  it('F8: a TPM yarn is tried through its base; a yarn not used says so; no base rate with a change says so', () => {
    const c = cardOf('F8', { fabrics: ['Poly Crepe'], yarn: '75D Polyester FDY 2000 TPM S/Z', numbers: { rate: '200' } });
    expect(c.blocks[0].head[2]).toBe('75D Polyester FDY at ₹150');
    expect(c.tries[0].to).toBe('/fabric/f_crepe?try=yarn&y=y_fdy75&v=150');
    const p = cardOf('F8', { fabrics: ['Poly Crepe'], yarn: '75D Polyester FDY', numbers: { change: '+10' } });
    expect(sideRow(p, 'Yarn rate').values).toEqual(['₹121', '₹131']);
    const i = idx();
    const t = fabricCalc(i.fabricsById.f_crepe, { ...i, tempRates: { y_fdy75: 131 } });
    expect(sideRow(p, 'Realisation with VATAV / pick').values[1]).toBe(fmt.pick(t.realisationNetPerPick));
    expect(msg(cardOf('F8', { fabrics: ['Poly Crepe'], yarn: '30s PV', numbers: { rate: '200' } }))).toBe('Poly Crepe 60 (RFD) does not use 30s PV.');
    const nt = tablesB();
    nt.YarnRates = nt.YarnRates.filter((r) => r.yarn_id !== 'y_pv30');
    expect(msg(cardOf('F8', { fabrics: ['PV Plain'], yarn: '30s PV', numbers: { change: '+10' } }, { tables: nt }))).toMatch(/30s PV has no rate yet/);
  });
  it('F9: metres and loom realisation at the typed RPM; Try link; a width the unit lacks', () => {
    const c = cardOf('F9', { fabrics: ['Poly Crepe'], numbers: { rpm: '650' } });
    const i = idx();
    const f = i.fabricsById.f_crepe;
    const m = fabricCalc(f, i);
    const t = fabricCalc(f, { ...i, tempRpms: { f_crepe: { sp: 650 } } });
    const a = loomPerDay(m, f, i.unitsById.u_2, 1, 190), b = loomPerDay(t, f, i.unitsById.u_2, 1, 190);
    expect(sideRow(c, 'Metres per loom per day · 190 cm, single panna').values).toEqual([`${fmt.int(a.mPerDay)} m`, `${fmt.int(b.mPerDay)} m`]);
    expect(sideRow(c, 'Loom realisation per day · 190 cm').values[1]).toBe(fmt.rs(loomRealisation(t, b), 0));
    expect(c.tries[0].to).toBe('/fabric/f_crepe?try=rpm&w=sp&v=650');
    expect(cardOf('F9', { fabrics: ['Poly Crepe'], unit: 'Unit 2', numbers: { rpm: '650' }, width: '280' }).tries[0].to).toBe('/fabric/f_crepe?try=rpm&w=dp&v=650');
  });
  it('F10: shortage, VATAV and TPM delta; greige gets no processing charge; a TPM delta has a Try link', () => {
    const c = cardOf('F10', { fabrics: ['Poly Crepe'], field: 'vatav', numbers: { value: '5%' } });
    const i = idx();
    const t = fabricCalc({ ...i.fabricsById.f_crepe, vatav_pct: 5 }, i);
    expect(sideRow(c, 'Realisation with VATAV / pick').values[1]).toBe(fmt.pick(t.realisationNetPerPick));
    expect(c.tries).toEqual([]);
    expect(msg(cardOf('F10', { fabrics: ['PV Plain'], field: 'processing_charge', numbers: { value: '5' } }))).toBe('Processing charge applies to RFD fabrics only.');
    expect(msg(cardOf('F10', { fabrics: ['Poly Crepe'], field: 'warp_shortage', numbers: { value: '120' } }))).toBe('120% is outside 0–100.');
    const d = cardOf('F10', { fabrics: ['Poly Crepe'], field: 'tpm_delta', numbers: { value: '60' } });
    expect(d.tries[0].to).toBe('/fabric/f_crepe?try=delta&y=y_tpm75&v=60');
    expect(ask('F10', { fabrics: ['Poly Crepe'], field: 'sale_rate', numbers: { value: '5' } })).toMatchObject({ kind: 'info' });
  });
  it('F11: break-even at a unit; the Try value is the next ₹0.25 up from priceForPick', () => {
    const c = cardOf('F11', { fabrics: ['Poly Crepe'], unit: 'Unit 2' });
    const i = idx();
    const p = priceForPick(calcOf('f_crepe'), i.fabricsById.f_crepe, 0.2);
    expect(kvRow(c, 'Sale rate needed').value).toBe(`${fmt.rs(p)} / RFD m`);
    const q = Math.ceil(p / 0.25) * 0.25;
    expect(q).toBeGreaterThanOrEqual(p);
    expect(q - p).toBeLessThan(0.25);
    expect(c.tries[0].to).toBe(`/fabric/f_crepe?try=sale&v=${Math.round(q * 100) / 100}`);
    const n = cardOf('F11', { fabrics: ['Poly Crepe'] });
    expect(kvRow(n, 'Target').value).toBe('No loss (realisation with VATAV is zero)');
  });
});

describe('F12–F27', () => {
  it('F12 RM cost table and total', () => {
    const c = cardOf('F12', { fabrics: ['Poly Crepe'] });
    const k = calcOf('f_crepe');
    expect(c.blocks[0].total).toEqual(['RM cost', '', '', fmt.n(k.totalGpm, 1), fmt.rs(k.rmCost)]);
    expect(kvRow(c, 'RM per RFD m').value).toBe(fmt.rs(k.rmPerSaleM));
  });
  it('F13 RFD breakdown; greige says so', () => {
    const k = calcOf('f_crepe');
    expect(kvRow(cardOf('F13', { fabrics: ['Poly Crepe'] }), 'Finishing cost').value).toBe(fmt.rs(k.finishingCost));
    expect(msg(cardOf('F13', { fabrics: ['PV Plain'] }))).toBe(`PV Plain 60 is greige: its cost is the raw material cost, ${fmt.rs(calcOf('f_pv').rmCost)} per metre.`);
  });
  it('F14 rates used with review status and the TPM row', () => {
    const c = cardOf('F14', { fabrics: ['Poly Crepe'] });
    expect(c.blocks[0].rows[0]).toEqual(['75D Polyester FDY', '₹121', '5 Dec 2026', '5 Dec 2026', 'OK']);
    expect(c.blocks[0].rows[1][0]).toBe('75D Polyester FDY 2000 TPM S/Z = base + ₹50');
  });
  it('F15 construction, F16 weight', () => {
    const c = cardOf('F15', { fabrics: ['Moss Crepe'] });
    expect(kvRow(c, 'Reed').value).toBe('96');
    expect(kvRow(c, 'Reed').sub).toBe('Other reeds: 88/2');
    expect(kvRow(c, 'Total ends').value).toBe('5,760');
    const g = cardOf('F16', { fabrics: ['PV Plain'] });
    expect(kvRow(g, 'GSM (on reed space)').value).toBe(fmt.n(calcOf('f_pv').gsm, 1));
    expect(calcOf('f_pv').gsm).toBeCloseTo(calcOf('f_pv').totalGpm / (60 * 0.0254), 9);
  });
  it('F17 metres per loom per day per group; F18 loom realisation', () => {
    const i = idx();
    const f = i.fabricsById.f_crepe;
    const g = productionForUnit(calcOf('f_crepe'), f, i.unitsById.u_2, i)[0];
    const c = cardOf('F17', { fabrics: ['Poly Crepe'] });
    expect(c.blocks[1].rows[0][4]).toBe(`${fmt.int(g.loom.mPerDay)} m`);
    const r = cardOf('F18', { fabrics: ['Poly Crepe'] });
    expect(r.blocks[0].rows[0][3]).toBe(fmt.rs(loomRealisation(calcOf('f_crepe'), g.loom), 0));
  });
  it('F19 yarn kg per loom and for N looms', () => {
    const i = idx();
    const f = i.fabricsById.f_crepe;
    const g = productionForUnit(calcOf('f_crepe'), f, i.unitsById.u_2, i)[0];
    const y = yarnConsumption(calcOf('f_crepe'), g.loom.mPerDay, 20);
    const c = cardOf('F19', { fabrics: ['Poly Crepe'], numbers: { looms: '20' } });
    expect(c.blocks[0].rows[0]).toEqual([y[0].yarn.name, 'Warp', fmt.n(y[0].kg, 2), fmt.n(y[0].allKg, 1)]);
  });
  it('F20 TFO per side; no TPM says so', () => {
    const i = idx();
    const tiles = tfoPerSide(calcOf('f_crepe'), i.unitsById.u_2, i);
    const c = cardOf('F20', { fabrics: ['Poly Crepe'] });
    expect(c.blocks[0].rows[0][2]).toBe(fmt.n(tiles[0].yarns[0].kgPerSide, 1));
    expect(msg(cardOf('F20', { fabrics: ['PV Plain'] }))).toBe('PV Plain 60 has no TPM yarn.');
  });
  it('F21 spindles × looms; never fills a missing RPM', () => {
    const i = idx();
    const req = spindleRequirement(calcOf('f_geo'), i.fabricsById.f_geo, i.unitsById.u_2, i);
    const c = cardOf('F21', { fabrics: ['Georgette'], numbers: { looms: '40' } });
    expect(c.blocks[0].rows[0][1]).toBe(fmt.int(Math.round(req.rows[0].cells[0].warp.value * 40)));
    expect(c.blocks[0].rows[1].slice(1).every((x) => x === 'No RPM')).toBe(true);
    expect(c.links.some((l) => l.label === 'Compare')).toBe(true);
  });
  it('F22 spindle profitability; F23 looms it fits (dobby needs dobby)', () => {
    expect(cardOf('F22', { fabrics: ['Poly Crepe'] }).blocks[0].rows[0].value).toMatch(/\/ pick \/ spindle$/);
    const c = cardOf('F23', { fabrics: ['Viscose Nylon Dobby'] });
    expect(c.blocks[0].rows.map((r) => r[2])).toEqual(['Yes', 'No: dobby fabric needs dobby looms']);
  });
  it('F24 beam length; F25 units; F26 gaps; F27 no twin', () => {
    expect(cardOf('F24', { fabrics: ['Georgette'] }).blocks[0].items[0].value).toBe('4,000 m');
    expect(cardOf('F25', { fabrics: ['Poly Crepe'] }).blocks[0].items.map((x) => x.label)).toEqual(['Unit 2', 'Chinese AJ', 'Waterjet']);
    const g = cardOf('F26', { fabrics: ['PV Plain'] });
    expect(g.blocks[0].items.map((x) => x.label)).toContain('No 190 cm RPM');
    expect(msg(cardOf('F27', { fabrics: ['Poly Crepe'] }))).toBe('Poly Crepe 60 (RFD) has no greige version with the same name, RS and yarns.');
  });
  it('F27 greige against RFD side by side', () => {
    const t = tablesB();
    t.Fabrics.push({ ...t.Fabrics.find((f) => f.id === 'f_pv'), id: 'f_pv_r', finish: 'RFD', rfd_shortage_pct: 5, price: 50 });
    t.FabricYarns.push({ id: 'lx1', fabric_id: 'f_pv_r', side: 'warp', yarn_id: 'y_pv30', ends: 4560, sort: 1 }, { id: 'lx2', fabric_id: 'f_pv_r', side: 'weft', yarn_id: 'y_fdy75', parts: 1, sort: 2 });
    const c = cardOf('F27', { fabrics: ['PV Plain 60'] }, { tables: t });
    expect(c.blocks[0].head).toEqual(['', 'PV Plain 60', 'PV Plain 60 (RFD)']);
  });
});

describe('master only (4.1)', () => {
  it('temporary rates on the device change no card', async () => {
    const store = await import('../../store.js');
    const types = { F1: { fabrics: ['Poly Crepe'] }, F7: { fabrics: ['Poly Crepe'], numbers: { rate: '50' } }, F9: { fabrics: ['Poly Crepe'], numbers: { rpm: '650' } }, F12: { fabrics: ['Poly Crepe'] }, F18: { fabrics: ['Poly Crepe'] }, F21: { fabrics: ['Georgette'] } };
    const t = sampleTables();
    const before = Object.fromEntries(Object.entries(types).map(([k, v]) => [k, JSON.stringify(cardOf(k, v, { tables: t }))]));
    store.setTempPrice('f_crepe', 70);
    store.setTempRate('y_fdy75', 300);
    store.setTempDelta('y_tpm60', 5);
    store.setTempRpm('f_crepe', 'sp', 500);
    try {
      for (const [k, v] of Object.entries(types)) expect(JSON.stringify(cardOf(k, v, { tables: t })), k).toBe(before[k]);
    } finally {
      store.clearEveryTemp();
    }
  });
});
