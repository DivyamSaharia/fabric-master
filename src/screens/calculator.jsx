// Quick calculator (1.46.0): ₹ / pick for a construction without adding it to the master, then Push to master
// (new yarns + the fabric in one write). Opened from the Fabrics list. Logic in ../calcTool.js.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { fmt, num, warpJobText, yarnRate } from '../calc.js';
import { CALC_KEY, blankLine, calcJob, calcLoom, calcResult, defaultCalcState, fabricBaseName, lineGaps, priceForTarget, pushChecks, pushPlan, titleCase } from '../calcTool.js';
import { askConfirm } from '../confirm.js';
import { yarnOptions } from '../describe.js';
import { go, replace } from '../router.js';
import { newId } from '../schema.js';
import { canWarpJob, getIndex, saveCalcToMaster, sync, toast, todayIst, useStore } from '../store.js';
import { local } from '../storage.js';
import { Button, Chip, Field, FoldSection, Icon, IconButton, NavBar, NumField, Row, SearchPicker, Section, Segmented, Sheet, TextButton, Toggle } from '../ui.jsx';
import { HelpButton } from './guide.jsx';
import { typedRate } from '../warpJobs.js';
import { BASIS_OPTIONS, basisSuffix } from './warpJob.jsx';

const WEAVES = ['Plain', 'Cam', 'Dobby'];

// A label with its choices on the line below, so long unit names are never cut.
function ChipRow({ label, sub, options, value, onPick, multi }) {
  const on = (v) => (multi ? value.includes(v) : value === v);
  return (
    <div class="row calc-chiprow">
      <div class="row-main"><div class="row-label">{label}</div>{sub ? <div class="row-sub">{sub}</div> : null}</div>
      <div class="chips flat">{options.map((o) => <Chip on={on(o.value)} onClick={() => onPick(o.value)}>{o.label}</Chip>)}</div>
    </div>
  );
}

function YarnLine({ l, i, n, update, remove, idx, opts }) {
  const y = l.mode === 'master' && l.yarnId ? idx.yarnsById[l.yarnId] : null;
  const r = y ? yarnRate(y, idx) : null;
  const sideName = l.side === 'warp' ? 'warp' : 'weft';
  return (
    <div class="calc-line">
      <div class="row calc-line-head">
        <Segmented small label={`${sideName} yarn ${i + 1}`} options={[{ value: 'master', label: 'From master' }, { value: 'typed', label: 'Type it' }]} value={l.mode} onChange={(mode) => update({ mode })} />
        {n > 1 ? <IconButton label={`Remove ${sideName} yarn`} onClick={remove}><span class="bad"><Icon.trash size={20} /></span></IconButton> : null}
      </div>
      {l.mode === 'master' ? (
        <>
          <div class="line"><div class="line-top"><SearchPicker value={l.yarnId} onChange={(v) => update({ yarnId: v })} options={opts} label={`${sideName} yarn`} placeholder={`Choose ${sideName} yarn`} title={`Choose ${sideName} yarn`} searchHint="Search yarns, e.g. 75D or TPM 2000" /></div></div>
          {y ? <Row label="Rate" value={r ? `${fmt.rate(r.rate)} /kg` : 'No rate'} valueSub={r && r.date ? fmt.date(r.date) : undefined} /> : null}
        </>
      ) : (
        <>
          <Field label="Yarn name" value={l.name} onInput={(name) => update({ name })} placeholder="Needed to push" />
          <NumField label="Count" value={l.count} onInput={(count) => update({ count })} suffix={l.unit === 'Ne' ? 'Ne' : 'D'} />
          <ChipRow label="Count in" options={[{ value: 'D', label: 'Denier (D)' }, { value: 'Ne', label: 'Cotton count (Ne)' }]} value={l.unit} onPick={(unit) => update({ unit })} />
          <NumField label="Rate" value={l.rate} onInput={(rate) => update({ rate })} prefix="₹" suffix="/kg" />
        </>
      )}
      {l.side === 'warp'
        ? <NumField label="Ends" value={l.ends} onInput={(ends) => update({ ends })} hint={n > 1 ? 'Ends of this yarn' : 'Total ends, selvedge included'} />
        : n > 1 ? <NumField label="Pick share" value={l.parts} onInput={(parts) => update({ parts })} hint="Parts, e.g. 1 and 1" /> : null}
    </div>
  );
}

