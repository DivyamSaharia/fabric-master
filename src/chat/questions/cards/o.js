// Question cards O1–O5: one fabric and a quantity (build spec 5.4). Typed metres are sale metres (RFD metres for an RFD
// fabric), turned into greige metres by the RFD shortage. Nothing here is a plan; nothing is saved.
import { fabricCalc, fmt, isTpm, num, productionForUnit, tfoPerSide, unitProfit, yarnConsumption, loomPerDay, unitHasTfo, warpJobText } from '../../../calc.js';
import { labelOf } from '../../resolver.js';
import { card, kv, table, message, T, toneOf } from '../model.js';
import { costUnits, loomUnits, tfoUnitsFor } from '../slots.js';
import { fabricLink, plainNum, reviewNote } from './f.js';

const ask = (id, title, text) => ({ ask: { type: 'question', id, kind: 'info', title, text } });
const pannaText = (p) => (p === 2 ? 'double' : p === 1 ? 'single' : '—');
const unitName = (u) => `${u.name}${u.assumed ? ' (fabric not assigned to it)' : ''}`;
const sideName = (s) => (s === 'warp' ? 'Warp' : 'Weft');
const greigeM = (c, metres) => metres * (c.finish === 'RFD' ? c.g ?? 1 : 1);
const orderRow = (c, metres, gm) => ({ label: 'Order', value: c.finish === 'RFD' ? `${T.m(metres)} RFD` : T.m(metres), sub: c.finish === 'RFD' ? `= ${T.m(gm)} greige` : undefined });

function O1(s, mi) {
  const f = s.fabric;
  const metres = s.num.metres;
  if (!(metres > 0)) return ask('q:num:metres', 'The metres must be above zero.', 'Ask again with the metres.');
  const c = fabricCalc(f, mi);
  const gm = greigeM(c, metres);
  const rows = yarnConsumption(c, gm);
  const total = rows.every((r) => r.kg !== null) ? rows.reduce((a, r) => a + r.kg, 0) : null;
  return card('O1', {
    title: `Yarn for an order · ${labelOf(f)}`,
    blocks: [kv([orderRow(c, metres, gm)]), table(['Yarn', 'Side', 'kg'], rows.map((r) => [r.yarn.name, sideName(r.side), T.kg(r.kg, 1)]), { align: ['l', 'l', 'r'], total: ['Total', '', T.kg(total, 1)] })],
    notes: ['Shortage included.', total === null ? 'A yarn has no weight, so the total is not shown.' : ''],
    links: [fabricLink(f)],
  });
}

function O2(s, mi) {
  const f = s.fabric;
  const metres = s.num.metres;
  const looms = s.num.looms, days = s.num.days;
  if (looms !== null && days !== null) return ask('q:num:looms', 'Give looms or days, not both.');
  if (looms === null && days === null) return ask('q:num:looms', 'Give the looms or the days, like "on 10 looms".');
  if (!(metres > 0) || (looms !== null && !(looms > 0)) || (days !== null && !(days > 0))) return ask('q:num:metres', 'The numbers must be above zero.');
  const c = fabricCalc(f, mi);
  const gm = greigeM(c, metres);
  const unit = s.unit || loomUnits(f, mi)[0] || null;
  const title = `Time and looms for an order · ${labelOf(f)}`;
  if (!unit) return card('O2', { title, blocks: [message('No unit has loom groups and a loom efficiency yet.')], links: [fabricLink(f)] });
  const tiles = [];
  for (const g of productionForUnit(c, f, unit, mi)) {
    const wd = num(g.group.reed_width_cm);
    if (s.width !== null && wd !== s.width) continue;
    if (!tiles.some((t) => t.width === wd)) tiles.push({ width: wd, panna: g.panna, loom: g.loom, reason: g.reason });
  }
  if (!(mi.loomGroupsByUnit[unit.id] || []).length) tiles.push({ width: null, panna: 1, loom: loomPerDay(c, f, unit, 1), reason: null });
  const rows = tiles.map((t) => {
    const mpd = t.loom ? t.loom.mPerDay : null;
    const label = `${t.width === null ? '' : `${fmt.int(t.width)} cm · `}${pannaText(t.panna)} panna`;
    if (mpd === null) return [label, '—', (t.loom && t.loom.reason) || t.reason || '—'];
    return [label, T.int(mpd), looms !== null ? fmt.n(gm / (mpd * looms), 1) : T.int(Math.ceil(gm / (mpd * days)))];
  });
  const eff = num(unit.loom_eff_pct);
  return card('O2', {
    title,
    blocks: [
      kv([orderRow(c, metres, gm), looms !== null ? { label: 'Looms', value: T.int(looms) } : { label: 'Days', value: fmt.n(days, days % 1 ? 1 : 0) }]),
      rows.length ? table(['Width · panna', 'm / loom / day', looms !== null ? 'Days' : 'Looms'], rows, { align: ['l', 'r', 'r'] }) : message(`${unit.name} has no ${fmt.int(s.width)} cm looms ${labelOf(f)} can run on.`),
    ],
    notes: [unitName(unit), `At master RPM and ${unit.name}'s loom efficiency ${eff === null ? '(not set)' : T.pct(eff)}.`],
    links: [fabricLink(f)],
  });
}

