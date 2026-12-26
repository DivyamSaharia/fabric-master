// Small pop-ups that set one missing or old figure on the spot, from any screen (1.49.0): a loom RPM, a TFO speed, a yarn
// rate, the units of a fabric, a unit's reed stock. Each saves through the same store functions as the full edit screens.
import { useEffect, useState } from 'preact/hooks';
import { fmt, num, rateReview, tempRateOf, yarnRate } from '../calc.js';
import { askConfirm } from '../confirm.js';
import { unitsOf } from '../describe.js';
import { bigChange, rateReach } from '../rateReview.js';
import { today } from '../schema.js';
import { canReview, confirmRate, getIndex, OLD_SCRIPT_REVIEW, reviewInfo, saveFabric, saveReviewedRate, saveUnit, saveYarn, setAssignments, toast, useStore } from '../store.js';
import { Button, Segmented, Sheet } from '../ui.jsx';
import { Box, Count, Fd, List, fp } from '../parts.jsx';
import { reedCount, unitWidths } from '../reeds.js';
import { SpeedSheet } from './units.jsx';

let current = null;
const subs = new Set();
export function openFix(f) {
  current = f;
  subs.forEach((x) => x());
}
const close = () => openFix(null);

export function FixHost() {
  const [, bump] = useState(0);
  useStore();
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    subs.add(f);
    return () => subs.delete(f);
  }, []);
  if (!current) return null;
  const idx = getIndex();
  const f = current;
  if (f.kind === 'rpm') return idx.fabricsById[f.id] ? <RpmFix key={`${f.id}${f.field}`} {...f} idx={idx} /> : null;
  if (f.kind === 'rate') return idx.yarnsById[f.id] ? <RateFix key={f.id} {...f} idx={idx} /> : null;
  if (f.kind === 'units') return idx.fabricsById[f.id] ? <UnitsFix key={f.id} {...f} idx={idx} /> : null;
  if (f.kind === 'speed') {
    const unit = idx.unitsById[f.unitId];
    return unit ? <SpeedFix key={`${f.unitId}${f.yarnId}${f.typeId}`} f={f} unit={unit} idx={idx} /> : null;
  }
  if (f.kind === 'stock') return idx.unitsById[f.unitId] ? <StockFix key={f.unitId} {...f} unit={idx.unitsById[f.unitId]} idx={idx} /> : null;
  return null;
}

// Runs a save: closes the pop-up when it worked, says what went wrong when it did not.
function useSave() {
  const [busy, setBusy] = useState('');
  const run = (what, fn, done) => async () => {
    setBusy(what);
    try {
      if ((await fn()) !== false) {
        if (done) toast(done);
        close();
      }
    } catch (e) {
      toast(e.message || 'Could not save', 'error');
    }
    setBusy('');
  };
  return [busy, run];
}

function RpmFix({ id, field, idx }) {
  const f = idx.fabricsById[id];
  const wide = field === 'loom_rpm_dp';
  const [v, setV] = useState(String(f[field] || ''));
  const [busy, run] = useSave();
  const n = num(v), other = num(f[wide ? 'loom_rpm' : 'loom_rpm_dp']);
  const save = run('save', async () => {
    const lines = idx.linesByFabric[id] || [];
    const units = (idx.assignmentsByFabric[id] || []).map((a) => a.unit_id);
    await saveFabric({ ...f, [field]: n }, lines, units, undefined, undefined, { label: `Loom RPM of ${f.name}`, reopen: { path: `/fabric/${id}` }, quiet: true });
  }, `${f.name}: ${fmt.int(n)} RPM saved`);
  return (
    <Sheet open onClose={close} title={`RPM on ${wide ? '280' : '190'} cm looms`} footer={<Button busy={busy === 'save'} disabled={!(n > 0)} onClick={save}>Save to master</Button>}>
      <p class="note top0">{f.name}. The fabric page and the Planner use this speed.{other ? ` It runs at ${fmt.int(other)} on ${wide ? '190' : '280'} cm looms.` : ''}</p>
      <Fd label={wide ? 'Loom RPM (double panna)' : 'Loom RPM (single panna)'}><Box label="Loom RPM" value={v} post="RPM" ph="e.g. 650" whole autofocus onInput={setV} /></Fd>
    </Sheet>
  );
}

