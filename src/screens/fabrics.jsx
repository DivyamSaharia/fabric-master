// Fabrics (1.49.0): the list and the Rank view, with one search, filters and sort. The fabric page is fabricPage.jsx,
// adding and editing is fabricEdit.jsx; both are re-exported here.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { fabricCalc, fmt, loomPerDay, loomRealisationForUnit, num, spindleProfit, spindlesForUnit, truthy, unitHasTfo, unitProfit, TFO_CLASSES } from '../calc.js';
import { unitsOf, yarnOptions } from '../describe.js';
import { fabricFigures, shortUnit } from '../figures.js';
import { backendMode, getIndex, retry, reviewInfo, savedFilters, toast, useStore } from '../store.js';
import { go, replace } from '../router.js';
import { scrollTo } from '../scroller.js';
import { loadListState, saveListState } from '../listState.js';
import { Button, Chip, Empty, Icon, IconButton, Link, NavBar, Page, SearchBox, Segmented, Sheet, useWide } from '../ui.jsx';
import { Box, Fd, List, Pick, Swatch, fp, fr } from '../parts.jsx';
import { openFix } from './fixSheets.jsx';
import { GuideHint, HelpButton } from './guide.jsx';
import { exportListXlsx } from '../export/exports.js';

export { FabricDetail } from './fabricPage.jsx';
export { FabricEdit, RPM_FIELD_LABEL } from './fabricEdit.jsx';

export const WEAVES = ['Plain', 'Cam', 'Dobby'];
const SPINDLE_SORT = { value: 'spindle', label: 'Spindle profit' };
const SORTS = [
  { value: 'realisation', label: '₹ per pick' },
  { value: 'profit', label: 'Profit per pick' },
  { value: 'name', label: 'Name' },
  { value: 'gsm', label: 'GSM' },
  { value: 'sale', label: 'Newest sale rate' },
  { value: 'recent', label: 'Last edited' },
];

// Loom widths (cm) of a unit's loom groups, narrowest first.
export const loomWidths = (unit, idx) => (unit ? [...new Set((idx.loomGroupsByUnit[unit.id] || []).map((g) => num(g.reed_width_cm)).filter(Boolean))].sort((a, b) => a - b) : []);
// Sort choices: spindle profit and loom realisation (one per loom width) need a unit.
export const sortOptions = (unit, idx) => (unit ? [...SORTS, SPINDLE_SORT, ...loomWidths(unit, idx).map((w) => ({ value: `loom:${w}`, label: `Loom a day, ${fmt.int(w)} cm` }))] : SORTS);
const loomSortWidth = (sort) => (String(sort).startsWith('loom:') ? Number(String(sort).slice(5)) : null);
const loomOf = (row, width) => (row.loomReal || []).find((x) => x.width === width) || null;

export const defaultFilters = () => ({ sort: 'realisation', weaves: [], classes: [], finish: '', loomType: '', yarnId: '', endUse: '', tpmMin: '', tpmMax: '', gsmMin: '', gsmMax: '', rsMin: '', rsMax: '', rMin: '', rMax: '', oldRates: false });

export function activeFilterCount(f) {
  let n = 0;
  if (f.weaves.length) n++;
  if (f.classes.length) n++;
  for (const k of ['finish', 'loomType', 'yarnId', 'endUse', 'oldRates']) if (f[k]) n++;
  for (const [a, b] of [['tpmMin', 'tpmMax'], ['gsmMin', 'gsmMax'], ['rsMin', 'rsMax'], ['rMin', 'rMax']]) if (f[a] !== '' || f[b] !== '') n++;
  return n;
}

const inRange = (v, min, max) => {
  const lo = num(min), hi = num(max);
  if (lo === null && hi === null) return true;
  if (v === null || v === undefined) return false;
  return (lo === null || v >= lo) && (hi === null || v <= hi);
};

