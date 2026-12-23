// Detailed fabric share: one model, drawn as a PDF and written as a one-sheet Excel file.
// Everything comes from the same calc the fabric page uses (calc.js); nothing is worked out differently here.
// Cells are plain strings, or { t, v }: t is the text the PDF prints, v the value Excel stores (numbers as numbers).
import {
  fmt, isTpm, loomRealisationForUnit, num, productionForUnit, rateReview, reviewDays, reviewText, spindleProfit, spindlesForUnit, tfoPerSide,
  tpmDelta, unitHasTfo, unitProfit, yarnRate, warpJobText,
} from '../calc.js';
import { getState } from '../store.js';
import { unitsOf } from '../describe.js';
import { beamRowsOf, slotLabel } from '../machines.js';
import { today } from '../schema.js';
import {
  PDF_LOOK, deliver, fileName, loadLogo, pdfFooter, pdfHeader, pdfHeading, pdfTableLook, pdfTile, preloadExports, shareGsm,
  tempRatesText, writeBook,
} from './exports.js';

export { setLogoForTests } from './exports.js';

const round = (v, dp) => (v === null || v === undefined ? '' : Math.round(v * 10 ** dp) / 10 ** dp);
// u: the unit Excel shows beside a number in label/value rows (tables carry it in the column heading)
const cell = (t, v, u = '') => ({ t, v, u });
const N = (v, dp = 1, unit = '') => (v === null || v === undefined ? cell('—', '') : cell(`${fmt.n(v, dp)}${unit}`, round(v, dp), unit.trim()));
const I = (v, unit = '') => (v === null || v === undefined ? cell('—', '') : cell(`${fmt.int(v)}${unit}`, Math.round(v), unit.trim()));
const R = (v, dp = 2, unit = '') => (v === null || v === undefined ? cell('—', '') : cell(`${fmt.rs(v, dp)}${unit}`, round(v, dp), `₹${unit}`));
const PK = (v) => (v === null || v === undefined ? cell('—', '') : cell(`${fmt.pick(v)} / pick`, round(v, 4), '₹ / pick'));
const SP = (v) => (v === null || v === undefined ? cell('—', '') : cell(`${fmt.signedPick(v)} / pick`, round(v, 4), '₹ / pick'));
const PCT = (v) => (num(v) === null ? cell('—', '') : cell(`${fmt.n(num(v), num(v) % 1 ? 1 : 0)}%`, num(v), '%'));
export const cellText = (c) => (c && typeof c === 'object' ? c.t : c === null || c === undefined ? '' : String(c));
// The PDF font has no "÷" glyph (jsPDF drops the rest of the line after it), so the PDF writes "/".
const pdfText = (c) => cellText(c).replace(/÷/g, '/');
export const cellValue = (c) => (c && typeof c === 'object' ? c.v : c === null || c === undefined ? '' : c);

// Yarn rate review (1.36.0): " · not checked for 43 days" after a master rate that needs review.
// Follows the Yarn rates switch (the table and note are left out with it). Never in Basic.
function reviewOf(yarn, idx) {
  const r = rateReview(yarn, idx, today(), reviewDays(getState().meta));
  return r && r.needs ? r : null;
}
const reviewTail = (rv) => (rv ? ` · ${reviewText(rv)}` : '');

// Rate used for one yarn and where it comes from.
function rateRow(yarn, idx) {
  const r = yarnRate(yarn, idx);
  const rv = reviewOf(yarn, idx);
  const tpm = isTpm(yarn);
  const base = tpm ? idx.yarnsById[yarn.base_yarn_id] : null;
  if (!r) return [yarn.name, tpm ? 'TPM' : 'Base', base ? base.name : '—', '—', tpm ? R(tpmDelta(yarn)) : '—', '—', 'No rate'];
  if (tpm) {
    const ms = (v) => (v === null || v === undefined ? 'not set' : fmt.rate(v));
    const b = r.tempBase ? `Temporary base rate (master ${ms(r.masterBaseRate)})` : `Base rate from ${fmt.date(r.date) || '—'}${reviewTail(rv)}`;
    const d = r.tempDelta ? `temporary delta (master ${ms(r.masterDelta)})` : 'delta';
    return [yarn.name, 'TPM', base ? base.name : '—', R(r.baseRate), R(r.delta), R(r.rate), `${b} + ${d}`];
  }
  return [yarn.name, 'Base', '—', R(r.rate), '—', R(r.rate), r.temp ? `Temporary (master ${r.masterRate === null ? 'not set' : fmt.rate(r.masterRate)})` : `Master, from ${fmt.date(r.date) || '—'}${reviewTail(rv)}`];
}

// One note line naming the fabric's base yarns whose rate needs review, or ''.
function reviewNote(calc, idx) {
  const seen = new Set();
  const list = [];
  for (const x of [...calc.warp, ...calc.weft]) {
    const rv = x.yarn ? reviewOf(x.yarn, idx) : null;
    if (!rv || !rv.base || seen.has(rv.base.id)) continue;
    seen.add(rv.base.id);
    list.push(`${rv.base.name} (${reviewText(rv)})`);
  }
  return list.length ? `Yarn rates to review (not checked in the last ${reviewDays(getState().meta)} days): ${list.join(', ')}.` : '';
}

