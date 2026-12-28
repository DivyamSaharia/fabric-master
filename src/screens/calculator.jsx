// Quick calculator (1.46.0): ₹ / pick for a construction without adding it to the master, then Push to master
// (new yarns + the fabric in one write). Opened from the Fabrics list. Logic in ../calcTool.js.
// 1.49.0: yarns, then size, then the sale rate; the result stays in the green bar, which says what is still needed.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { fmt, num, warpJobText, yarnRate } from '../calc.js';
import { CALC_KEY, blankLine, calcJob, calcLoom, calcResult, defaultCalcState, fabricBaseName, followYarns, lineGaps, priceForTarget, pushChecks, pushPlan, setBox, titleCase } from '../calcTool.js';
import { askConfirm } from '../confirm.js';
import { yarnOptions } from '../describe.js';
import { readyCharge, warpYarnRate } from '../figures.js';
import { go, replace } from '../router.js';
import { newId } from '../schema.js';
import { canWarpJob, getIndex, saveCalcToMaster, sync, toast, todayIst, useStore } from '../store.js';
import { local } from '../storage.js';
import { Button, Chip, Dock, Field, Icon, IconButton, Link, NavBar, Page, Row, SearchPicker, Section, Segmented, Sheet, TextButton, Toggle } from '../ui.jsx';
import { Box, Fd, Pick, Split, fp, fr } from '../parts.jsx';
import { HelpButton } from './guide.jsx';
import { typedRate } from '../warpJobs.js';
import { basisSuffix, lowReady, wayOptions } from './warpJob.jsx';

const WEAVES = ['Plain', 'Cam', 'Dobby'];

// A label with its choices on the line below, so long unit names are never cut.
function ChipRow({ label, sub, options, value, onPick, multi }) {
  const on = (v) => (multi ? value.includes(v) : value === v);
  return (
    <div class="row calc-chiprow">
      <div class="row-main"><div class="row-label">{label}</div>{sub ? <div class="row-sub">{sub}</div> : null}</div>
      <div class="wrap">{options.map((o) => <Chip on={on(o.value)} onClick={() => onPick(o.value)}>{o.label}</Chip>)}</div>
    </div>
  );
}

// A ready warp rate (yarn and warping together) turned into its per kg charge, on the warp yarns' rates used here.
// warpYarn: those rates, or null while they can't be worked out. Everything below works on what this returns.
export function withReadyWarp(s, idx) {
  // no charge typed yet: the ready warp rate is offered first, as on the fabric page
  if ((s.warpWay ?? (String(s.warpJob ?? '').trim() ? '' : 'ready')) !== 'ready') return s;
  const warpYarn = warpYarnRate(calcResult({ ...s, warpJob: '' }, idx));
  const { rate, bad } = typedRate(s.warpReady);
  const charge = readyCharge(rate, warpYarn);
  const chosen = s.lines.some((l) => l.side === 'warp' && num(l.ends) && (l.mode === 'typed' || l.yarnId));
  const none = rate !== null && warpYarn === null ? (chosen ? 'The warp yarn has no rate, so the charge in it can\'t be worked out.' : 'Choose the warp yarn and its ends first.') : '';
  return { ...s, warpWay: 'ready', warpJob: charge > 0 ? String(charge) : '', warpJobBasis: 'kg', warpYarn, warpBad: bad || none || (charge !== null && charge <= 0 ? lowReady(warpYarn) : '') };
}

// lineGaps() in a few words for the green bar: "Warp 2: choose a yarn or remove it" → "warp yarn 2", "Warp: ends" → "warp ends"
const plainGap = (m) => m.replace(/^(Warp|Weft)( \d+)?: (.*)$/, (_, side, k = '', what) => `${side.toLowerCase()}${/^choose/.test(what) ? ` yarn${k}` : what === 'ends' ? `${k} ends` : ` yarn${k} ${what}`}`);

