// Planner exports: a PDF and an Excel workbook of the plan on screen (saved or not).
import { fmt } from '../calc.js';
import { groupLabel, reedKey } from '../planner.js';
import { deliver, fitText, preloadExports, sheetFromRows, slug, tempRatesText, writeBook } from './exports.js';
import { getIndex, reviewInfo } from '../store.js';
import { planReview, planReviewText } from '../rateReview.js';
import { today } from '../schema.js';

// YYYY-MM-DD_plan_<unit>_<name>.pdf (unit left out when unknown).
export const planFileName = (meta, ext, money = true) => `${meta.date}_plan_${meta.unit ? `${slug(meta.unit)}_` : ''}${slug(meta.name || 'plan')}${money ? '' : '_no-revenue'}.${ext}`;
const withUnit = (model, meta) => ({ ...meta, unit: meta.unit || (model.unit ? model.unit.name : '') });

const r = (v, dp = 2) => (v === null || v === undefined ? '' : Math.round(v * 10 ** dp) / 10 ** dp);
const n1 = (v) => (v === null || v === undefined ? '—' : fmt.n(v, 1));
const n0 = (v) => (v === null || v === undefined ? '—' : fmt.int(v));
const signed = (v) => (v === null || v === undefined ? '—' : `${v > 0.05 ? '+' : v < -0.05 ? '−' : ''}${fmt.n(Math.abs(v), 1)}`);
const pctText = (v) => (v === null || v === undefined ? '—' : `${signed(v)}%`);
const setText = (s) => (s.value === null ? 'Enter' : fmt.n(s.value, s.value % 1 ? 1 : 0));
const soldText = (row) => (row.q.both ? (row.soldAs === 'rfd' ? 'RFD' : 'Greige') : row.soldAs === 'rfd' ? 'RFD' : 'Greige');

// Reeds (1.43.0, design 7.5): in both versions, with no markers (a reed not in master prints as a plain number).
// reeds = planner.reedUse(plan, idx); left out, the files have no reed column or block.
const rowReedOf = (reeds, b, x) => (reeds ? reeds.rows[reedKey(x.fabricId, b.group.id)] || null : null);
// "88"; a split "96 × 7, 88 × 7"; no reed "—"
export function reedCell(rr) {
  if (!rr || !rr.parts.length) return '—';
  if (rr.mode !== 'split') return String(rr.parts[0].count);
  const parts = rr.parts.some((p) => p.looms > 0) ? rr.parts.filter((p) => p.looms > 0) : rr.parts;
  return parts.map((p) => `${p.count} × ${fmt.int(p.looms)}`).join(', ');
}
// One block per loom width: [{ width, rows: [{ reed, used, stock, left, note }] }], widths with nothing left out.
export function reedBlocks(reeds) {
  if (!reeds) return [];
  return reeds.widths.map((w) => ({
    width: w.width,
    rows: [
      ...w.lines.map((l) => ({ reed: l.count, used: l.used, stock: l.stock, left: l.left, note: l.short ? 'short' : l.noStock ? 'no stock entered' : '' })),
      ...(w.noReed ? [{ reed: 'No reed set', used: w.noReed.looms, stock: null, left: null, note: w.noReed.qualities.join(', ') }] : []),
    ],
  })).filter((b) => b.rows.length);
}

// ₹ version only (1.36.0): one line naming the plan's yarn rates that need review.
function reviewNote(model) {
  const idx = getIndex();
  const info = reviewInfo(idx);
  const list = planReview(model, idx, info.now, info.days);
  return list.length ? [['Yarn rates to review', `${planReviewText(list, info.days)}: ${list.map((x) => x.yarn.name).join(', ')}`]] : [];
}