// review: Set of fabric ids that use a yarn rate to review (1.36.0); marks rows and drives the "Old yarn rates" filter.
export function computeRows(idx, { search = '', unitId = 'all', filters = defaultFilters(), review = null } = {}) {
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean); // in any order: "moss 60" finds Moss Crepe 60
  const unit = unitId !== 'all' ? idx.unitsById[unitId] : null;
  const rows = [];
  for (const f of Object.values(idx.fabricsById)) {
    const units = unitsOf(f.id, idx);
    if (unit && !units.some((u) => u.id === unit.id)) continue;
    const calc = fabricCalc(f, idx);
    if (terms.length) {
      const hay = [f.name, f.end_use, f.design_note, ...calc.warp.map((x) => x.yarn && x.yarn.name), ...calc.weft.map((x) => x.yarn && x.yarn.name)].filter(Boolean).join(' ').toLowerCase();
      if (!terms.every((t) => hay.includes(t))) continue;
    }
    if (filters.weaves.length && !filters.weaves.includes(f.weave)) continue;
    if (filters.classes.length && !filters.classes.includes(calc.tfoClass)) continue;
    if (filters.finish && calc.finish !== filters.finish) continue;
    if (filters.loomType && !units.some((u) => u.type === filters.loomType)) continue;
    if (filters.yarnId && ![...calc.warp, ...calc.weft].some((x) => x.yarn && (x.yarn.id === filters.yarnId || x.yarn.base_yarn_id === filters.yarnId))) continue;
    const oldRates = !!(review && review.has(f.id));
    if (filters.oldRates && !oldRates) continue;
    if (filters.endUse && !String(f.end_use || '').toLowerCase().includes(filters.endUse.toLowerCase())) continue;
    if ((filters.tpmMin !== '' || filters.tpmMax !== '') && !(inRange(calc.tpmMin, filters.tpmMin, filters.tpmMax) || inRange(calc.tpmMax, filters.tpmMin, filters.tpmMax))) continue;
    if (!inRange(calc.gsm, filters.gsmMin, filters.gsmMax)) continue;
    // RS is matched as the list shows it, rounded (RS 52.5 counts as 53).
    if (!inRange(num(f.reed_space_in) === null ? null : Math.round(num(f.reed_space_in)), filters.rsMin ?? '', filters.rsMax ?? '')) continue;
    if (!inRange(calc.realisationNetPerPick, filters.rMin, filters.rMax)) continue;
    // Spindle profitability needs a unit; sorting by it lists that unit's TPM fabrics only.
    const spin = unit ? spindleProfit(calc, f, unit, idx) : null;
    if (filters.sort === 'spindle' && !spin) continue;
    // Loom realisation per loom width at the unit; sorting by a width lists the fabrics that fit that width.
    const loomReal = unit ? loomRealisationForUnit(calc, f, unit, idx) : [];
    const lw = loomSortWidth(filters.sort);
    if (lw !== null && unit) {
      const e = loomReal.find((x) => x.width === lw);
      if (!e || !e.panna) continue;
    }
    // the profit a row shows: at the chosen unit, else at the fabric's first unit that can weave it (figures.js)
    const at = unit || (units.length ? fabricFigures(calc, f, idx).main.unit : null);
    rows.push({ fabric: f, calc, units, spin, loomReal, profit: unit ? unitProfit(calc, unit) : null, at, shown: at ? unitProfit(calc, at) : null, oldRates });
  }
  const byNull = (v) => (v === null || v === undefined ? -Infinity : v);
  const sorters = {
    realisation: (a, b) => byNull(b.calc.realisationNetPerPick) - byNull(a.calc.realisationNetPerPick),
    spindle: (a, b) => byNull(b.spin && b.spin.value) - byNull(a.spin && a.spin.value),
    name: (a, b) => String(a.fabric.name).localeCompare(String(b.fabric.name)),
    profit: (a, b) => byNull(b.shown && b.shown.profitPerPick) - byNull(a.shown && a.shown.profitPerPick),
    sale: (a, b) => String(b.fabric.sale_date || '').localeCompare(String(a.fabric.sale_date || '')),
    gsm: (a, b) => (a.calc.gsm ?? Infinity) - (b.calc.gsm ?? Infinity),
    recent: (a, b) => String(b.fabric.updated_at || '').localeCompare(String(a.fabric.updated_at || '')),
  };
  const lw = loomSortWidth(filters.sort);
  const loomVal = (r) => { const e = loomOf(r, lw); return e && e.value !== null ? e.value : null; };
  const byLoom = (a, b) => { const x = loomVal(a), y = loomVal(b); return x === null ? (y === null ? 0 : 1) : y === null ? -1 : y - x; };
  rows.sort(lw !== null ? byLoom : sorters[filters.sort] || sorters.realisation);
  return rows;
}

export function coverOf(fabricId, idx) {
  const photos = idx.photosByFabric[fabricId] || [];
  return photos.find((p) => truthy(p.is_cover)) || photos[0] || null;
}
// "No TPM", "Weft TPM", "TPM × TPM"
export const tpmText = (calc) => (calc.tfoClass === 'Non-TPM' ? 'No TPM' : calc.tfoClass);
export const metaOf = (f, calc) => [f.weave, calc.finish, tpmText(calc)].filter(Boolean).join(' · ');
const OLD_RATE = 'Uses a yarn rate to check';
const OldDot = () => <span class="old" title={OLD_RATE} aria-label={OLD_RATE} />;
const tone = (v) => (v === null || v === undefined ? '' : v >= 0 ? 'up' : 'dn');
const SaleRate = ({ calc }) => <span class="sale">{calc.price === null ? <small>no sale rate</small> : <>{fr(calc.price)}<small>{calc.finish === 'RFD' ? '/RFD m' : '/m'}</small></>}</span>;

// One fabric: swatch or photo, name, profit at one unit, then the ₹ per pick with the sale rate under it. Sorted by
// spindle profit or loom realisation, the right side shows that figure instead.
export function FabricRow({ row, idx, unit, onClick, sort }) {
  const { fabric, calc, shown, at } = row;
  const lw = loomSortWidth(sort), p = shown ? shown.profitPerPick : null;
  const right = lw !== null && unit ? [fr((loomOf(row, lw) || { value: null }).value, 0), 'a loom a day', '']
    : sort === 'spindle' && unit ? [fmt.spin(row.spin && row.spin.value), row.spin && row.spin.spindles ? `${fmt.int(row.spin.spindles)} spindles` : 'per spindle', tone(row.spin && row.spin.value)]
      : null;
  return (
    <button type="button" class="row frow" onClick={onClick}>
      <Swatch fabric={fabric} ends={calc.totalEnds} photo={coverOf(fabric.id, idx)} />
      <span class="row-main">
        <span class="row-label f-name">{fabric.name || 'Untitled'}</span>
        <span class="row-sub">{row.oldRates ? <OldDot /> : null}<span class={`pr ${tone(p)}`}>{at ? `${fmt.signedPick(p)} ${unit ? 'profit' : shortUnit(at.name)}` : 'no unit'}</span> {[fabric.weave, calc.tpmLines.length ? 'TPM' : null].filter(Boolean).join(' · ')}</span>
      </span>
      <span class="row-value">
        {right ? <><span class={`f-val ${right[2]}`}>{right[0]}</span><span class="row-sub">{right[1]}</span></> : <><span class="f-val">{fp(calc.realisationNetPerPick)}</span><SaleRate calc={calc} /></>}
      </span>
    </button>
  );
}