export function Calculator() {
  useStore();
  const idx = getIndex();
  const [s, setS] = useState(() => ({ ...defaultCalcState(idx), ...(local.get(CALC_KEY, null) || {}) }));
  const [target, setTarget] = useState('');
  const [push, setPush] = useState(false);
  useEffect(() => { local.set(CALC_KEY, s); }, [s]);
  const opts = useMemo(() => yarnOptions(idx), [idx]);
  const c = useMemo(() => calcResult(s, idx), [s, idx]);
  const loom = calcLoom(s, idx, c);
  const rfd = s.finish === 'RFD';
  const per = rfd ? 'RFD m' : 'm';
  // any change other than the target box clears the target, so the two never disagree on screen
  const edit = (f) => { setTarget(''); setS(f); };
  const set = (k) => (v) => edit((x) => ({ ...x, [k]: v }));
  const setLine = (i, patch) => edit((x) => ({ ...x, lines: x.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const removeLine = (i) => edit((x) => ({ ...x, lines: x.lines.filter((_, j) => j !== i) }));
  const addLine = (side) => edit((x) => ({ ...x, lines: [...x.lines, blankLine(side)] }));

  function onPrice(v) {
    set('price')(v);
  }
  function onTarget(v) {
    setTarget(v);
    const p = priceForTarget(s, idx, v);
    if (p !== null) setS((x) => ({ ...x, price: p.toFixed(2) }));
  }
  async function clearAll() {
    if (!(await askConfirm({ title: 'Clear the calculator?', text: 'Every box goes back to blank (shortage 10%, VATAV 3%).', yes: 'Clear', danger: true }))) return;
    setTarget('');
    setS(defaultCalcState(idx));
  }

  const side = (name) => s.lines.map((l, i) => ({ l, i })).filter((x) => x.l.side === name);
  const warps = side('warp');
  const wefts = side('weft');
  const missing = [...lineGaps(s), ...c.missing.filter((m) => !['warp yarn', 'weft yarn'].includes(m) || !lineGaps(s).length)];
  const partial = missing.length > 0;
  const shown = (v, f) => (v === null ? '—' : f(v));
  const job = calcJob(s);
  const summary = `${rfd ? `RFD · shortage ${s.rfdShort || '—'}%` : 'Greige'}${job ? ` · outside warping ${warpJobText(job)}` : rfd ? '' : ' · tap for outside warping or RFD finishing'}`;
  const costLabel = rfd ? 'RFD cost' : job ? 'Total cost' : 'RM cost';

  return (
    <div>
      <NavBar title="Quick calculator" backLabel="Fabrics" backTo="/fabrics" right={<><HelpButton screen="calc" /><TextButton onClick={clearAll}>Clear</TextButton></>} />
      <div class="stack top">
        <Section header="Sale rate">
          <NumField label="Sale rate" value={s.price} onInput={onPrice} prefix="₹" suffix={`/${per}`} hint={rfd ? 'Per RFD metre' : undefined} />
          <NumField label="VATAV" value={s.vatav} onInput={set('vatav')} suffix="%" />
          <NumField label="Target ₹ / pick" hint="With VATAV" value={target} onInput={onTarget} prefix="₹" placeholder="0.000" />
          {target && num(target) !== null && priceForTarget(s, idx, target) === null ? <Row label="Can't work out a sale rate yet" sub={`Missing: ${c.missing.filter((m) => m !== 'selling price').join(', ') || 'a cost'}`} /> : null}
        </Section>

        <Section header="Result" footer="Worked out like the fabric page, on today's yarn rates. Nothing is saved to the master.">
          {partial ? <Row label={<span class="warn-text">Not complete yet</span>} sub={`Still needed: ${missing.join(', ')}`} /> : null}
          <Row label="Realisation with VATAV" value={<span class={partial ? 'muted' : ''}>{shown(c.realisationNetPerPick, fmt.pick)}</span>} valueSub={partial && c.realisationNetPerPick !== null ? 'per pick · incomplete' : 'per pick'} strong />
          <Row label="Without VATAV" value={fmt.pick(c.realisationPerPick)} valueSub="per pick" />
          <Row label={`Realisation per ${per}`} value={fmt.rs(c.realisationNetPerM)} valueSub="with VATAV" />
          <Row label="RM cost per greige m" value={fmt.rs(c.rmCost)} valueSub={c.totalGpm !== null ? `${fmt.n(c.totalGpm)} g per m, shortage in` : undefined} />
          {job ? <Row label="Outside warping" sub={warpJobText(job)} value={fmt.rs(c.warpJobPerM)} valueSub={`per greige m · ${fmt.pick(c.warpJobPerPick)} per pick`} /> : null}
          {rfd || job ? <Row label={costLabel} value={fmt.rs(c.costPerSaleM)} valueSub={`per ${per}`} /> : null}
          {c.gsm !== null ? <Row label="GSM (on reed space)" value={fmt.n(c.gsm)} /> : null}
          <Row label="Loom realisation" value={loom.perDay === null ? '—' : fmt.rs(loom.perDay, 0)} valueSub={loom.perDay === null ? (loom.rpm ? 'needs realisation' : 'add a loom RPM') : `per loom per day · ${fmt.n(loom.mPerDay, 1)} m`} />
        </Section>

        <Section header="Construction">
          <NumField label="Reed space" value={s.rs} onInput={set('rs')} suffix="in" />
          <NumField label="Pick" value={s.pick} onInput={set('pick')} suffix="/in" />
          <NumField label="Loom RPM" value={s.loomRpm} onInput={set('loomRpm')} hint={loom.eff ? `Optional · ${fmt.n(loom.eff, loom.eff % 1 ? 1 : 0)}% loom efficiency` : 'Optional'} />
          <ChipRow label="Panna" options={[{ value: 1, label: 'Single panna' }, { value: 2, label: 'Double panna' }]} value={Number(s.panna) === 2 ? 2 : 1} onPick={set('panna')} />
        </Section>

        <Section header="Warp">
          {warps.map(({ l, i }) => <YarnLine l={l} i={i} n={warps.length} idx={idx} opts={opts} update={(p) => setLine(i, p)} remove={() => removeLine(i)} />)}
          <Row label="+ Another warp yarn" accent onClick={() => addLine('warp')} />
          <NumField label="Warp shortage" value={s.sw} onInput={set('sw')} suffix="%" />
        </Section>
        <Section header="Weft">
          {wefts.map(({ l, i }) => <YarnLine l={l} i={i} n={wefts.length} idx={idx} opts={opts} update={(p) => setLine(i, p)} remove={() => removeLine(i)} />)}
          <Row label="+ Another weft yarn" accent onClick={() => addLine('weft')} />
          <NumField label="Weft shortage" value={s.sf} onInput={set('sf')} suffix="%" />
        </Section>

        <FoldSection fold="calcMore" header="More details" summary={summary}>
          {canWarpJob() ? (
            <>
              <NumField label="Outside warping charge" hint="Blank = in-house" value={s.warpJob ?? ''} onInput={set('warpJob')} prefix="₹" suffix={basisSuffix(s.warpJobBasis)} />
              {typedRate(s.warpJob).bad ? <Row label={<span class="bad">{typedRate(s.warpJob).bad}</span>} /> : null}
              <ChipRow label="Charged" options={BASIS_OPTIONS} value={s.warpJobBasis === 'metre' ? 'metre' : 'kg'} onPick={set('warpJobBasis')} />
            </>
          ) : null}
          <ChipRow label="Finish" options={[{ value: 'Greige', label: 'Greige' }, { value: 'RFD', label: 'RFD' }]} value={s.finish} onPick={set('finish')} />
          {rfd ? (
            <>
              <NumField label="RFD shortage" value={s.rfdShort} onInput={set('rfdShort')} suffix="%" />
              <NumField label="Processing charge" value={s.processing} onInput={set('processing')} prefix="₹" suffix="/m" hint="Per greige metre" />
              <NumField label="Transport" value={s.transport} onInput={set('transport')} prefix="₹" suffix="/m" hint="Per RFD metre" />
              <NumField label="Brokering" value={s.brokering} onInput={set('brokering')} suffix="%" />
            </>
          ) : null}
        </FoldSection>

        <div class="pad calc-push">
          <Button onClick={() => setPush(true)}>Push to master…</Button>
        </div>
      </div>
      <div class="result-bar" aria-live="polite">
        <div class="result-inner">
          <div><div class="r-label">₹/pick w/o</div><div class="r-value">{fmt.pick(c.realisationPerPick)}</div></div>
          <div><div class="r-label">With VATAV</div><div class="r-value accent">{fmt.pick(c.realisationNetPerPick)}</div></div>
          <div><div class="r-label">{costLabel}</div><div class="r-value">{fmt.rs(c.costPerSaleM)}</div></div>
          <div><div class="r-label">Loom / day</div><div class="r-value">{loom.perDay === null ? '—' : fmt.rs(loom.perDay, 0)}</div></div>
        </div>
      </div>
      {push ? <PushSheet s={s} setS={(f) => edit(f)} onClose={() => setPush(false)} onDone={() => { setTarget(''); }} /> : null}
    </div>
  );
}

function PushSheet({ s, setS, onClose, onDone }) {
  useStore();
  const idx = getIndex();
  const [form, setForm] = useState({ name: '', weave: '', designNote: '', unitIds: [], savePrice: num(s.price) !== null });
  const [ok, setOk] = useState({});
  const [busy, setBusy] = useState(false);
  const ch = useMemo(() => pushChecks(s, idx, form), [s, idx, form.name, form.weave]);
  const base = fabricBaseName(form.name, s.rs);
  const label = base ? `${base} ${Math.round(num(s.rs) ?? 0) || ''}${s.finish === 'RFD' ? ' (RFD)' : ''}`.trim() : '';
  const typedRs = base && titleCase(String(form.name).replace(/\(\s*rfd\s*\)/ig, ' ').replace(/\s+/g, ' ').trim()) !== base;
  const yarnAsks = ch.yarns.filter((y) => y.hits.length);
  // a tick answers the list it was given for: when the list changes (new name, new yarn), it has to be ticked again
  const yKey = (y) => `y${y.i}:${y.line.name}:${y.hits.map((h) => h.yarn.id).join(',')}`;
  const namesKey = `names:${ch.names.map((h) => h.fabric.id).join(',')}`;
  const consKey = `cons:${ch.cons.map((h) => h.fabric.id).join(',')}`;
  const needTicks = [
    ...yarnAsks.map(yKey),
    ...(ch.names.length ? [namesKey] : []),
    ...(ch.cons.length ? [consKey] : []),
  ];
  const ticked = needTicks.every((k) => ok[k]);
  const allUnits = Object.values(idx.unitsById);
  const tick = (k) => (v) => setOk((o) => ({ ...o, [k]: v }));

  function switchToMaster(i, yarnId) {
    setS((x) => ({ ...x, lines: x.lines.map((l, j) => (j === i ? { ...l, mode: 'master', yarnId } : l)) }));
    toast('Switched to the master yarn. Its rate is used now: see the figure at the top.');
  }

  async function save() {
    setBusy(true);
    try {
      await sync();
      const fresh = getIndex();
      const again = pushChecks(s, fresh, form);
      const before = JSON.stringify([ch.yarns.map((y) => y.hits.map((h) => h.yarn.id)), ch.names.map((h) => h.fabric.id), ch.cons.map((h) => h.fabric.id)]);
      const after = JSON.stringify([again.yarns.map((y) => y.hits.map((h) => h.yarn.id)), again.names.map((h) => h.fabric.id), again.cons.map((h) => h.fabric.id)]);
      if (again.blockers.length || before !== after) {
        toast('The master changed since you looked. Check the list again.', 'error');
        return;
      }
      const plan = pushPlan(s, fresh, { ...form, today: todayIst() }, newId);
      const n = plan.yarns.length;
      if (!(await askConfirm({
        title: `Add ${label} to the master?`,
        text: `${n ? `${n} new yarn${n === 1 ? '' : 's'} (${plan.yarns.map((y) => `${y.yarn.name} at ₹${y.rate}/kg`).join(', ')}, rates dated today) and ` : ''}the fabric${form.savePrice && num(s.price) !== null ? ` with sale rate ${fmt.rs(num(s.price))} dated today` : ' without a sale rate'}${plan.warpJob ? `, outside warping ${warpJobText(plan.warpJob)} dated today` : ''}.`,
        yes: 'Add to master',
      }))) return;
      const id = await saveCalcToMaster(plan);
      local.remove(CALC_KEY);
      onDone();
      onClose();
      replace(`/fabric/${id}`);
    } catch (e) {
      toast(e.message || 'Could not save', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open onClose={onClose} title="Push to master" footer={
      <Button onClick={save} busy={busy} disabled={busy || ch.blockers.length > 0 || !ticked}>Add to master</Button>
    }>
      <Section header="What you are saving">
        <Row label="Realisation with VATAV" value={fmt.pick(ch.calc.realisationNetPerPick)} valueSub={num(s.price) !== null ? `per pick at ${fmt.rs(num(s.price))}` : 'per pick'} strong />
        <Row label="RM cost" value={fmt.rs(ch.calc.rmCost)} valueSub="per greige m" />
        {calcJob(s) ? <Row label="Outside warping" sub="Saved dated today" value={warpJobText(calcJob(s))} valueSub={`${fmt.rs(ch.calc.warpJobPerM)} per greige m`} /> : null}
      </Section>
      <Section header="Fabric" footer={label ? `Shows as ${label}.${typedRs ? ' The RS is added for you, so it is left out of the name.' : ''}` : 'Name without the RS, e.g. Natural Crape.'}>
        <Field label="Fabric name" value={form.name} onInput={(name) => setForm({ ...form, name })} placeholder="Quality name" />
        <ChipRow label="Weave" options={WEAVES.map((w) => ({ value: w, label: w }))} value={form.weave} onPick={(weave) => setForm({ ...form, weave })} />
        <Field label="Article code" value={form.designNote} onInput={(designNote) => setForm({ ...form, designNote })} placeholder="Optional" />
        {allUnits.length ? (
          <ChipRow label="Units" sub="Optional, more than one is fine" multi options={allUnits.map((u) => ({ value: u.id, label: u.name }))} value={form.unitIds} onPick={(id) => setForm({ ...form, unitIds: form.unitIds.includes(id) ? form.unitIds.filter((x) => x !== id) : [...form.unitIds, id] })} />
        ) : null}
        {num(s.price) !== null ? <Toggle label={`Save ${fmt.rs(num(s.price))} / ${s.finish === 'RFD' ? 'RFD m' : 'm'} as its sale rate`} sub="Dated today" value={form.savePrice} onChange={(savePrice) => setForm({ ...form, savePrice })} /> : null}
      </Section>

      {ch.exact.length ? (
        <Section header="Already in the yarn master">
          {ch.exact.map((e) => <Row label={e.yarn.name} sub={`Your ${e.line.side} yarn has this exact name`} value={<TextButton onClick={() => switchToMaster(e.i, e.yarn.id)}>Use it</TextButton>} />)}
        </Section>
      ) : null}
      {ch.yarns.length ? (
        <Section header="New yarns" footer="Typed yarns are added to the yarn master with their rate dated today.">
          {ch.yarns.map((y) => (
            <>
              <Row label={titleCase(y.line.name) || `Typed ${y.line.side} yarn`} sub={`${y.line.side === 'warp' ? 'Warp' : 'Weft'} · ${y.line.count || '—'} ${y.line.unit === 'Ne' ? 'Ne' : 'D'} · ₹${y.line.rate || '—'}/kg`} value="New" />
              {y.hits.map((h) => (
                <Row label={`Looks like ${h.yarn.name}`} sub={h.why} value={<TextButton onClick={() => switchToMaster(y.i, h.yarn.id)}>Use this</TextButton>} />
              ))}
              {y.hits.length ? <Toggle label={`${titleCase(y.line.name) || 'This yarn'} is not any of these`} value={!!ok[yKey(y)]} onChange={tick(yKey(y))} /> : null}
            </>
          ))}
        </Section>
      ) : null}

      {ch.names.length ? (
        <Section header="Similar names in the master">
          {ch.names.slice(0, 8).map((h) => <Row label={h.fabric.name} sub={{ same: 'Same name', sound: 'Sounds the same', close: 'Close spelling', part: 'Shares a word' }[h.how] || h.how} onClick={() => go(`/fabric/${h.fabric.id}`)} chevron />)}
          <Toggle label="Mine is a different fabric" value={!!ok[namesKey]} onChange={tick(namesKey)} />
        </Section>
      ) : null}

      {ch.cons.length ? (
        <Section header="Same or near construction">
          {ch.cons.slice(0, 8).map((h) => <Row label={h.fabric.name} sub={h.how === 'same' ? 'Same construction' : 'Near construction'} onClick={() => go(`/fabric/${h.fabric.id}`)} chevron />)}
          <Toggle label="Mine is a different fabric" value={!!ok[consKey]} onChange={tick(consKey)} />
        </Section>
      ) : null}

      {ch.blockers.length ? (
        <Section header="Still needed">
          {ch.blockers.map((b) => <Row label={b} />)}
        </Section>
      ) : null}
    </Sheet>
  );
}