// ₹ switches on the Detailed share (1.29.0): the four groups of the old Includes ₹ share, plus loom realisation.
// Every switch starts on, so with nothing switched off the report is the same as before. A group switched off is
// left out completely (no row, column, tile, note or blank):
//   realisation: realisation per pick and per m, with and without VATAV; profit per pick; spindle profitability
//   sale: sale rate, sale date, VATAV % and ₹, temporary sale-rate note
//   yarn: Yarn rates table, Raw material cost table (rate and ₹/m per yarn, their total), TPM rate note, temporary yarn-rate note
//   costs: RM cost, RFD cost and its breakdown, unit cost per pick, profit per sale metre
//   loom: loom realisation (key figure tile, Looms table column, its note)
export const DETAILED_GROUPS = ['realisation', 'sale', 'yarn', 'costs', 'loom'];
// Unit-wise (1.31.0) is the sixth switch and holds no ₹ of its own: off, everything tied to a unit is left out
// (the unit block with cost and profit per pick and loom efficiency, Looms, Yarn-wise consumption, TFO and spindles,
// spindle profitability, the Profit and Loom realisation tiles, Beam length, the Loom RPM rows of Construction, and
// their method notes; the temporary RPM note still stays).
export const DETAILED_SWITCHES = [...DETAILED_GROUPS, 'units'];
export const DETAILED_ALL = Object.freeze({ realisation: true, sale: true, yarn: true, costs: true, loom: true, units: true });
export const DETAILED_NONE = Object.freeze({ realisation: false, sale: false, yarn: false, costs: false, loom: false, units: false });
export const detailedMoney = (m) => ({ ...DETAILED_ALL, ...(m || {}) });
const GROUP_WORDS = { realisation: 'realisation', sale: 'sale rate', yarn: 'yarn rates', costs: 'costs', loom: 'loom realisation' };
// "costs, yarn rates and profit" before 1.29.0; now what the file really holds
export function detailedContains(money) {
  const m = detailedMoney(money);
  // loom realisation is per unit, so it is not in the file with Unit-wise off
  const on = DETAILED_GROUPS.filter((g) => m[g] && (g !== 'loom' || m.units));
  if (on.length === DETAILED_GROUPS.length) return 'contains costs, yarn rates and profit';
  if (!on.length) return 'no ₹ figures';
  const w = on.map((g) => GROUP_WORDS[g]);
  return `contains ${w.length > 1 ? `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}` : w[0]}`;
}