function summaryRows(model, meta, money) {
  const t = model.totals;
  return [
    ['Plan', meta.name],
    ['Plan date', meta.date],
    ['Unit', model.unit ? model.unit.name : ''],
    ['Looms entered', t.looms],
    ['Looms in unit', t.capacity],
    ['Production m/day', r(t.metresPerDay, 0)],
    ['Yarn used kg/day (all yarns, shortage included)', r(t.yarnKg, 1)],
    ...(model.hasTfo ? [
      ['TPM consumption kg/day', r(t.tpmConsumption, 1)],
      ['TFO output kg/day', r(t.tfoOutput, 1)],
      ['From outside kg/day', r(t.received, 1)],
      ['Net TPM balance kg/day', r(t.net, 1)],
      ['TPM yarns short', t.short],
    ] : []),
    ...(money ? [
      ['Plant realisation ₹/day', r(t.plantRealisation, 0)],
      ['Plant profit ₹/day', r(t.plantProfit, 0)],
      ['Cost per pick ₹', r(t.costPerPick, 4)],
      ['Average loom realisation ₹/loom/day', r(t.avgLoomRealisation, 0)],
      ['Average loom profit ₹/loom/day', r(t.avgLoomProfit, 0)],
      ['Average realisation ₹/pick (with VATAV, weighted by output)', r(t.avgPerPick, 4)],
      ['Average profit ₹/pick (weighted by output)', r(t.avgProfitPerPick, 4)],
      ...(tempRatesText(getIndex()) ? [['Note', tempRatesText(getIndex())]] : []),
      ...reviewNote(model),
    ] : []),
  ];
}