// Laptop table: one row per fabric, click a column heading to sort by it.
const TABLE_COLS = [
  { key: 'name', label: 'Quality', get: (r) => String(r.fabric.name || ''), text: true },
  { key: 'rs', label: 'RS', get: (r) => r.calc.rs, show: (r) => (r.calc.rs ? `${fmt.n(r.calc.rs, r.calc.rs % 1 ? 1 : 0)}″` : '—') },
  { key: 'ppi', label: 'Pick', get: (r) => r.calc.ppi, show: (r) => r.calc.ppi ?? '—' },
  { key: 'ends', label: 'Ends', get: (r) => r.calc.totalEnds, show: (r) => (r.calc.totalEnds === null ? '—' : fmt.int(r.calc.totalEnds)) },
  { key: 'gsm', label: 'GSM', get: (r) => r.calc.gsm, show: (r) => fmt.n(r.calc.gsm, 1) },
  { key: 'cost', label: 'Cost ₹/m', title: 'Yarn (plus outside warping when there is a charge), or the RFD cost of an RFD fabric', get: (r) => r.calc.costPerSaleM, show: (r) => fmt.n(r.calc.costPerSaleM, 2) },
  { key: 'vatav', label: 'VATAV', get: (r) => r.calc.vatavPct, show: (r) => (r.calc.vatavPct ? `${fmt.n(r.calc.vatavPct, r.calc.vatavPct % 1 ? 1 : 0)}%` : '—') },
  { key: 'rw', label: '₹/pick without VATAV', get: (r) => r.calc.realisationPerPick, show: (r) => fp(r.calc.realisationPerPick) },
  { key: 'price', label: 'Sale rate ₹/m', get: (r) => r.calc.price, show: (r) => (r.calc.price === null ? '—' : fr(r.calc.price)), strong: true },
  { key: 'rn', label: '₹/pick with VATAV', get: (r) => r.calc.realisationNetPerPick, show: (r) => fp(r.calc.realisationNetPerPick), strong: true },
  { key: 'profit', label: 'Profit/pick', get: (r) => (r.shown ? r.shown.profitPerPick : null), show: (r, unit) => (r.shown ? <>{fmt.signedPick(r.shown.profitPerPick)}{unit ? null : <small>{r.at.name}</small>}</> : '—'), profit: true },
];
const SPINDLE_COL = { key: 'sr', label: 'Profit/spindle', title: 'Profit per pick at this unit ÷ spindles per loom per day (single panna, old TFO machines). TPM fabrics only; sorting by it hides the rest.', tpmOnly: true, profit: true, get: (r) => (r.spin ? r.spin.value : null), show: (r) => (r.spin ? fmt.spin(r.spin.value) : '—') };
const loomCol = (w) => ({ key: `lr:${w}`, label: `Loom ₹/day, ${fmt.int(w)} cm`, title: `₹ per pick with VATAV × metres a loom makes a day × pick, on ${fmt.int(w)} cm looms at this unit.`, get: (r) => { const e = loomOf(r, w); return e ? e.value : null; }, show: (r) => { const e = loomOf(r, w); return e && e.value !== null ? fr(e.value, 0) : '—'; } });

const colsFor = (unit, idx) => (unit ? [...TABLE_COLS, SPINDLE_COL, ...loomWidths(unit, idx).map(loomCol)] : TABLE_COLS);
// "GSM, highest first": the order a heading gives, as the Sort box names it.
const headText = (head, unit, idx) => {
  const c = head && colsFor(unit, idx).find((x) => x.key === head.key);
  return c ? `${c.label}, ${c.text ? (head.dir === 'asc' ? 'A to Z' : 'Z to A') : head.dir === 'asc' ? 'lowest first' : 'highest first'}` : null;
};