function YarnLine({ l, k, n, update, remove, idx, opts }) {
  const typed = l.mode === 'typed', warp = l.side === 'warp', side = warp ? 'warp' : 'weft';
  const y = !typed && l.yarnId ? idx.yarnsById[l.yarnId] : null;
  const r = y ? yarnRate(y, idx) : null;
  return (
    <div class="yblock">
      <div class="yline">
        {typed
          ? <Box text label="Yarn name" value={l.name} ph="Yarn name" onInput={(name) => update({ name })} />
          : <SearchPicker value={l.yarnId} onChange={(v) => update({ yarnId: v })} options={opts} label={`${side} yarn`} placeholder={`Choose ${side} yarn`} title={`Choose ${side} yarn`} searchHint="Search yarns, e.g. 75D or TPM 2000" />}
        {warp
          ? <Box label="Ends" whole value={l.ends} post="ends" ph="0" onInput={(ends) => update({ ends })} />
          : n > 1 ? <Box label="Pick share" value={l.parts} post="share" ph="1" onInput={(parts) => update({ parts })} /> : null}
        {n > 1 ? <IconButton label={`Remove ${side} yarn`} onClick={remove}><Icon.x size={18} /></IconButton> : null}
      </div>
      {typed ? (
        <div class="yline typed">
          <Segmented label={`Count of ${side} yarn ${k} in`} options={[{ value: 'D', label: 'D' }, { value: 'Ne', label: 'Ne' }]} value={l.unit === 'Ne' ? 'Ne' : 'D'} onChange={(unit) => update({ unit })} />
          <Box label="Count" value={l.count} ph="count" onInput={(count) => update({ count })} />
          <Box label="Rate" value={l.rate} pre="₹" post="/kg" ph="0" onInput={(rate) => update({ rate })} />
        </div>
      ) : null}
      <p class="yout">{y ? `${r ? `${fmt.rate(r.rate)}/kg${r.date ? ` since ${fmt.day(r.date)}` : ''}` : 'no rate in the master'}. ` : ''}<Link label={`${typed ? 'Choose' : 'Type'} ${side} yarn ${k}${typed ? ' from the master' : ''}`} onClick={() => update({ mode: typed ? 'master' : 'typed' })}>{typed ? 'Choose from the master' : 'Type a new yarn'}</Link></p>
    </div>
  );
}