export function detailedModel(fabric, calc, idx, money) {
  const m = detailedMoney(money);
  const rfd = calc.finish === 'RFD';
  const per = rfd ? 'RFD m' : 'm';
  const allUnits = unitsOf(fabric.id, idx);
  const units = m.units ? allUnits : [];
  const sections = [];
  // outside warping (1.48.0): shown only when the fabric has a charge; it goes with Costs
  const wj = calc.warpJob;
  const costName = rfd ? 'RFD cost' : wj ? 'Total cost' : 'RM cost';
  const pctTxt = (v) => (num(v) === null ? '—' : `${num(v)}%`);

  // key figures (first unit with a cost per pick for profit; first loom width for loom realisation)
  const costUnit = units.find((u) => num(u.cost_per_pick) !== null) || null;
  const profit = costUnit ? unitProfit(calc, costUnit) : null;
  const loomUnit = units.find((u) => (idx.loomGroupsByUnit[u.id] || []).length) || null;
  const firstLoom = loomUnit ? loomRealisationForUnit(calc, fabric, loomUnit, idx).find((x) => x.value !== null) || null : null;
  const figures = [
    ...(m.realisation ? [{ label: 'Realisation with VATAV', value: `${fmt.pick(calc.realisationNetPerPick)} / pick`, v: round(calc.realisationNetPerPick, 4), u: '₹ / pick', sub: `${fmt.rs(calc.realisationNetPerM)} / ${per}`, accent: true },
      { label: 'Without VATAV', value: `${fmt.pick(calc.realisationPerPick)} / pick`, v: round(calc.realisationPerPick, 4), u: '₹ / pick', sub: `${fmt.rs(calc.realisationPerM)} / ${per}` }] : []),
    ...(m.sale ? [{ label: 'Sale rate', value: `${fmt.rs(calc.price)} / ${per}`, v: round(calc.price, 2), u: `₹ / ${per}`, sub: calc.priceTemp ? `temporary · master ${calc.masterPrice === null ? 'not set' : fmt.rs(calc.masterPrice)}` : fmt.date(fabric.sale_date) ? `sale date ${fmt.date(fabric.sale_date)}` : 'no sale date' }] : []),
    ...(m.costs ? [{ label: costName, value: `${fmt.rs(calc.costPerSaleM)} / ${per}`, v: round(calc.costPerSaleM, 2), u: `₹ / ${per}`, sub: rfd ? `RM ${fmt.rs(calc.rmPerSaleM)}${wj ? ` + warping ${fmt.rs(calc.warpJobPerSaleM)}` : ''} + finishing ${fmt.rs(calc.finishingCost)}` : wj ? `RM ${fmt.rs(calc.rmCost)} + outside warping ${fmt.rs(calc.warpJobPerM)}` : 'shortage included' }] : []),
    // profit per pick goes with Realisation; the unit's cost per pick under it with Costs
    ...(profit && m.realisation ? [{ label: `Profit · ${costUnit.name}`, value: `${fmt.signedPick(profit.profitPerPick)} / pick`, v: round(profit.profitPerPick, 4), u: '₹ / pick', sub: m.costs ? `cost ${fmt.pick(profit.costPerPick)} / pick` : 'realisation with VATAV − unit cost' }] : []),
    ...(firstLoom && m.loom ? [{ label: `Loom realisation · ${fmt.int(firstLoom.width)} cm`, value: `${fmt.rs(firstLoom.value, 0)} / day`, v: round(firstLoom.value, 0), u: '₹ / loom / day', sub: `${loomUnit.name} · ${firstLoom.panna === 2 ? 'double' : 'single'} panna` }] : []),
    (() => {
      const g = shareGsm(calc);
      return { label: g.label, value: g.value === null ? '—' : fmt.n(g.value, 1), v: round(g.value, 1), u: 'g/m²', sub: `${fmt.n(calc.totalGpm, 1)} g/m · ${fmt.n(calc.kgPer100, 2)} kg/100 m` };
    })(),
  ];

  sections.push({
    title: 'Construction',
    kind: 'kv',
    rows: [
      ['Reed', fabric.reed || '—'],
      ['Pick (PPI)', calc.ppi === null ? '—' : I(calc.ppi)],
      ['Total ends', I(calc.totalEnds)],
      ['Reed space', calc.rs ? N(calc.rs, calc.rs % 1 ? 1 : 0, '″') : '—'],
      ['Weave', [fabric.weave, fabric.design_note].filter(Boolean).join(' · ') || '—'],
      ['Warp shortage', PCT(fabric.warp_shortage_pct)],
      ['Weft shortage', PCT(fabric.weft_shortage_pct)],
      // loom RPM is unit-wise (1.31.0): out with Unit-wise off
      ...(m.units ? [['Loom RPM · single panna', calc.rpmSp ? (calc.rpmTempSp ? { ...I(calc.rpmSp), t: `${fmt.int(calc.rpmSp)} (temporary, master ${calc.masterRpmSp ? fmt.int(calc.masterRpmSp) : 'not set'})`, temp: true } : I(calc.rpmSp)) : '—'],
      ['Loom RPM · double panna', calc.rpmDp ? (calc.rpmTempDp ? { ...I(calc.rpmDp), t: `${fmt.int(calc.rpmDp)} (temporary, master ${calc.masterRpmDp ? fmt.int(calc.masterRpmDp) : 'not set'})`, temp: true } : I(calc.rpmDp)) : '—']] : []),
      ['Finish', calc.finish],
      ['TFO class', calc.tfoClass],
      ...(fabric.end_use ? [['End use', fabric.end_use]] : []),
    ],
  });

  // yarn rates: one row per yarn, in warp then weft order
  const seen = new Set();
  const rateRows = [];
  for (const x of [...calc.warp, ...calc.weft]) {
    if (!x.yarn || seen.has(x.yarn.id)) continue;
    seen.add(x.yarn.id);
    rateRows.push(rateRow(x.yarn, idx));
  }
  if (m.yarn) sections.push({
    title: 'Yarn rates',
    kind: 'table',
    head: ['Yarn', 'Type', 'Base yarn', 'Base ₹/kg', 'Delta ₹/kg', 'Rate used ₹/kg', 'Basis'],
    align: { 3: 'right', 4: 'right', 5: 'right' },
    widths: { 6: 52 },
    rows: rateRows,
  });

  const lines = [...calc.warp, ...calc.weft];
  sections.push({
    title: 'Consumption per greige metre',
    note: 'Shortage included.',
    kind: 'table',
    head: ['Side', 'Yarn', 'Denier', 'Ends', 'Pick share %', 'g/m', 'kg/100 m'],
    align: { 2: 'right', 3: 'right', 4: 'right', 5: 'right', 6: 'right' },
    rows: [
      ...lines.map((x) => [
        x.line.side === 'warp' ? 'Warp' : 'Weft',
        `${x.yarn ? x.yarn.name : '—'}${x.line.pattern ? ` (${x.line.pattern})` : ''}`,
        N(x.denier, 1),
        x.line.side === 'warp' ? I(x.ends) : '',
        x.line.side === 'weft' ? N((x.share || 0) * 100, 1, '%') : '',
        N(x.gpm, 2),
        N(x.kgPer100, 3),
      ]),
      { total: true, cells: ['Total', '', '', '', '', N(calc.totalGpm, 2), N(calc.kgPer100, 3)] },
    ],
  });

  if (m.yarn) sections.push({
    title: 'Raw material cost per greige metre',
    kind: 'table',
    head: ['Side', 'Yarn', 'kg/m', 'Rate ₹/kg', '₹/m'],
    align: { 2: 'right', 3: 'right', 4: 'right' },
    rows: [
      ...lines.map((x) => [
        x.line.side === 'warp' ? 'Warp' : 'Weft',
        x.yarn ? x.yarn.name : '—',
        x.gpm === null ? cell('—', '') : N(x.gpm / 1000, 5),
        x.rate === null ? cell('—', '') : cell(`${fmt.n(x.rate, 2)}${x.temp ? ' (temp)' : ''}`, round(x.rate, 2)),
        R(x.costPerM),
      ]),
      // the sum of the ₹/m lines goes with Yarn rates; it is named RM cost only when Costs is on too
      { total: true, cells: [m.costs ? 'RM cost' : 'Total', '', '', '', R(calc.rmCost)] },
    ],
  });

  const g = calc.g;
  const jobNote = !wj ? '' : wj.basis === 'kg' ? `${warpJobText(wj)} × ${fmt.n(calc.warpGpm / 1000, 5)} kg per greige m` : warpJobText(wj);
  const brokering = rfd ? (num(fabric.brokering_pct) ?? 0) : 0;
  if (m.costs) sections.push({
    title: rfd ? 'Cost breakdown · RFD' : 'Cost breakdown · greige',
    kind: 'kv',
    single: true,
    rows: rfd
      ? [
          ['RM cost per greige m', R(calc.rmCost, 2, ' / m')],
          ['RFD shortage', PCT(fabric.rfd_shortage_pct)],
          ['Greige m per RFD m', N(g, 4), '1 ÷ (1 − RFD shortage)'],
          ['RM cost per RFD m', R(calc.rmPerSaleM, 2, ' / RFD m'), 'RM cost × greige m per RFD m'],
          ...(wj ? [['Outside warping', R(calc.warpJobPerSaleM, 2, ' / RFD m'), `${jobNote} × ${fmt.n(g, 4)}`]] : []),
          ['Processing', R(g !== null ? (num(fabric.processing_charge) ?? 0) * g : null, 2, ' / RFD m'), `${fmt.rs(num(fabric.processing_charge) ?? 0)} per greige m × ${fmt.n(g, 4)}`],
          ['Transportation', R(calc.transport, 2, ' / RFD m'), 'per RFD m, as is'],
          ['Brokering', R(calc.price !== null ? (brokering / 100) * calc.price : null, 2, ' / RFD m'), `${brokering}% of the sale rate`],
          ['Finishing cost', R(calc.finishingCost, 2, ' / RFD m'), 'processing + transportation + brokering'],
          { total: true, cells: ['RFD cost', R(calc.rfdCost, 2, ' / RFD m'), wj ? 'RM per RFD m + outside warping + finishing' : 'RM per RFD m + finishing'] },
        ]
      : wj ? [
          ['RM cost (shortage included)', R(calc.rmCost, 2, ' / m')],
          ['Outside warping', R(calc.warpJobPerM, 2, ' / m'), jobNote],
          { total: true, cells: ['Total cost', R(calc.greigeCost, 2, ' / m'), 'RM cost + outside warping'] },
        ] : [
          { total: true, cells: ['RM cost (shortage included)', R(calc.rmCost, 2, ' / m'), 'the whole cost for greige'] },
        ],
  });
  // Costs off: an RFD fabric keeps its RFD shortage (no ₹ in it)
  else if (rfd) sections.push({
    title: 'RFD shortage',
    kind: 'kv',
    single: true,
    rows: [
      ['RFD shortage', PCT(fabric.rfd_shortage_pct)],
      ['Greige m per RFD m', N(g, 4), '1 ÷ (1 − RFD shortage)'],
    ],
  });

  // [group, row]; null group = no ₹ in it
  const saleRows = [
      ['sale', ['Sale rate', R(calc.price, 2, ` / ${per}`), calc.priceTemp ? `temporary on this device · master ${calc.masterPrice === null ? 'not set' : fmt.rs(calc.masterPrice)}` : '']],
      ['sale', ['Sale date', fmt.date(fabric.sale_date) || '—']],
      ['costs', [costName, R(calc.costPerSaleM, 2, ` / ${per}`)]],
      ['realisation', ['Realisation without VATAV', R(calc.realisationPerM, 2, ` / ${per}`), 'sale rate − cost']],
      ['realisation', ['Realisation per pick without VATAV', PK(calc.realisationPerPick)]],
      ['sale', ['VATAV', calc.vatavPct ? cell(`${fmt.n(calc.vatavPct, calc.vatavPct % 1 ? 1 : 0)}% · −${fmt.rs(calc.vatavAmount)} / ${per}`, round(calc.vatavAmount, 2), `₹ / ${per} (VATAV ${fmt.n(calc.vatavPct, calc.vatavPct % 1 ? 1 : 0)}%)`) : cell('None', 0), calc.vatavPct ? '₹ off the sale rate' : '']],
      ['realisation', ['Realisation with VATAV', R(calc.realisationNetPerM, 2, ` / ${per}`)]],
      ['realisation', { total: true, cells: ['Realisation per pick with VATAV', PK(calc.realisationNetPerPick)] }],
  ].filter(([gr]) => !gr || m[gr]).map(([, r]) => r);
  const saleTitle = [m.sale ? 'Sale rate' : null, m.realisation ? 'realisation' : null].filter(Boolean).join(' and ');
  // Picks per sale metre was dropped in 1.31.0, so with Sale rate and Realisation off there is no section
  if (saleRows.length) sections.push({
    title: saleTitle.charAt(0).toUpperCase() + saleTitle.slice(1),
    kind: 'kv',
    single: true,
    rows: saleRows,
  });

  // per unit: profit, looms per width, yarn-wise kg, TFO and spindles
  for (const u of units) {
    const p = unitProfit(calc, u);
    const widths = loomRealisationForUnit(calc, fabric, u, idx);
    const prod = productionForUnit(calc, fabric, u, idx);
    const kv = [
      ...(m.costs ? [['Cost per pick', p.costPerPick === null ? '—' : cell(`${fmt.pick(p.costPerPick)} / pick`, round(p.costPerPick, 4), '₹ / pick')]] : []),
      ...(m.realisation ? [['Profit per pick (with VATAV)', SP(p.profitPerPick), m.costs ? 'realisation per pick with VATAV − cost per pick' : 'realisation per pick with VATAV − the unit\'s cost per pick']] : []),
      ...(m.costs ? [['Profit per sale metre', R(p.profitPerM, 2, ` / ${per}`)]] : []),
      ['Loom efficiency', PCT(u.loom_eff_pct), 'set on the unit'],
    ];
    // spindle profitability is profit per pick per spindle, so it goes with Realisation. It sits under the unit's
    // TFO and spindles table when the unit has one (1.29.0), else in the unit section as before.
    const sp = m.realisation ? spindleProfit(calc, fabric, u, idx) : null;
    const spRow = !sp ? null : sp.value !== null
      ? ['Spindle profitability', cell(fmt.spin(sp.value), round(sp.value, 6), '₹ / pick / spindle'), `per pick per spindle: profit per pick ÷ ${fmt.int(sp.spindles)} spindles a single panna loom needs on ${sp.type.name}`]
      : ['Spindle profitability', '—', sp.reason || ''];
    const tfoHere = unitHasTfo(calc, u, idx);
    if (spRow && !tfoHere) kv.push(spRow);
    sections.push({ title: `Unit · ${u.name}`, kind: 'kv', single: true, rows: kv, unitStart: true });

    if (widths.length) {
      sections.push({
        title: `Looms · ${u.name}`,
        note: 'Per loom per day.',
        kind: 'table',
        head: ['Loom width', 'Loom type', 'Panna', 'RPM', 'Efficiency %', 'm/day', 'Warp kg', 'Weft kg', ...(m.loom ? ['Loom realisation ₹/day'] : [])],
        align: { 3: 'right', 4: 'right', 5: 'right', 6: 'right', 7: 'right', 8: 'right' },
        rows: widths.map((w) => {
          const gs = prod.filter((x) => num(x.group.reed_width_cm) === w.width).map((x) => x.group.shedding || 'Plain');
          const l = w.loom;
          return [
            w.width ? `${fmt.int(w.width)} cm` : '—',
            [...new Set(gs)].join(', '),
            w.panna === 2 ? 'Double' : w.panna === 1 ? 'Single' : '—',
            l && l.rpm ? I(l.rpm) : '—',
            l ? PCT(l.eff) : '—',
            l ? I(l.mPerDay) : cell(w.reason || '—', ''),
            l ? N(l.warpKg, 1) : '—',
            l ? N(l.weftKg, 1) : '—',
            ...(m.loom ? [w.value === null ? cell(w.reason || '—', '') : R(w.value, 0, ' / day')] : []),
          ];
        }),
      });
      const byWidth = widths.map((w) => prod.find((x) => num(x.group.reed_width_cm) === w.width));
      const yarnKeys = [];
      for (const x of byWidth) for (const y of (x && x.yarns) || []) if (!yarnKeys.some((k) => k.side === y.side && k.yarn.id === y.yarn.id)) yarnKeys.push(y);
      if (yarnKeys.length) {
        sections.push({
          title: `Yarn-wise consumption · ${u.name}`,
          note: 'kg per loom per day, shortage included.',
          kind: 'table',
          head: ['Side', 'Yarn', ...widths.map((w) => `${fmt.int(w.width)} cm`)],
          align: Object.fromEntries(widths.map((_, i) => [i + 2, 'right'])),
          rows: yarnKeys.map((k) => [
            k.side === 'warp' ? 'Warp' : 'Weft',
            k.yarn.name,
            ...byWidth.map((x) => {
              const y = x && (x.yarns || []).find((o) => o.side === k.side && o.yarn.id === k.yarn.id);
              return N(y ? y.kg : null, 1);
            }),
          ]),
        });
      }
    }

    if (tfoHere) {
      const per = tfoPerSide(calc, u, idx);
      const s1 = spindlesForUnit(calc, fabric, u, idx, 1);
      const s2 = spindlesForUnit(calc, fabric, u, idx, 2);
      const spin = (list, typeId, yarnId) => {
        const s = list.find((x) => x.type.id === typeId);
        const parts = s ? s.perYarn.filter((p) => p.yarn.id === yarnId) : [];
        return parts.length && parts.every((p) => p.spindles !== null) ? parts.reduce((a, p) => a + p.spindles, 0) : null;
      };
      const rows = [];
      for (const t of per) {
        for (const y of t.yarns) {
          rows.push([
            t.type.name,
            y.yarn.name,
            y.sides.map((x) => (x === 'warp' ? 'Warp' : 'Weft')).join(' + '),
            y.rpm === null ? '—' : I(y.rpm),
            I(num(y.yarn.tpm)),
            PCT(y.eff),
            I(t.perSide),
            y.kgPerSide === null ? cell(y.reason || '—', '') : N(y.kgPerSide, 1),
            I(spin(s1, t.type.id, y.yarn.id)),
            I(spin(s2, t.type.id, y.yarn.id)),
          ]);
        }
        if (t.yarns.length > 1) {
          const a = s1.find((x) => x.type.id === t.type.id);
          const b = s2.find((x) => x.type.id === t.type.id);
          rows.push({ total: true, cells: [t.type.name, 'All TPM yarns', '', '', '', '', '', '', I(a ? a.total : null), I(b ? b.total : null)] });
        }
      }
      sections.push({
        title: `TFO and spindles · ${u.name}`,
        note: 'TFO RPM as stored (already × 2). kg per side per day. Spindles one loom needs per day.',
        kind: 'table',
        head: ['TFO type', 'TPM yarn', 'Side', 'TFO RPM', 'TPM', 'TFO eff. %', 'Spindles / side', 'kg / side', 'Spindles · single panna', 'Spindles · double panna'],
        align: { 3: 'right', 4: 'right', 5: 'right', 6: 'right', 7: 'right', 8: 'right', 9: 'right' },
        rows,
      });
      if (spRow) sections.push({ title: `TFO · spindle profitability · ${u.name}`, kind: 'kv', single: true, rows: [spRow] });
    }
  }
  if (m.units && !units.length) sections.push({ title: 'Units', kind: 'kv', single: true, rows: [['Units', 'Not assigned to any unit yet: no profit, loom or spindle figures']] });

  // beam length is per unit and loom group, so it goes with Unit-wise (1.31.0)
  const beams = m.units ? beamRowsOf(fabric.id, idx) : [];
  if (beams.length) {
    sections.push({
      title: 'Beam length',
      kind: 'table',
      head: ['Unit', 'Loom group', 'Beam length m'],
      align: { 2: 'right' },
      rows: beams.map((b) => [b.unit.name, slotLabel(b), b.length === null ? 'Not set' : N(b.length, 0, ' m')]),
    });
  }

  const profitNote = !m.units ? '' : [
    m.loom ? 'Loom realisation = realisation per pick with VATAV × metres per loom per day × PPI.' : '',
    m.realisation ? 'Profit per pick = realisation per pick with VATAV − the unit\'s cost per pick.' : '',
  ].filter(Boolean).join(' ');
  const notes = [
    `Consumption: warp g/m = ends × denier ÷ 9000 × (1 + warp shortage); weft g/m = PPI × reed space × pick share × denier ÷ 9000 × (1 + weft shortage). Shortage here: warp ${pctTxt(fabric.warp_shortage_pct)}, weft ${pctTxt(fabric.weft_shortage_pct)}.`,
    ...(shareGsm(calc).value !== null ? ['GSM is worked out on reed space: g/m ÷ reed space in metres.'] : []),
    ...(m.yarn ? ['A TPM yarn costs its base yarn rate plus its delta; a temporary base rate or delta, where typed, is used in their place.'] : []),
    ...(m.realisation ? [`Realisation per pick = (sale rate − ${rfd ? 'RFD cost' : !calc.warpJob ? 'RM cost' : m.costs ? 'RM cost − outside warping' : 'total cost'}) ÷ picks per sale metre (${rfd ? 'PPI × greige m per RFD m' : 'the PPI'}); with VATAV, the VATAV amount is also taken off.${rfd && m.costs ? ` RFD cost = ${calc.warpJob ? '(RM cost + outside warping)' : 'RM cost'} × greige m per RFD m + processing × greige m per RFD m + transportation + brokering % × sale rate.` : ''}`] : []),
    ...(m.units ? ['Loom metres per day = RPM × 1440 × loom efficiency ÷ (PPI × 39.37) × panna. Looms narrower than 250 cm use the fabric\'s single panna RPM; 280 cm looms use its double panna RPM (the 280 cm RPM), single or double panna, and single panna is not doubled. Loom efficiency is the unit\'s. Double panna where two reed spaces fit the loom\'s reed width (÷ 2.54, + 0.5″).'] : []),
    ...(profitNote ? [profitNote] : []),
    ...(m.units && calc.tpmLines.length ? [`TFO kg per spindle per day = TFO RPM ÷ TPM × 1440 × TFO efficiency × denier ÷ 9,000,000; the RPM is stored already × 2. kg per side = per spindle × spindles per side (252). Spindles per loom = TPM kg a loom uses per day ÷ kg per spindle per day.${m.realisation ? ' Spindle profitability = profit per pick ÷ spindles a single panna loom needs on the old TFO machines.' : ''}`] : []),
    ...(m.yarn ? ['Figures use the latest yarn rates.'] : []),
    ...(m.yarn && reviewNote(calc, idx) ? [reviewNote(calc, idx)] : []),
    ...(tempRatesText(idx, m) ? [tempRatesText(idx, m)] : []),
  ];

  return {
    title: fabric.name || 'Fabric',
    subtitle: [fabric.weave, fabric.design_note, fabric.end_use, calc.finish, calc.tfoClass].filter(Boolean).join(' · '),
    date: today(),
    figures,
    sections,
    notes,
    tempText: tempRatesText(idx, m),
    contains: `${detailedContains(m)}${m.units ? '' : '; no unit-wise figures'}`,
  };
}