// money: false leaves out every rupee figure (realisation, per pick, per loom). The edited-settings markers are never shown.
export async function exportPlanPdf(model, metaIn, { money = true, reeds = null } = {}) {
  const meta = withUnit(model, metaIn);
  const { jsPDF, autoTable, font } = await preloadExports();
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });
  doc.addFileToVFS('DejaVuSans.ttf', font.DEJAVU_REGULAR);
  doc.addFont('DejaVuSans.ttf', 'DejaVu', 'normal');
  doc.addFileToVFS('DejaVuSans-Bold.ttf', font.DEJAVU_BOLD);
  doc.addFont('DejaVuSans-Bold.ttf', 'DejaVu', 'bold');
  doc.setFont('DejaVu', 'normal');
  const PW = 297, PH = 210, M = 12, W = PW - 2 * M;
  const ink = [28, 28, 30], grey = [108, 108, 112], accent = [43, 106, 31], red = [179, 38, 30];
  const t = model.totals;

  doc.setFontSize(9);
  doc.setTextColor(...grey);
  doc.text(`${model.unit ? model.unit.name : ''} · printed ${fmt.date(today())}${meta.unsaved ? ' · includes unsaved changes' : ''}`, M, 11);
  doc.setFont('DejaVu', 'bold');
  doc.setTextColor(...ink);
  // a long plan name: smaller, then two lines
  const title = fitText(doc, `Plan · ${meta.name} · ${fmt.date(meta.date)}${meta.unit ? ` · ${meta.unit}` : ''}`, W, [18, 16, 14, 12]);
  doc.text(title.length > 1 ? title : title[0], M, title.length > 1 ? 17.5 : 20);

  // tiles
  const tiles = [
    ...(money ? [
      ['Plant realisation', `${fmt.rs(t.plantRealisation, 0)} / day`, accent],
      ['Plant profit', `${fmt.rs(t.plantProfit, 0)} / day`, t.plantProfit !== null && t.plantProfit < 0 ? red : accent],
      ['Average loom', `${fmt.rs(t.avgLoomRealisation, 0)} / loom / day`, ink],
      ['Per pick', `${fmt.pick(t.avgPerPick)} · profit ${fmt.pick(t.avgProfitPerPick)}`, ink],
    ] : []),
    ['Yarn used', `${n1(t.yarnKg)} kg/day`, ink],
    ['Looms planned', `${t.looms} of ${t.capacity}`, t.looms > t.capacity ? red : ink],
    ...(model.hasTfo ? [
      ['TPM consumption', `${n1(t.tpmConsumption)} kg/day`, ink],
      ['TFO output', `${n1(t.tfoOutput)} kg/day`, ink],
      ['From outside', `${n1(t.received)} kg/day`, ink],
      ['Net TPM balance', `${signed(t.net)} kg/day`, t.net < -0.05 ? red : accent],
      ['Yarns short', `${t.short} of ${model.balance.length}`, t.short ? red : ink],
    ] : []),
  ];
  const tw = W / 4;
  tiles.forEach((x, i) => {
    const tx = M + (i % 4) * tw;
    const ty = 27 + Math.floor(i / 4) * 15;
    doc.setFont('DejaVu', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...grey);
    doc.text(x[0].toUpperCase(), tx, ty + 3);
    doc.setFont('DejaVu', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...x[2]);
    doc.text(x[1], tx, ty + 9);
  });
  let y = 27 + Math.ceil(tiles.length / 4) * 15 + 5;

  const table = (title, head, body, opts = {}) => {
    if (!body.length) return;
    // opts.whole (1.43.0): a short table that should not split across pages (about 6.5 mm a row with its title)
    if (y > PH - 30 || (opts.whole && y + 12 + (body.length + 1) * 6.5 > PH - 12)) {
      doc.addPage();
      y = 16;
    }
    doc.setFont('DejaVu', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...ink);
    doc.text(title, M, y);
    if (opts.note) {
      const tw2 = doc.getTextWidth(title);
      doc.setFont('DejaVu', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(...grey);
      doc.text(opts.note, M + tw2 + 4, y);
    }
    autoTable(doc, {
      startY: y + 2,
      head: [head],
      body,
      margin: { left: M, right: opts.width ? PW - M - opts.width : M },
      tableWidth: opts.width || W,
      styles: { font: 'DejaVu', fontSize: 8.5, cellPadding: 1.6, textColor: ink, lineColor: [209, 209, 214], lineWidth: 0.1 },
      headStyles: { font: 'DejaVu', fontStyle: 'bold', fillColor: [242, 242, 247], textColor: ink },
      columnStyles: Object.fromEntries(head.map((_, i) => [i, i === 0 ? {} : { halign: 'right' }]).concat(opts.left ? opts.left.map((i) => [i, { halign: 'left' }]) : [])),
      theme: 'grid',
    });
    y = doc.lastAutoTable.finalY + 7;
  };

  for (const b of model.groups) {
    if (!b.rows.length) continue;
    table(`Looms · ${groupLabel(b.group)}`, ['Quality', 'Sold as', 'Looms', ...(reeds ? ['Reed'] : []), 'Panna', 'RPM', 'Eff %', 'm/day per loom', 'm/day all looms', 'TPM kg/day', ...(money ? ['₹ / loom / day', 'Profit / loom / day'] : [])], b.rows.map((x) => [
      x.q.label, soldText(x), n0(x.looms), ...(reeds ? [reedCell(rowReedOf(reeds, b, x))] : []), x.panna === 2 ? 'double' : 'single', setText(x.rpm), setText(x.eff), n0(x.mPerDay), n0(x.mTotal), x.tpm ? n1(x.tpmKg) : '—', ...(money ? [x.realPerLoom === null ? '—' : fmt.rs(x.realPerLoom, 0), x.profitPerLoom === null ? '—' : fmt.rs(x.profitPerLoom, 0)] : []),
    ]), { note: `${n0(b.used)} of ${b.capacity === null ? '—' : n0(b.capacity)} looms${b.over ? ' · over capacity' : ''}`, left: reeds ? [1, 4] : [1, 3] });
  }
  for (const rb of reedBlocks(reeds)) {
    table(`Reeds · ${n0(rb.width)} cm`, ['Reed count', 'Used', 'Stock', 'Left'], rb.rows.map((x) => [
      String(x.reed), n0(x.used), x.stock === null ? '—' : n0(x.stock), x.left === null ? '—' : x.left < 0 ? `−${n0(-x.left)} short` : n0(x.left),
    ]), { note: 'one reed per running loom', width: 120, whole: true });
  }
  table('Production by quality', ['Quality', 'Looms', 'Metres / day', 'Share', 'Running on'], [
    ...model.production.map((x) => [x.q.label, n0(x.looms), n0(x.metres), model.totals.metresPerDay ? `${n1((x.metres / model.totals.metresPerDay) * 100)}%` : '—', x.byGroup.map((g) => `${groupLabel(g.group)} ${n0(g.looms)}`).join(', ')]),
    ...(model.production.length ? [['Total', n0(model.production.reduce((s, x) => s + x.looms, 0)), n0(model.totals.metresPerDay), '', '']] : []),
  ], { left: [4] });
  for (const b of model.types) {
    if (!b.rows.length) continue;
    table(`TFO · ${b.type.name}`, ['Yarn', 'Sides', 'TFO RPM', 'kg / side / day', 'Output kg/day'], b.rows.map((x) => [x.yarn.name, n0(x.sides), setText(x.rpm), n1(x.perSideKg), n1(x.output)]), {
      note: `${n0(b.used)} of ${b.avail.value === null ? '—' : n0(b.avail.value)} sides · ${b.eff.value === null ? '—' : fmt.n(b.eff.value, b.eff.value % 1 ? 1 : 0)}% efficiency · ${n0(b.perSide)} spindles per side`,
    });
  }
  table('Received from outside', ['Yarn', 'kg/day'], model.receipts.map((x) => [x.yarn.name, n1(x.kg)]));
  table('Yarn consumption · all yarns (shortage included)', ['Yarn', 'Kind', 'Warp kg/day', 'Weft kg/day', 'Total kg/day', 'Used in'], model.consumption.map((x) => [x.yarn.name, x.tpm ? 'TPM' : 'Base', n1(x.warp), n1(x.weft), n1(x.total), x.used.join(', ')]), { left: [1, 5] });
  table('TPM balance', ['TPM yarn', 'Consumption', 'TFO output', 'From outside', 'Balance kg/day', '% of consumption'], model.balance.map((x) => [x.yarn.name, n1(x.consumption), n1(x.output), n1(x.received), signed(x.balance), pctText(x.pct)]));

  doc.setFont('DejaVu', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...grey);
  const foot = 'Metres per loom per day = RPM × 1440 × efficiency / (PPI × 39.37) × panna.' + (model.hasTfo ? ' TFO kg per side per day = RPM / TPM × 60 × denier / 9000 × efficiency × 24 × spindles / 1000 (RPM as stored, already × 2).' : '') + (money ? " Loom realisation = realisation per pick with VATAV × metres × PPI. Profit = (realisation per pick − the unit's cost per pick) × metres × PPI." : '') + (money && tempRatesText(getIndex()) ? ` ${tempRatesText(getIndex())}` : '');
  if (y > PH - 14) doc.addPage();
  doc.text(doc.splitTextToSize(foot, W), M, PH - 9);
  await deliver(doc.output('blob'), planFileName(meta, 'pdf', money), `Plan ${meta.name}`);
}