export function Calculator() {
  useStore();
  const idx = getIndex();
  const [raw, setS] = useState(() => ({ ...defaultCalcState(idx), ...(local.get(CALC_KEY, null) || {}) }));
  const [target, setTarget] = useState('');
  const [push, setPush] = useState(false);
  useEffect(() => { local.set(CALC_KEY, raw); }, [raw]);
  const opts = useMemo(() => yarnOptions(idx), [idx]);
  const s = useMemo(() => withReadyWarp(raw, idx), [raw, idx]);
  const c = useMemo(() => calcResult(s, idx), [s, idx]);
  const loom = calcLoom(s, idx, c);
  const rfd = s.finish === 'RFD';
  const per = rfd ? 'RFD m' : 'm';
  // any change other than the target box clears the target, so the two never disagree on screen
  const edit = (f) => { setTarget(''); setS(f); };
  const set = (k) => (v) => edit((x) => setBox(x, k, v));
  const setLine = (i, patch) => edit((x) => followYarns(x, { ...x, lines: x.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }, idx));
  const removeLine = (i) => edit((x) => followYarns(x, { ...x, lines: x.lines.filter((_, j) => j !== i) }, idx));
  const addLine = (side) => edit((x) => ({ ...x, lines: [...x.lines, blankLine(side)] }));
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

  const missing = [...lineGaps(s).map(plainGap), ...c.missing.filter((m) => !['warp yarn', 'weft yarn'].includes(m) || !lineGaps(s).length)].map((m) => (m === 'selling price' ? 'sale rate' : m));
  if (s.warpWay === 'ready' && s.warpBad) missing.push('a ready warp rate that can be used');
  const partial = missing.length > 0;
  const job = calcJob(s);
  const costLabel = rfd ? 'RFD cost' : job ? 'Total cost' : 'Yarn cost';
  const ready = s.warpWay === 'ready';
  const typedReady = ready && typedRate(s.warpReady).rate !== null;
  const jobBad = typedRate(s.warpJob).bad;
  const f = (label, k, { hint, ...p } = {}) => <Fd label={label} hint={hint}><Box label={label} value={s[k]} onInput={set(k)} {...p} /></Fd>;
  const side = (name) => {
    const own = s.lines.map((l, i) => ({ l, i })).filter((x) => x.l.side === name);
    return own.map(({ l, i }, k) => <YarnLine l={l} k={k + 1} n={own.length} idx={idx} opts={opts} update={(p) => setLine(i, p)} remove={() => removeLine(i)} />);
  };

  return (
    <Page form cls="k-calc">
      <NavBar title="Quick calculator" sub="Nothing is saved until you push it" backLabel="Fabrics" backTo="/fabrics" right={<><HelpButton screen="calc" /><TextButton onClick={clearAll}>Clear</TextButton></>} />
      <section class="section">
        <h2>Yarns</h2>
        <div class="card pad">
          <h3>Warp</h3>
          {side('warp')}
          <div class="fd"><Link onClick={() => addLine('warp')}>Add a warp yarn</Link><Box label="Warp shortage" pre="shortage" post="%" value={s.sw} onInput={set('sw')} /></div>
          {canWarpJob() ? (
            <>
              <Fd col label="Outside warping">
                <div class="yline top0">
                  <Pick label="How warping is charged" value={ready ? 'ready' : s.warpJobBasis === 'metre' ? 'metre' : 'kg'} options={wayOptions} onChange={(v) => edit((x) => (v === 'ready' ? { ...x, warpWay: 'ready', warpReady: '', warpJob: '' } : { ...x, warpWay: '', warpReady: '', warpJobBasis: v }))} />
                  {ready ? <Box label="Ready warp rate" pre="₹" post="/kg" ph="none" value={raw.warpReady ?? ''} onInput={set('warpReady')} />
                    : <Box label="Outside warping charge" pre="₹" post={basisSuffix(s.warpJobBasis)} ph="none" value={raw.warpJob ?? ''} onInput={set('warpJob')} />}
                </div>
              </Fd>
              <p class={`note ${s.warpBad && ready || (!ready && jobBad) ? 'warnt' : ''}`}>{ready
                ? s.warpBad || (s.warpYarn === null ? 'What a kg of ready warp costs, yarn and warping together. Leave it blank if warped in-house.' : typedReady ? `Charge ${fmt.rate(num(s.warpJob))}/kg of warp, which is ${fr(c.warpJobPerM)} a greige metre, ${fp(c.warpJobPerPick)} a pick.` : `Yarn and warping together. The warp yarn is ${fmt.rate(s.warpYarn)}/kg. Leave it blank if warped in-house.`)
                : jobBad || (job ? `Comes to ${fr(c.warpJobPerM)} a greige metre, ${fp(c.warpJobPerPick)} a pick.` : 'Leave it blank if warped in-house.')}</p>
            </>
          ) : null}
          <h3>Weft</h3>
          {side('weft')}
          <div class="fd"><Link onClick={() => addLine('weft')}>Add a weft yarn</Link><Box label="Weft shortage" pre="shortage" post="%" value={s.sf} onInput={set('sf')} /></div>
        </div>
      </section>

      <section class="section">
        <h2>Size and loom</h2>
        <div class="card pad two">
          {f('Pick', 'pick', { post: 'per inch', ph: '0' })}
          {f('Reed space', 'rs', { post: '″', ph: '0' })}
          {f('Loom RPM', 'loomRpm', { ph: 'optional', whole: true, hint: loom.eff ? `at ${fmt.n(loom.eff, loom.eff % 1 ? 1 : 0)}% efficiency` : null })}
          <Fd label="Panna"><Segmented label="Panna" options={[{ value: 1, label: 'Single' }, { value: 2, label: 'Double' }]} value={Number(s.panna) === 2 ? 2 : 1} onChange={set('panna')} /></Fd>
        </div>
      </section>

      <section class="section">
        <h2>Sale rate</h2>
        <div class="card pad">
          <div class="two">
            {f('Sale rate', 'price', { pre: '₹', post: `/${per}`, ph: '0.00', hint: rfd ? 'per RFD metre' : null })}
            {f('VATAV', 'vatav', { post: '%', ph: 'none' })}
          </div>
          <div class="target"><span>Or start from the ₹ per pick you want<small>with VATAV</small></span><Box label="Target ₹ / pick" value={target} pre="₹" post="/pick" ph="0.000" onInput={onTarget} /></div>
          {target && num(target) !== null && priceForTarget(s, idx, target) === null ? <p class="note warnt">Can't work out a sale rate yet. Missing: {c.missing.filter((m) => m !== 'selling price').join(', ') || 'a cost'}.</p> : null}
          <div class="target"><span>Finish</span><Segmented label="Finish" options={['Greige', 'RFD']} value={s.finish} onChange={set('finish')} /></div>
          {rfd ? (
            <div class="two">
              {f('RFD shortage', 'rfdShort', { post: '%', ph: '0' })}
              {f('Processing charge', 'processing', { pre: '₹', post: '/m', ph: '0.00', hint: 'per greige metre' })}
              {f('Transport', 'transport', { pre: '₹', post: '/m', ph: '0.00', hint: 'per RFD metre' })}
              {f('Brokering', 'brokering', { post: '%', ph: '0' })}
            </div>
          ) : null}
        </div>
      </section>

      {c.realisationNetPerPick !== null && !partial ? <div class="answer flat mt16"><Split calc={c} /></div> : null}
      <Section header="In detail" footer="Worked out like the fabric page, on today's yarn rates.">
        <Row label={`Realisation a ${rfd ? 'RFD metre' : 'metre'}, with VATAV`} value={fr(c.realisationNetPerM)} />
        <Row label="Yarn cost a greige metre" sub={c.totalGpm !== null ? `${fmt.n(c.totalGpm)} g a metre, shortage in` : undefined} value={fr(c.rmCost)} />
        {rfd || job ? <Row label={`${costLabel} a ${rfd ? 'RFD metre' : 'metre'}`} value={fr(c.costPerSaleM)} /> : null}
        <Row label="GSM (on reed space)" value={fmt.n(c.gsm)} />
        <Row label="Metres a loom a day" value={loom.mPerDay === null || loom.mPerDay === undefined ? '—' : fmt.n(loom.mPerDay, 1)} sub={loom.rpm ? undefined : 'add a loom RPM'} />
      </Section>
      <div class="actions"><Button disabled={ready && !!s.warpBad} onClick={() => setPush(true)}>Push to master…</Button></div>
      {push ? <PushSheet s={s} setS={(fn) => edit(fn)} onClose={() => setPush(false)} onDone={() => { setTarget(''); }} /> : null}

      <Dock>
        <div class="dk">
          <div><small>₹ per pick</small><b>{fp(c.realisationNetPerPick)}</b></div>
          <div><small>Without VATAV</small><b>{fp(c.realisationPerPick)}</b></div>
          <div><small>{costLabel}</small><b>{fr(c.costPerSaleM)}</b></div>
          <div><small>Loom a day</small><b>{loom.perDay === null ? '—' : fr(loom.perDay, 0)}</b></div>
        </div>
        {partial ? <p>Still needed: {[...new Set(missing)].join(', ')}</p> : null}
      </Dock>
    </Page>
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