function O3(s, mi) {
  const f = s.fabric;
  const y = s.yarn;
  const kg = s.num.kg;
  if (!(kg > 0)) return ask('q:num:kg', 'The kg must be above zero.', 'Ask again with the kg.');
  const c = fabricCalc(f, mi);
  const lines = [...c.warp, ...c.weft].filter((l) => l.yarn && l.yarn.id === y.id);
  const title = `Metres from a yarn quantity · ${labelOf(f)}`;
  if (!lines.length) {
    const via = [...c.warp, ...c.weft].find((l) => l.yarn && isTpm(l.yarn) && l.yarn.base_yarn_id === y.id);
    return card('O3', { title, blocks: [message(via ? `${labelOf(f)} uses ${y.name} through ${via.yarn.name}. Ask with the TPM yarn.` : `${labelOf(f)} does not use ${y.name}.`)], links: [fabricLink(f)] });
  }
  if (lines.some((l) => l.gpm === null)) return card('O3', { title, blocks: [message(`${y.name} has no weight in ${labelOf(f)}, so the metres can't be worked out.`)], links: [fabricLink(f)] });
  const gpmY = lines.reduce((a, l) => a + l.gpm, 0);
  const gm = (kg * 1000) / gpmY;
  const rfd = c.finish === 'RFD' && c.g;
  const rows = yarnConsumption(c, gm).map((r) => [r.yarn.name, sideName(r.side), T.kg(r.kg, 1)]);
  return card('O3', {
    title,
    blocks: [
      kv([{ label: `From ${T.kg(kg, kg % 1 ? 1 : 0)} of ${y.name}`, value: `${T.m(gm)} greige`, sub: rfd ? `= ${T.m(gm / c.g)} RFD` : undefined }]),
      table(['Yarn', 'Side', 'kg needed'], rows, { align: ['l', 'l', 'r'] }),
    ],
    notes: ['Shortage included.'],
    links: [fabricLink(f)],
  });
}