// sort: the heading clicked, { key, dir }, or null for the list's own order. The screen keeps it, so the Sort box can say
// it and replace it, and Back brings the table back in the order it was left in.
export function FabricTable({ rows, idx, unit, sort, setSort }) {
  const cols = colsFor(unit, idx);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = cols.find((c) => c.key === sort.key);
    if (!col) return rows;
    const dir = sort.dir === 'asc' ? 1 : -1;
    return (col.tpmOnly ? rows.filter((r) => r.spin) : rows.slice()).sort((a, b) => {
      const x = col.get(a), y = col.get(b);
      if (col.text) return dir * String(x).localeCompare(String(y));
      if (x === null || x === undefined) return 1;
      if (y === null || y === undefined) return -1;
      return dir * (x - y);
    });
  }, [rows, sort, unit]);
  // first click: A–Z for text, highest first for numbers; second click flips; third goes back to the list order
  const clickHead = (c) => {
    const first = c.text ? 'asc' : 'desc';
    if (!sort || sort.key !== c.key) setSort({ key: c.key, dir: first });
    else setSort(sort.dir === first ? { key: c.key, dir: first === 'asc' ? 'desc' : 'asc' } : null);
  };
  return (
    <div class="table-wrap">
      <table class="ftable">
        <thead>
          <tr>
            {cols.map((c) => (
              <th class={`${c.text ? 'txt' : ''} ${c.strong ? 'key-col' : ''}`} title={c.title} aria-sort={sort && sort.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                <button type="button" onClick={() => clickHead(c)}>
                  {c.label}
                  <span class="sort-mark" aria-hidden="true">{sort && sort.key === c.key ? (sort.dir === 'asc' ? '↑' : '↓') : ''}</span>
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => {
            const open = () => go(`/fabric/${r.fabric.id}`);
            return (
              <tr class="click" tabIndex={0} onClick={open} onKeyDown={(e) => { if (e.key === 'Enter') open(); }}>
                {cols.map((c) =>
                  c.key === 'name' ? (
                    <td class="txt">
                      <div class="tq">
                        <Swatch fabric={r.fabric} ends={r.calc.totalEnds} size={36} photo={coverOf(r.fabric.id, idx)} />
                        <span><b>{r.fabric.name || 'Untitled'}</b><small>{metaOf(r.fabric, r.calc)}{r.oldRates ? <em> · yarn rate to check</em> : null}</small></span>
                      </div>
                    </td>
                  ) : (
                    <td class={`${c.strong ? 'key-col' : ''} ${c.profit ? tone(c.get(r)) : ''}`}>{c.show(r, unit)}</td>
                  ),
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------------- Rank: the same fabrics, best first ----------------
// "best", or how far below the leader a fabric is, rounded once as in 1.48.1: "₹0.009 below"
export function gapText(v, top, i) {
  if (v === null || v === undefined || top === null || top === undefined) return '';
  if (i === 0) return 'best';
  const d = top - v;
  return Math.abs(d) < 0.0005 ? 'same as best' : `₹${d.toFixed(3)} below`;
}
function RankList({ rows, unit }) {
  const hi = rows[0].v, lo = rows[rows.length - 1].v, pos = (v) => ((v - lo) / (hi - lo || 1)) * 100;
  const zero = unit && lo < 0 && hi > 0;
  // the words beside the bars get one width, the longest of them, so every bar has the same length and the dots compare
  const wide = Math.max(...rows.map((r, i) => gapText(r.v, hi, i).length));
  return (
    <div class="rankv">
      <div class="lh"><span>{rows.length} {rows.length === 1 ? 'fabric' : 'fabrics'}, best first</span><span>{unit ? 'Profit/pick, sale rate' : '₹/pick, sale rate'}</span></div>
      <ol class="list rank" style={{ '--gap': `${(wide * 0.54).toFixed(2)}em` }}>
        {rows.map((r, i) => (
          <li>
            <button type="button" class="row" onClick={() => go(`/fabric/${r.fabric.id}`)}>
              <span class="no">{i + 1}</span>
              <span class="row-main">
                <span class="row-label f-name">{r.oldRates ? <OldDot /> : null}{r.fabric.name}</span>
                <span class="trackrow"><span class="track" aria-hidden="true"><i style={{ left: `${pos(r.v)}%` }} class={unit && r.v < 0 ? 'minus' : ''} />{zero ? <u style={{ left: `${pos(0)}%` }} /> : null}</span><span class="gap">{gapText(r.v, hi, i)}</span></span>
              </span>
              <span class="row-value"><span class={`f-val ${unit ? tone(r.v) : ''}`}>{unit ? fmt.signedPick(r.v) : fp(r.v)}</span><SaleRate calc={r.calc} /></span>
            </button>
          </li>
        ))}
      </ol>
      <p class="note">Each dot sits between the lowest and the highest on this list{zero ? '. The line marks zero profit' : ''}. ₹ per pick is with VATAV.</p>
    </div>
  );
}

// ---------------- list ----------------
export const filterText = (f, idx) => [...f.weaves, ...f.classes.map((c) => (c === 'Non-TPM' ? 'No TPM' : c)), f.finish, f.loomType, f.oldRates && 'yarn rate to check', f.yarnId && (idx.yarnsById[f.yarnId] || {}).name, f.endUse && `end use ${f.endUse}`,
  ...[['TPM', 'tpmMin', 'tpmMax'], ['GSM', 'gsmMin', 'gsmMax'], ['RS', 'rsMin', 'rsMax'], ['₹ per pick', 'rMin', 'rMax']].map(([t, a, b]) => ((f[a] ?? '') !== '' || (f[b] ?? '') !== '') && `${t} ${f[a] || 'any'} to ${f[b] || 'any'}`)].filter(Boolean).join(', ');

// The fabrics shown for a search, unit, filters and view; also what "Export the fabrics list" sends.
export function listRows(idx, { search, unitId, filters, view, rankBy }, review) {
  const f = { ...defaultFilters(), ...filters };
  if (view !== 'rank') return computeRows(idx, { search, unitId, filters: f, review });
  const at = rankBy !== 'all' ? idx.unitsById[rankBy] || null : null;
  return computeRows(idx, { search, unitId: at ? at.id : 'all', filters: { ...f, sort: 'realisation' }, review })
    .map((r) => ({ ...r, v: at ? r.profit && r.profit.profitPerPick : r.calc.realisationNetPerPick }))
    .filter((r) => r.v !== null && r.v !== undefined)
    .sort((a, b) => b.v - a.v);
}
// The list as it was left on this device: its rows and the unit it is for.
export function savedList(idx, review) {
  const s = loadListState(defaultFilters());
  return { rows: listRows(idx, s, review), unit: idx.unitsById[s.view === 'rank' ? s.rankBy : s.unitId] || null };
}

export function FabricList({ query }) {
  const st = useStore();
  const idx = getIndex();
  const wide = useWide();
  const saved = loadListState(defaultFilters());
  const [search, setSearch] = useState(saved.search);
  const [unitId, setUnitId] = useState(query.unit || saved.unitId);
  const [filters, setFilters] = useState(saved.filters);
  const [view, setView] = useState(query.view || (query.unit ? 'list' : saved.view) || 'list');
  const [rankBy, setRankBy] = useState(saved.rankBy || 'all');
  const [head, setHead] = useState(saved.head || null); // the table heading clicked (laptop), kept while the app is open
  useEffect(() => { saveListState({ search, unitId, filters, view, rankBy, head }); }, [search, unitId, filters, view, rankBy, head]);
  // Another search, unit, filter, order or view is another list, so it is read from its top. Not on the first draw:
  // Back returns to the place the list was left at.
  const drawn = useRef(false);
  useLayoutEffect(() => { if (drawn.current) scrollTo(0); drawn.current = true; }, [search, unitId, filters, view, rankBy, head]);
  // a new choice in Sort, there or in Filters, replaces the heading's order
  const sorted = useRef(filters.sort);
  useEffect(() => { if (sorted.current !== filters.sort) { sorted.current = filters.sort; setHead(null); } }, [filters.sort]);
  // the old Ranking address opens the Rank view here (1.49.0)
  useEffect(() => { if (query.view) { setView(query.view); replace('/fabrics'); } }, [query.view]);
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (query.unit) setUnitId(query.unit); }, [query.unit]);
  const units = (st.tables.Units || []).slice().sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const unit = unitId !== 'all' ? idx.unitsById[unitId] || null : null;
  const any = Object.keys(idx.fabricsById).length > 0;
  // A saved unit or yarn that was deleted since: fall back instead of showing an empty list.
  useEffect(() => {
    if (st.status.loading || !any) return;
    if (unitId !== 'all' && !idx.unitsById[unitId]) setUnitId('all');
    if (rankBy !== 'all' && !idx.unitsById[rankBy]) setRankBy('all');
    if (filters.yarnId && !(st.tables.Yarns || []).some((y) => y.id === filters.yarnId)) setFilters((f) => ({ ...f, yarnId: '' }));
  }, [st.tables, st.status.loading]);
  const review = reviewInfo(idx).fabrics;
  const rank = view === 'rank';
  const rankUnit = rank && rankBy !== 'all' ? idx.unitsById[rankBy] || null : null;
  const rows = useMemo(() => listRows(idx, { search, unitId, filters, view, rankBy }, review), [idx, search, unitId, filters, review, view, rankBy]);
  // Spindle profit and loom realisation sort one unit at a time: back to ₹ per pick when All units is picked
  // (or when the unit has no loom of that width).
  useEffect(() => {
    const ok = unitId === 'all' ? SORTS.some((o) => o.value === filters.sort) : !unit || sortOptions(unit, idx).some((o) => o.value === filters.sort);
    if (!ok) setFilters((f) => ({ ...f, sort: 'realisation' }));
  }, [unit, unitId, filters.sort, idx]);
  const byHead = wide ? headText(head, unit, idx) : null;
  const nActive = activeFilterCount(filters);
  const up = (patch) => setFilters({ ...filters, ...patch });
  const clearAll = () => { setSearch(''); setUnitId('all'); setFilters({ ...defaultFilters(), sort: filters.sort }); };

  async function exportList() {
    setBusy(true);
    try {
      await exportListXlsx(rows, idx, rank ? rankUnit : unit);
    } catch (e) {
      toast(e.message, 'error');
    }
    setBusy(false);
  }

  const find = (
    <div class="find">
      <SearchBox value={search} onInput={setSearch} placeholder={wide ? 'Search quality or yarn' : 'Quality or yarn'} />
      <button type="button" class="calcbtn" aria-label="Quick calculator" onClick={() => go('/calc')}><Icon.calc size={20} />Calculator</button>
    </div>
  );
  return (
    <Page cls="k-fabrics">
      <NavBar
        large
        title="Fabrics"
        sub={wide ? `${rows.length} ${rows.length === 1 ? 'fabric' : 'fabrics'}` : null}
        left={wide ? null : <img src="./logo.svg" alt="Hanuman logo" width="34" height="34" />}
        right={
          <>
            <HelpButton screen={rank ? 'ranking' : 'fabrics'} />
            {wide ? (
              <>
                <button type="button" class="btn line sm" onClick={exportList} disabled={busy || !rows.length}><Icon.share size={18} />Export list</button>
                <button type="button" class="btn sm" onClick={() => go('/fabric/new')}><Icon.plus size={18} />New fabric</button>
              </>
            ) : (
              <>
                <IconButton label="More: search, settings, compare, export" onClick={() => go('/settings')}><Icon.dots /></IconButton>
                <IconButton solid label="New fabric" onClick={() => go('/fabric/new')}><Icon.plus /></IconButton>
              </>
            )}
          </>
        }
      >
        {wide ? null : find}
        <div class="chips">
          {wide ? find : null}
          <Segmented label="View" options={[{ value: 'list', label: 'List' }, { value: 'rank', label: 'Rank' }]} value={view} onChange={setView} />
          {rank ? (
            <Pick label="Rank by" lead="By" value={rankUnit ? rankBy : 'all'} options={[{ value: 'all', label: '₹ per pick' }, ...units.map((u) => ({ value: u.id, label: `Profit, ${u.name}` }))]} onChange={setRankBy} />
          ) : (
            <>
              <Pick label="Unit" value={unitId} options={[{ value: 'all', label: 'All units' }, ...units.map((u) => ({ value: u.id, label: u.name }))]} onChange={setUnitId} />
              <Pick label="Sort by" lead={wide ? 'Sort' : '↓'} value={byHead ? 'head' : filters.sort} options={[...(byHead ? [{ value: 'head', label: byHead }] : []), ...sortOptions(unit, idx)]} onChange={(sort) => { if (sort !== 'head') { setHead(null); up({ sort }); } }} />
            </>
          )}
          <Chip on={nActive > 0} onClick={() => setSheet(true)}><Icon.filter size={18} />{nActive ? `Filters ${nActive}` : 'Filters'}</Chip>
          <Chip on={filters.finish === 'RFD'} onClick={() => up({ finish: filters.finish === 'RFD' ? '' : 'RFD' })}>RFD</Chip>
          {['Dobby', 'Cam', 'Plain'].map((w) => <Chip on={filters.weaves.includes(w)} onClick={() => up({ weaves: toggleIn(filters.weaves, w) })}>{w}</Chip>)}
          {review.size || filters.oldRates ? <Chip on={!!filters.oldRates} onClick={() => up({ oldRates: !filters.oldRates })}>Rate to check</Chip> : null}
        </div>
      </NavBar>
      <StatusBanner />
      <GuideHint />
      {rows.length ? (
        <>
          {nActive ? <p class="only">Only {filterText(filters, idx)} <Link onClick={() => setFilters({ ...defaultFilters(), sort: filters.sort })}>Clear</Link></p> : null}
          {rank ? <RankList rows={rows} unit={rankUnit} /> : wide ? (
            <>
              <div class="mt8"><FabricTable rows={rows} idx={idx} unit={unit} sort={head} setSort={setHead} /></div>
              <p class="note keys-hint">Click a heading to sort. Press / or Ctrl K to search, 1–5 for tabs, Ctrl+S to save a form.</p>
            </>
          ) : (
            <>
              <div class="lh">
                <span>{rows.length} {rows.length === 1 ? 'fabric' : 'fabrics'}{rows.some((r) => r.oldRates) ? <span class="key"><span class="old" />rate to check</span> : null}</span>
                <span>{filters.sort === 'spindle' ? 'Profit per spindle' : loomSortWidth(filters.sort) !== null ? `₹ a day, ${fmt.int(loomSortWidth(filters.sort))} cm looms` : '₹/pick, sale rate'}</span>
              </div>
              <List>{rows.map((r) => <FabricRow row={r} idx={idx} unit={unit} sort={filters.sort} onClick={() => go(`/fabric/${r.fabric.id}`)} />)}</List>
              <p class="note">₹ per pick is with VATAV. {unit ? `Profit is per pick at ${unit.name}.` : `Profit is per pick at one unit${units.some((u) => shortUnit(u.name) !== u.name) ? `: ${units.filter((u) => shortUnit(u.name) !== u.name).map((u) => `${shortUnit(u.name)} is ${u.name}`).join(', ')}` : ''}.`}</p>
              {search.trim() ? <p class="note"><Link onClick={() => window.dispatchEvent(new CustomEvent('fm-open-search', { detail: search }))}>Search yarns, units and screens for “{search.trim()}”</Link></p> : null}
            </>
          )}
        </>
      ) : st.status.loading ? (
        <Empty title="Loading…" />
      ) : st.status.error && !any ? (
        <Empty title="No copy on this device yet" text="Open the app once with a signal. It then keeps a copy on this device for times with no connection." />
      ) : (
        <Empty
          title={any ? 'No fabrics match' : 'No fabrics yet'}
          text={any ? (nActive ? `Filters are on: ${filterText(filters, idx)}.` : rank ? 'Only fabrics with a sale rate and yarn rates can be ranked.' : 'Change the search or the unit.') : 'Add your first fabric. Add yarns first so you can pick them for warp and weft.'}
          action={any ? <Button kind="secondary" onClick={clearAll}>Clear search and filters</Button> : <Button onClick={() => go('/fabric/new')}>Add fabric</Button>}
        />
      )}
      <FilterSheet open={sheet} onClose={() => setSheet(false)} filters={filters} setFilters={setFilters} idx={idx} count={rows.length} unit={unit} rank={rank} />
    </Page>
  );
}

// "20 Nov, 4:50 pm"
const shortWhen = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
};

export function StatusBanner() {
  const st = useStore();
  if (st.status.error) {
    const hasCopy = !!st.status.lastSync && Object.keys(getIndex().fabricsById).length > 0;
    return (
      <div class="banner error">
        <span>{st.status.error}{hasCopy ? ` Showing the copy saved on this device, last checked with the Sheet ${shortWhen(st.status.lastSync)}.` : ''}</span>
        <button type="button" onClick={() => retry()} disabled={st.retrying} aria-busy={st.retrying ? 'true' : undefined}>
          {st.retrying ? <><span class="spinner" aria-hidden="true" /> Trying…</> : 'Retry'}
        </button>
      </div>
    );
  }
  if (backendMode() === 'demo') {
    return (
      <div class="banner">
        <span>Demo data on this device. Connect your Google Sheet in Settings.</span>
        <button type="button" onClick={() => go('/settings')}>Settings</button>
      </div>
    );
  }
  return null;
}

const toggleIn = (arr, v) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

function FilterSheet({ open, onClose, filters, setFilters, idx, count, unit, rank }) {
  const [saved, setSaved] = useState(savedFilters.list());
  const [name, setName] = useState(null); // the name box of "Save these filters", or null while it is shut
  useEffect(() => { if (!open) setName(null); }, [open]);
  const f = filters;
  const up = (patch) => setFilters({ ...f, ...patch });
  const chips = (list, on, tap) => <div class="wrap">{list.map(([v, l]) => <Chip on={on(v)} onClick={() => tap(v)}>{l}</Chip>)}</div>;
  const range = (label, a, b, post) => (
    <div class="rng"><span>{label}</span>
      <Box label={`${label} minimum`} ph="from" value={f[a] ?? ''} post={post} onInput={(v) => up({ [a]: v })} />
      <Box label={`${label} maximum`} ph="to" value={f[b] ?? ''} post={post} onInput={(v) => up({ [b]: v })} />
    </div>
  );
  const save = () => {
    savedFilters.save(name.trim(), f);
    setSaved(savedFilters.list());
    setName(null);
    toast('Filter saved');
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Filters"
      footer={<><Button kind="secondary" onClick={() => setFilters({ ...defaultFilters(), sort: f.sort })}>Clear all</Button><Button onClick={onClose}>Show {count}</Button></>}
    >
      {saved.length ? (
        <>
          <h3 class="top0">Saved filters</h3>
          <List>
            {saved.map((s) => (
              <div class="row">
                <button type="button" class="row-main" onClick={() => { setFilters({ ...defaultFilters(), ...s.filters }); toast(`Applied “${s.name}”`); }}>{s.name}</button>
                <Link red label={`Remove ${s.name}`} onClick={() => { savedFilters.remove(s.name); setSaved(savedFilters.list()); }}>Remove</Link>
              </div>
            ))}
          </List>
        </>
      ) : null}
      {rank ? null : <><h3>Sort by</h3><Pick label="Order" value={f.sort} options={sortOptions(unit, idx)} onChange={(sort) => up({ sort })} /></>}
      <h3>Weave</h3>{chips(WEAVES.map((w) => [w, w]), (w) => f.weaves.includes(w), (w) => up({ weaves: toggleIn(f.weaves, w) }))}
      <h3>TPM yarn</h3>{chips(TFO_CLASSES.map((c) => [c, c === 'Non-TPM' ? 'None' : c === 'TPM × TPM' ? 'Both' : c.replace(' TPM', '')]), (c) => f.classes.includes(c), (c) => up({ classes: toggleIn(f.classes, c) }))}
      <h3>Finish</h3>{chips([['Greige', 'Greige'], ['RFD', 'RFD']], (x) => f.finish === x, (x) => up({ finish: f.finish === x ? '' : x }))}
      <h3>Loom type</h3>{chips([['Airjet', 'Airjet'], ['Waterjet', 'Waterjet']], (x) => f.loomType === x, (x) => up({ loomType: f.loomType === x ? '' : x }))}
      <h3>Yarn rates</h3>{chips([[true, 'Has a rate to check']], () => !!f.oldRates, () => up({ oldRates: !f.oldRates }))}
      <h3>Yarn used</h3><Pick label="Yarn used" value={f.yarnId} options={[{ value: '', label: 'Any yarn' }, ...yarnOptions(idx)]} onChange={(yarnId) => up({ yarnId })} />
      <h3>End use</h3><Box text label="End use" value={f.endUse} ph="e.g. kurti" onInput={(v) => up({ endUse: v })} />
      <h3>Between</h3>
      {range('RS', 'rsMin', 'rsMax', '″')}{range('GSM', 'gsmMin', 'gsmMax')}{range('TPM', 'tpmMin', 'tpmMax')}{range('₹ / pick', 'rMin', 'rMax')}
      {name === null ? <p class="note"><Link onClick={() => setName('')}>Save these filters</Link></p> : (
        <Fd col label="Name for these filters">
          <div class="pair"><Box text label="Filter name" value={name} ph="e.g. Dobby, RS 60 up" autofocus onInput={setName} /><Button disabled={!name.trim()} onClick={save}>Save</Button></div>
        </Fd>
      )}
    </Sheet>
  );
}

// ---------------- links to what is missing ----------------
// "Set …" links (1.39.0): a missing loom RPM opens the fabric's Edit on that RPM box; a missing TFO speed opens the
// unit page with Add speed filled in for that yarn and TFO type.
export const rpmPath = (fabricId, field) => `/fabric/${fabricId}/edit?focus=${field === 'loom_rpm_dp' ? 'rpm_dp' : 'rpm'}`;
export const speedPath = (unitId, yarnId, typeId) => `/unit/${unitId}?speedYarn=${encodeURIComponent(yarnId)}&speedType=${encodeURIComponent(typeId || '')}`;
// Compare (1.41.0): f = fabric ids (comma list), unit, width (compareWidths key), type (TFO type id), looms (1 = left out).
// 1.44.0: wt / ft = a fabric's own TFO type for warp / weft, "<fabric id>:<type id>,…" ({ id: typeId } or the text);
// only a fabric's own choices are in it, so an address without them opens as before.
const typeList = (m) => (typeof m === 'string' ? m : Object.entries(m || {}).filter(([k, v]) => k && v).map(([k, v]) => `${k}:${v}`).join(','));
export const comparePath = ({ f = '', unit = '', width = '', type = '', looms = 1, wt = '', ft = '' } = {}) => {
  const q = new URLSearchParams();
  if (f) q.set('f', f);
  if (unit) q.set('unit', unit);
  if (width) q.set('width', width);
  if (type) q.set('type', type);
  if (num(looms) && num(looms) !== 1) q.set('looms', String(looms));
  if (typeList(wt)) q.set('wt', typeList(wt));
  if (typeList(ft)) q.set('ft', typeList(ft));
  const t = q.toString();
  return `/fabrics/compare${t ? `?${t}` : ''}`;
};
// fix (1.49.0): opens the small pop-up that sets it right here (fixSheets.jsx); to: a screen, where no pop-up fits.
export function FixLink({ to, fix, children }) {
  return (
    <button type="button" class="link fix-link" onClick={(e) => { e.preventDefault(); e.stopPropagation(); if (fix) openFix(fix); else go(to); }}>
      {children}
    </button>
  );
}
export const rpmFix = (fabricId, field) => ({ kind: 'rpm', id: fabricId, field });
export const speedFix = (unitId, yarnId, typeId) => ({ kind: 'speed', unitId, yarnId, typeId });
// A loom reason ("Set double panna RPM on the fabric …") as a link when the RPM is what is missing.
export function LoomReason({ loom, fabricId, text }) {
  const t = text || (loom && loom.reason) || '';
  if (loom && !loom.rpm && loom.rpmField) return <FixLink fix={rpmFix(fabricId, loom.rpmField)}>{t}</FixLink>;
  return t;
}
export const noRpm = (loom) => !!loom && !loom.rpm;
// A reason with what fixes it (spindleProfit's fix: a TFO speed or a loom RPM) as a link.
export function FixReason({ fix, unitId, fabricId, text }) {
  if (fix && fix.speedYarn) return <FixLink fix={speedFix(unitId, fix.speedYarn, fix.speedType)}>{text}</FixLink>;
  if (fix && fix.rpmField) return <FixLink fix={rpmFix(fabricId, fix.rpmField)}>{text}</FixLink>;
  return text || null;
}

// Per loom per day, single and double panna: spindles for each TFO type (TPM fabrics in a unit
// with TFO), otherwise warp and weft kg.
// plain: inside a card that is itself a button (unit page), so reasons are text, not links (no button in a button).
export function PanBlocks({ calc, fabric, unit, idx, showNote, plain }) {
  const tfo = unitHasTfo(calc, unit, idx);
  return (
    <>
      {[1, 2].map((panna) => {
        const loom = loomPerDay(calc, fabric, unit, panna);
        const label = `${panna === 2 ? 'Double' : 'Single'} panna${loom.rpm ? ` · ${fmt.int(loom.rpm)} RPM` : ''}`;
        if (loom.mPerDay === null) {
          return (
            <div class="pan-head">
              <span class="pan-label">{label}</span>
              <span class="pan-note">{plain ? loom.reason : <LoomReason loom={loom} fabricId={fabric.id} />}</span>
            </div>
          );
        }
        const cells = tfo
          ? spindlesForUnit(calc, fabric, unit, idx, panna).map((s) => (
              <div class="spin">
                <div class="s-label">{s.type.name}</div>
                {s.total === null ? <div class="s-note">{(() => { const miss = s.perYarn.find((p) => !p.speed || p.q === null); return miss && !plain ? <FixLink fix={speedFix(unit.id, miss.yarn.id, s.type.id)}>{s.reason}</FixLink> : s.reason; })()}</div> : <div class="s-value">{fmt.int(s.total)} spindles</div>}
                {s.total !== null ? <div class="s-note tnum">{(() => { const w = Math.round(s.perYarn.filter((p) => p.side === 'warp').reduce((t, p) => t + p.spindles, 0)); return `Warp ${fmt.int(w)} · Weft ${fmt.int(Math.round(s.total) - w)}`; })()}</div> : null}
              </div>
            ))
          : [['Warp', loom.warpKg], ['Weft', loom.weftKg]].map(([k, v]) => (
              <div class="spin">
                <div class="s-label">{k}</div>
                <div class="s-value">{v === null ? '—' : `${fmt.n(v, 1)} kg/day`}</div>
              </div>
            ));
        return (
          <>
            <div class="pan-head"><span class="pan-label">{label}</span></div>
            <div class="spin-grid">{cells}</div>
          </>
        );
      })}
    </>
  );
}