function SpeedFix({ f, unit, idx }) {
  const have = (idx.speedsByUnit[unit.id] || []).find((s) => s.yarn_id === f.yarnId && s.tfo_type_id === f.typeId);
  const [speed] = useState(() => (have ? { ...have } : { unit_id: unit.id, yarn_id: f.yarnId, tfo_type_id: f.typeId || '' }));
  return <SpeedSheet speed={speed} unit={unit} idx={idx} onClose={close} />;
}

// A base yarn's rate: the same one still right, or a new one with its date (rules of Yarn rates to check).
function RateFix({ id, idx }) {
  const y = idx.yarnsById[id];
  const info = reviewInfo(idx), now = today();
  const r = rateReview(y, idx, info.now, info.days);
  const master = yarnRate(y, { ...idx, tempRates: {} });
  const temp = tempRateOf(idx, id);
  const [v, setV] = useState('');
  const [d, setD] = useState(now);
  const [busy, run] = useSave();
  const n = num(v), late = d > now;
  const min = r && r.rateFrom && r.rateFrom <= now ? r.rateFrom : '';
  const early = !!(min && d && d < min);
  const reach = rateReach(id, idx);
  const same = run('same', () => confirmRate(id), `${y.name}: same rate, checked today`);
  const save = run('new', async () => {
    const q = master ? bigChange(master.rate, n) : null;
    if (q && !(await askConfirm({ title: q, text: `${y.name} is used in ${reach.fabrics} ${reach.fabrics === 1 ? 'fabric' : 'fabrics'}.`, yes: 'Save' }))) return false;
    if (canReview()) await saveReviewedRate(id, n, d);
    else await saveYarn(y, n, d);
    return true;
  }, `${y.name}: ${fmt.rate(n)} saved`);
  const future = r && r.status === 'future';
  return (
    <Sheet open onClose={close} title={y.name} footer={<>{master && !future ? <Button kind="secondary" busy={busy === 'same'} disabled={!!busy || !canReview()} onClick={same}>Same rate</Button> : null}<Button busy={busy === 'new'} disabled={!!busy || !(n > 0) || late || early || future || !d} onClick={save}>Save new rate</Button></>}>
      <p class="note top0">{master ? `Now ${fmt.rate(master.rate)} a kg${r && r.days !== null && r.days !== undefined ? `, last checked ${r.days} ${r.days === 1 ? 'day' : 'days'} ago` : ''}. ` : 'No rate yet. '}Used in {reach.fabrics} {reach.fabrics === 1 ? 'fabric' : 'fabrics'}{reach.tpmYarns ? `, with ${reach.tpmYarns} TPM ${reach.tpmYarns === 1 ? 'yarn' : 'yarns'} made from it` : ''}.{canReview() ? '' : ` ${OLD_SCRIPT_REVIEW}`}</p>
      <Fd label="New rate"><Box label="New rate" value={v} pre="₹" post="/kg" ph={master ? String(master.rate) : '0'} onInput={setV} /></Fd>
      {temp !== null ? <p class="note"><button type="button" class="link" onClick={() => setV(String(temp))}>Use {fmt.rate(temp)}, the rate you are trying</button></p> : null}
      <Fd label="From"><Box label="Rate from" date value={d} min={min || undefined} max={now} onInput={setD} /></Fd>
      {late ? <p class="notice">A yarn rate can't be dated after today.</p> : null}
      {early ? <p class="notice">Pick a day from {fmt.date(min)}, the date of the rate in use, to today.</p> : null}
      {future ? <p class="notice">The rate in use is dated after today. Fix it on the yarn's edit page.</p> : null}
    </Sheet>
  );
}

function UnitsFix({ id, idx }) {
  const f = idx.fabricsById[id];
  const [sel, setSel] = useState(() => new Set(unitsOf(id, idx).map((u) => u.id)));
  const [busy, run] = useSave();
  const units = Object.values(idx.unitsById).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const tick = (u) => { const n = new Set(sel); if (n.has(u)) n.delete(u); else n.add(u); setSel(n); };
  return (
    <Sheet open onClose={close} title={`Units running ${f.name}`} footer={<Button busy={busy === 'save'} onClick={run('save', () => setAssignments(id, [...sel]))}>Save</Button>}>
      <List>
        {units.map((u) => (
          <div class="row"><label class="pickrow"><input type="checkbox" checked={sel.has(u.id)} onChange={() => tick(u.id)} /><span><b>{u.name}</b><small>{num(u.cost_per_pick) === null ? 'no cost per pick yet' : `cost ${fp(num(u.cost_per_pick))} a pick`}</small></span></label></div>
        ))}
        {!units.length ? <div class="row"><span class="row-main">No units yet<span class="row-sub">Add units in the Units tab.</span></span></div> : null}
      </List>
    </Sheet>
  );
}

// How many reeds of each count the unit owns, one loom width at a time. Saved with the unit, as from Edit unit.
function StockFix({ unit, width, count, idx }) {
  const groups = idx.loomGroupsByUnit[unit.id] || [], widths = unitWidths(groups);
  const [w, setW] = useState(width || widths[0]);
  const [rows, setRows] = useState(() => {
    const have = ((idx.reedStockByUnit || {})[unit.id] || []).map((r) => ({ id: r.id, width_cm: num(r.width_cm), reed_count: String(r.reed_count ?? ''), qty: String(r.qty ?? '') }));
    if (count && !have.some((r) => r.width_cm === width && num(r.reed_count) === count)) have.push({ id: null, width_cm: width, reed_count: String(count), qty: '' });
    return have;
  });
  const [typed, setTyped] = useState('');
  const [busy, run] = useSave();
  const here = rows.filter((r) => r.width_cm === w).sort((a, b) => num(a.reed_count) - num(b.reed_count)), n = reedCount(typed);
  const set = (r0, qty) => setRows((rs) => rs.map((r) => (r === r0 ? { ...r, qty } : r)));
  const add = () => { setRows((rs) => [...rs, { id: null, width_cm: w, reed_count: String(n), qty: '' }]); setTyped(''); };
  const types = idx.tfoTypesByUnit[unit.id] || [];
  const save = run('save', () => saveUnit(unit, groups, types, rows.filter((r) => String(r.qty).trim() !== ''), { draft: { u: { ...unit }, groups, types, stock: rows } }));
  return (
    <Sheet open onClose={close} title={`Reeds at ${unit.name}`} footer={<Button busy={busy === 'save'} onClick={save}>Save to master</Button>}>
      <p class="note top0">Every usable reed the unit owns, on a loom or in the store.</p>
      {widths.length > 1 ? <Segmented label="Loom width" options={widths.map((x) => ({ value: x, label: `${fmt.int(x)} cm` }))} value={w} onChange={setW} /> : null}
      <List>
        {here.map((r) => (
          <div class="row">
            <span class="row-main"><span class="row-label strong">Reed {r.reed_count}</span>{r.id ? null : <span class="row-sub">no stock entered yet</span>}</span>
            <Count label={`Reed ${r.reed_count} in stock`} value={r.qty} onChange={(v) => set(r, v)} />
          </div>
        ))}
        {!here.length ? <div class="row"><span class="row-main mut">None entered at this width</span></div> : null}
      </List>
      <Fd label="Another reed count"><div class="pair"><Box label="Another reed count" whole value={typed} ph="e.g. 104" onInput={setTyped} /><Button kind="secondary" disabled={n === null || here.some((r) => num(r.reed_count) === n)} onClick={add}>Add</Button></div></Fd>
    </Sheet>
  );
}