function O4(s, mi) {
  const f = s.fabric;
  const mpdTyped = s.num.metres_per_day;
  if (!(mpdTyped > 0)) return ask('q:num:metres_per_day', 'The metres a day must be above zero.', 'Ask again with the metres a day.');
  const c = fabricCalc(f, mi);
  const title = `TFO for an order · ${labelOf(f)}`;
  if (!c.tpmLines.length) return card('O4', { title, blocks: [message(`${labelOf(f)} has no TPM yarn.`)], links: [fabricLink(f)] });
  const unit = s.unit || tfoUnitsFor(f, c, mi)[0] || null;
  if (!unit || !unitHasTfo(c, unit, mi)) return card('O4', { title, blocks: [message(unit ? `${unit.name} has no TFO division.` : `${labelOf(f)} is not on a unit with TFO.`)], links: [fabricLink(f)] });
  const mpd = greigeM(c, mpdTyped);
  const blocks = [];
  const perSides = new Set();
  for (const tile of tfoPerSide(c, unit, mi).filter((t) => !s.tfoType || t.type.id === s.tfoType.id)) {
    perSides.add(tile.perSide);
    const rows = tile.yarns.map((y) => {
      const gpm = c.tpmLines.filter((x) => x.yarn.id === y.yarn.id).reduce((a, x) => (a === null || x.gpm === null ? null : a + x.gpm), 0);
      const kgDay = gpm === null ? null : (mpd * gpm) / 1000;
      if (y.kgPerSide === null) return [y.yarn.name, T.n1(kgDay), y.reason || 'No TFO speed set', '—', '—'];
      const sides = kgDay === null ? null : kgDay / y.kgPerSide;
      return [y.yarn.name, T.n1(kgDay), T.n1(y.kgPerSide), sides === null ? '—' : fmt.n(sides, 1), sides === null ? '—' : T.int(Math.round(sides * tile.perSide))];
    });
    blocks.push(table(['TPM yarn', 'kg / day', 'kg / side / day', 'Sides', 'Spindles'], rows, { align: ['l', 'r', 'r', 'r', 'r'], title: tile.type.name }));
  }
  return card('O4', {
    title,
    blocks: [kv([{ label: 'Metres a day', value: c.finish === 'RFD' ? `${T.m(mpdTyped)} RFD` : T.m(mpdTyped), sub: c.finish === 'RFD' ? `= ${T.m(mpd)} greige` : undefined }]), ...(blocks.length ? blocks : [message('No TFO type matches.')])],
    notes: [unitName(unit), perSides.size === 1 ? `${fmt.int([...perSides][0])} spindles per side.` : '', 'Shortage included. RPM as stored (already × 2).'],
    links: [fabricLink(f)],
  });
}

function O5(s, mi, x) {
  const f = s.fabric;
  const metres = s.num.metres;
  if (!(metres > 0)) return ask('q:num:metres', 'The metres must be above zero.', 'Ask again with the metres.');
  const rate = s.num.rate;
  if (rate !== null && !(rate > 0)) return ask('q:num:rate', 'The sale rate must be above zero.', 'Ask again with the rate.');
  const c = fabricCalc(f, mi);
  const t = rate !== null ? fabricCalc(f, { ...mi, tempPrices: { [f.id]: rate } }) : c;
  const tot = (v) => (v === null || v === undefined ? null : v * metres);
  const rfd = t.finish === 'RFD';
  const units = s.unit ? [s.unit] : costUnits(f, mi);
  const rows = [
    orderRow(t, metres, greigeM(t, metres)),
    { label: 'Sale value', value: T.rs0(tot(t.price)) },
    { label: 'RM cost', value: T.rs0(tot(rfd ? t.rmPerSaleM : t.rmCost)) },
    t.warpJob ? { label: 'Outside warping', value: T.rs0(tot(t.warpJobPerSaleM)), sub: warpJobText(t.warpJob) } : null,
    rfd ? { label: 'Finishing cost', value: T.rs0(tot(t.finishingCost)) } : null,
    { label: 'Realisation with VATAV', value: T.rs0(tot(t.realisationNetPerM)), tone: toneOf(t.realisationNetPerM) === 'bad' ? 'bad' : '' },
    { label: 'Without VATAV', value: T.rs0(tot(t.realisationPerM)) },
  ];
  const urows = units.map((u) => { const p = unitProfit(t, u).profitPerM; return [u.name, T.rs0(tot(p))]; });
  const tones = units.map((u) => ['', toneOf(unitProfit(t, u).profitPerM)]);
  return card('O5', {
    title: `Value of an order · ${labelOf(f)}`,
    blocks: [kv(rows), units.length ? { ...table(['Unit', 'Profit for the order'], urows, { align: ['l', 'r'] }), tones } : null],
    notes: [rate !== null ? `At ${T.rate(rate)} / ${rfd ? 'RFD m' : 'm'} (typed).` : 'At the master sale rate.', reviewNote(c, mi, x)],
    tries: rate !== null ? [{ label: `Try ${T.rate(rate)} on the fabric page`, to: `/fabric/${f.id}?try=sale&v=${plainNum(rate)}` }] : [],
    links: [fabricLink(f)],
  });
}

export const BUILDERS = { O1, O2, O3, O4, O5 };