// ---------- PDF ----------
export async function buildDetailedPdf(fabric, calc, idx, money) {
  const { jsPDF, autoTable, font } = await preloadExports();
  const m = detailedModel(fabric, calc, idx, money);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  doc.addFileToVFS('DejaVuSans.ttf', font.DEJAVU_REGULAR);
  doc.addFont('DejaVuSans.ttf', 'DejaVu', 'normal');
  doc.addFileToVFS('DejaVuSans-Bold.ttf', font.DEJAVU_BOLD);
  doc.addFont('DejaVuSans-Bold.ttf', 'DejaVu', 'bold');
  doc.setFont('DejaVu', 'normal');
  const PW = 210, PH = 297, M = 14, W = PW - 2 * M;
  const { ink, grey, line } = PDF_LOOK;
  const fill = PDF_LOOK.tileAccent;

  // header band (1.31.0): logo, report name, fabric, date, INTERNAL chip
  let y = pdfHeader(doc, {
    logo: await loadLogo(),
    kicker: 'HANUMAN GROUP · DETAILED FABRIC REPORT',
    title: m.title,
    subtitle: m.subtitle,
    right: fmt.date(m.date),
    chip: 'INTERNAL',
  });

  // key figures: tiles, four to a row
  const cols = 4, gap = 3, tw = (W - gap * (cols - 1)) / cols, th = 20;
  // a part-filled last row stretches its tiles across the page, so no lone tile and no gap (1.31.0)
  m.figures.forEach((f, i) => {
    const row = Math.floor(i / cols);
    const inRow = Math.min(cols, m.figures.length - row * cols);
    const w = inRow === cols ? tw : (W - gap * (inRow - 1)) / inRow;
    pdfTile(doc, M + (i % cols) * (w + gap), y + row * (th + gap), w, th, f);
  });
  y += Math.ceil(m.figures.length / cols) * (th + gap) + 5;

  const heading = (s) => {
    if (y > PH - 40) {
      doc.addPage();
      y = 18;
    }
    pdfHeading(doc, M, y, s.title);
    if (s.note) {
      doc.setFont('DejaVu', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(...grey);
      // a short note sits at the right of the heading, a long one on its own line under it
      if (s.note.length <= 50) doc.text(s.note, PW - M, y, { align: 'right' });
      else {
        y += 4.2;
        doc.text(s.note, M, y);
      }
    }
    y += 2.5;
  };
  const look = pdfTableLook();
  const base = {
    ...look,
    margin: { left: M, right: M, top: 16, bottom: 16 },
    tableWidth: W,
    styles: { ...look.styles, fontSize: 8.5, cellPadding: { top: 1.7, bottom: 1.7, left: 2.2, right: 2.2 } },
    headStyles: { ...look.headStyles, fontSize: 7.8 },
  };
  const totalStyle = { fontStyle: 'bold', fillColor: fill, textColor: PDF_LOOK.deep };
  const rowCells = (r) => (Array.isArray(r) ? r : r.cells);

  for (const s of m.sections) {
    if (s.unitStart && y > PH - 70) {
      doc.addPage();
      y = 18;
    }
    // a short section is not split over two pages
    const rowsHigh = (s.kind === 'kv' && !s.single ? Math.ceil(s.rows.length / 2) : s.rows.length) + (s.kind === 'table' ? 1.5 : 0);
    const est = rowsHigh * 6.4 + 10;
    const room = PH - 18 - y;
    if (est > room && (rowsHigh <= 7 || room < 45)) {
      doc.addPage();
      y = 18;
    }
    heading(s);
    if (s.kind === 'table') {
      const columnStyles = {};
      for (const [k, v] of Object.entries(s.align || {})) columnStyles[k] = { ...(columnStyles[k] || {}), halign: v };
      for (const [k, v] of Object.entries(s.widths || {})) columnStyles[k] = { ...(columnStyles[k] || {}), cellWidth: v };
      autoTable(doc, {
        ...base,
        startY: y,
        head: [s.head.map((h, i) => (s.align && s.align[i] === 'right' ? { content: h, styles: { halign: 'right' } } : h))],
        body: s.rows.map((r) => rowCells(r).map((c) => (Array.isArray(r) ? pdfText(c) : { content: pdfText(c), styles: totalStyle }))),
        columnStyles,
      });
    } else if (s.single) {
      autoTable(doc, {
        ...base,
        startY: y,
        body: s.rows.map((r) => {
          const c = rowCells(r);
          const total = !Array.isArray(r);
          const st = total ? totalStyle : {};
          return [{ content: pdfText(c[0]), styles: { ...st, textColor: total ? ink : grey } }, { content: pdfText(c[1]), styles: { ...st, fontStyle: 'bold', halign: 'right' } }, { content: pdfText(c[2] || ''), styles: { ...st, textColor: grey, fontSize: 7.5 } }];
        }),
        columnStyles: { 0: { cellWidth: 60 }, 1: { cellWidth: 50 } },
      });
    } else {
      // two label/value pairs per line
      const body = [];
      for (let i = 0; i < s.rows.length; i += 2) {
        const a = s.rows[i], b = s.rows[i + 1];
        body.push([pdfText(a[0]), pdfText(a[1]), b ? pdfText(b[0]) : '', b ? pdfText(b[1]) : '']);
      }
      autoTable(doc, { ...base, startY: y, body, columnStyles: { 0: { textColor: grey, cellWidth: 44 }, 1: { fontStyle: 'bold' }, 2: { textColor: grey, cellWidth: 44 }, 3: { fontStyle: 'bold' } } });
    }
    y = doc.lastAutoTable.finalY + 7;
  }

  // how the figures are worked out
  heading({ title: 'How these figures are worked out' });
  y += 2;
  doc.setFont('DejaVu', 'normal');
  doc.setFontSize(7.8);
  for (const n of m.notes) {
    const lines = doc.splitTextToSize(`• ${pdfText(n)}`, W);
    if (y + lines.length * 3.5 > PH - 16) {
      doc.addPage();
      y = 18;
    }
    doc.setTextColor(...(m.tempText && n === m.tempText ? [158, 90, 0] : grey));
    doc.text(lines, M, y);
    y += lines.length * 3.5 + 1.2;
  }

  pdfFooter(doc, `${m.title} · detailed report · ${fmt.date(m.date)} · internal: ${m.contains}`);
  return doc.output('blob');
}

export async function exportFabricPdfDetailed(fabric, calc, idx, opts = {}) {
  const blob = await buildDetailedPdf(fabric, calc, idx, opts.money);
  await deliver(blob, fileName(fabric.name, 'detailed', 'pdf'), `${fabric.name} detailed report`, opts);
}

// ---------- Excel: one sheet, the same sections top to bottom ----------
// Number formats (1.30.0). Only the display changes; every cell value is the same as before.
//   ₹ per pick 0.000 · other ₹ #,##0.00 · a % figure shows as a plain number; the unit column or the heading says %
export const Z_PICK = '0.000';
export const Z_PICK_SPINDLE = '0.000000'; // ₹ per pick per spindle is about 0.0003, so 0.000 would show zero
export const Z_RS = '#,##0.00';
// the unit text (label/value rows) or the column heading (tables) says what a number is
export function zFor(text) {
  const t = String(text || '');
  if (/pick\s*\/\s*spindle/i.test(t)) return Z_PICK_SPINDLE;
  if (t.includes('₹') && /pick/i.test(t)) return Z_PICK;
  if (t.includes('₹')) return Z_RS;
  return null;
}
// rows of the sheet with the format of each cell (null = none); aoa and formats are built in one pass
function detailedSheet(model) {
  const aoa = [];
  const z = [];
  const add = (row, fmts = []) => {
    aoa.push(row);
    z.push(fmts);
  };
  add([`Hanuman Group · Detailed fabric report · INTERNAL: ${model.contains || 'contains costs, yarn rates and profit'}`]);
  add([model.title]);
  add([model.subtitle]);
  add([`Date: ${fmt.date(model.date)}`]);
  add([]);
  add(['KEY FIGURES']);
  for (const f of model.figures) {
    if (f.v === '' || f.v === undefined) add([f.label, f.value, '', f.sub || '']);
    else add([f.label, f.v, f.u || '', f.sub || ''], [null, zFor(f.u)]);
  }
  for (const s of model.sections) {
    add([]);
    add([s.title.toUpperCase(), ...(s.note ? [s.note] : [])]);
    let colZ = [];
    if (s.kind === 'table') {
      add(s.head);
      colZ = s.head.map(zFor);
    }
    for (const r of s.rows) {
      const cells = Array.isArray(r) ? r : r.cells;
      if (s.kind === 'table') add(cells.map(cellValueOrText), colZ);
      else {
        const u = cells[1] && typeof cells[1] === 'object' && cellValue(cells[1]) !== '' ? cells[1].u || '' : '';
        add([cellText(cells[0]), cellValueOrText(cells[1]), u, cellText(cells[2] || '')], [null, zFor(u)]);
      }
    }
  }
  add([]);
  add(['HOW THESE FIGURES ARE WORKED OUT']);
  for (const n of model.notes) add([n]);
  return { aoa, z };
}
export function detailedAoa(model) {
  return detailedSheet(model).aoa;
}
// numbers go in as numbers; a blank number keeps its text ('—' or the reason)
const cellValueOrText = (c) => {
  const v = cellValue(c);
  return v === '' ? cellText(c) : v;
};

// SheetJS (community) cannot write a frozen pane or a page setup, so the sheet's XML gets them after writing:
// the first two rows (INTERNAL line and fabric name) stay in view, and the print is landscape A4, one page wide.
export const FROZEN_ROWS = 2;
async function polishSheetXml(blob) {
  const { unzipSync, zipSync, strFromU8, strToU8 } = await import('fflate');
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  const path = 'xl/worksheets/sheet1.xml';
  let xml = strFromU8(files[path]);
  const pane = `<pane ySplit="${FROZEN_ROWS}" topLeftCell="A${FROZEN_ROWS + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${FROZEN_ROWS + 1}" sqref="A${FROZEN_ROWS + 1}"/>`;
  xml = xml.replace(/<sheetView([^>]*?)\/>/, `<sheetView$1>${pane}</sheetView>`);
  if (!xml.includes('<sheetPr')) xml = xml.replace(/(<worksheet[^>]*>)/, '$1<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>');
  else xml = xml.replace(/<sheetPr([^>]*?)\/>/, '<sheetPr$1><pageSetUpPr fitToPage="1"/></sheetPr>');
  const setup = '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>';
  xml = /<pageMargins[^>]*\/>/.test(xml) ? xml.replace(/(<pageMargins[^>]*\/>)/, `$1${setup}`) : xml.replace('</worksheet>', `${setup}</worksheet>`);
  files[path] = strToU8(xml);
  return new Blob([zipSync(files)], { type: blob.type });
}

export async function buildDetailedXlsx(fabric, calc, idx, money) {
  const { XLSX } = await preloadExports();
  const model = detailedModel(fabric, calc, idx, money);
  const { aoa, z } = detailedSheet(model);
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  z.forEach((row, r) =>
    row.forEach((fmtZ, c) => {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      if (fmtZ && cell && cell.t === 'n') cell.z = fmtZ;
    }),
  );
  const widest = Math.max(...aoa.map((r) => r.length));
  ws['!cols'] = Array.from({ length: widest }, (_, i) => ({ wch: i === 0 ? 34 : i === 1 ? 26 : 18 }));
  ws['!merges'] = [0, 1, 2, 3].map((r) => ({ s: { r, c: 0 }, e: { r, c: Math.max(3, widest - 1) } }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Detailed report');
  const lastCol = XLSX.utils.encode_col(Math.max(3, widest - 1));
  wb.Workbook = { Names: [{ Name: '_xlnm.Print_Area', Sheet: 0, Ref: `'Detailed report'!$A$1:$${lastCol}$${aoa.length}` }] };
  return polishSheetXml(writeBook(XLSX, wb));
}

export async function exportFabricXlsxDetailed(fabric, calc, idx, opts = {}) {
  const blob = await buildDetailedXlsx(fabric, calc, idx, opts.money);
  await deliver(blob, fileName(fabric.name, 'detailed', 'xlsx'), `${fabric.name} detailed report`, opts);
}