export function planWorkbookRows(model, meta, { money = true, reeds = null } = {}) {
  const looms = model.groups.flatMap((b) => b.rows.map((x) => ({
    'Loom group': groupLabel(b.group),
    Quality: x.q.label,
    'Sold as': soldText(x),
    Looms: x.looms,
    ...(reeds ? { Reed: ((c) => (/^\d+$/.test(c) ? Number(c) : c))(reedCell(rowReedOf(reeds, b, x))) } : {}),
    Panna: x.panna === 2 ? 'double' : 'single',
    RPM: x.rpm.value ?? '',
    'Efficiency %': x.eff.value ?? '',
    PPI: x.ppi ?? '',
    'm/day per loom': r(x.mPerDay, 1),
    'm/day all looms': r(x.mTotal, 0),
    'TPM kg/day': x.tpm ? r(x.tpmKg, 2) : '',
    ...(money ? {
      '₹/pick with VATAV': r(x.perPick, 4),
      '₹/loom/day': r(x.realPerLoom, 0),
      '₹/day all looms': r(x.realTotal, 0),
      'Profit ₹/pick': r(x.profitPerPick, 4),
      'Profit ₹/loom/day': r(x.profitPerLoom, 0),
      'Profit ₹/day all looms': r(x.profitTotal, 0),
    } : {}),
  })));
  const tfo = model.types.flatMap((b) => b.rows.map((x) => ({
    'TFO type': b.type.name,
    Yarn: x.yarn.name,
    Sides: x.sides,
    'TFO RPM': x.rpm.value ?? '',
    'Efficiency %': b.eff.value ?? '',
    'Sides available': b.avail.value ?? '',
    'Spindles per side': b.perSide,
    'kg/side/day': r(x.perSideKg, 2),
    'Output kg/day': r(x.output, 2),
  })));
  return {
    Summary: summaryRows(model, meta, money).map(([k, v]) => ({ Field: k, Value: v })),
    Looms: looms,
    ...(reedBlocks(reeds).length ? {
      Reeds: reedBlocks(reeds).flatMap((rb) => rb.rows.map((x) => ({ 'Loom width cm': rb.width, 'Reed count': x.reed, Used: x.used, Stock: x.stock === null ? '—' : x.stock, Left: x.left === null ? '—' : x.left, Note: x.note }))),
    } : {}),
    Production: [
      ...model.production.map((x) => ({ Quality: x.q.label, Looms: x.looms, 'Metres/day': r(x.metres, 0), 'Share %': model.totals.metresPerDay ? r((x.metres / model.totals.metresPerDay) * 100, 1) : '', 'Running on': x.byGroup.map((g) => `${groupLabel(g.group)} ${g.looms}`).join(', ') })),
      ...(model.production.length ? [{ Quality: 'Total', Looms: model.production.reduce((s, x) => s + x.looms, 0), 'Metres/day': r(model.totals.metresPerDay, 0), 'Share %': '', 'Running on': '' }] : []),
    ],
    ...(model.hasTfo ? {
      TFO: tfo,
      Received: model.receipts.map((x) => ({ Yarn: x.yarn.name, 'kg/day': x.kg })),
    } : {}),
    'Yarn consumption': model.consumption.map((x) => ({ Yarn: x.yarn.name, Kind: x.tpm ? 'TPM' : 'Base', 'Warp kg/day': r(x.warp, 2), 'Weft kg/day': r(x.weft, 2), 'Total kg/day': r(x.total, 2), 'Used in': x.used.join(', ') })),
    ...(model.hasTfo ? {
      'TPM balance': model.balance.map((x) => ({ 'TPM yarn': x.yarn.name, 'Consumption kg/day': r(x.consumption, 2), 'TFO output kg/day': r(x.output, 2), 'From outside kg/day': r(x.received, 2), 'Balance kg/day': r(x.balance, 2), 'Balance % of consumption': x.pct === null ? '' : r(x.pct, 1) })),
    } : {}),
  };
}

export async function exportPlanXlsx(model, metaIn, { money = true, reeds = null } = {}) {
  const meta = withUnit(model, metaIn);
  const { XLSX } = await preloadExports();
  const wb = XLSX.utils.book_new();
  const sheets = planWorkbookRows(model, meta, { money, reeds });
  const empty = { Looms: { Note: 'No looms entered' }, Production: { Note: 'No looms entered' }, TFO: { Note: 'No TFO sides entered' }, Received: { Note: 'Nothing received from outside' }, 'Yarn consumption': { Note: 'No consumption' }, 'TPM balance': { Note: 'No TPM yarn' } };
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, sheetFromRows(XLSX, rows.length ? rows : [empty[name] || {}]), name);
  await deliver(writeBook(XLSX, wb), planFileName(meta, 'xlsx', money), `Plan ${meta.name}`);
}
