// Outside warping (1.48.0, backend v21): the section on the fabric page, its "Add / Change charge" sheet and the
// box in the fabric editor. Rows and rules live in ../warpJobs.js, the maths in calc.js fabricCalc.
import { useState } from 'preact/hooks';
import { fabricCalc, fabricLabel, fmt, num, warpJobOf, warpJobText } from '../calc.js';
import { askConfirm } from '../confirm.js';
import { qualityIndex } from '../planner.js';
import { go } from '../router.js';
import { canWarpJob, deleteWarpJobs, getIndex, saveWarpJob, toast, todayIst } from '../store.js';
import { Button, Field, Icon, IconButton, NumField, Row, Section, Segmented, Sheet } from '../ui.jsx';
import { FUTURE_WARP_JOB, jobWithDate, sameJob, typedRate, warpJobAfterDelete, warpJobHistory } from '../warpJobs.js';

export const BASIS_OPTIONS = [{ value: 'kg', label: 'Per kg of warp' }, { value: 'metre', label: 'Per greige m' }];
const SHEET_OPTIONS = [{ value: 'kg', label: 'Per kg' }, { value: 'metre', label: 'Per metre' }, { value: 'in-house', label: 'In-house' }];
export const basisSuffix = (basis) => (basis === 'metre' ? '/m' : '/kg');
const when = (h) => fmt.date(h.date) || 'no date';

// "₹1.98/greige m · ₹0.025/pick"
export function warpJobCost(calc) {
  if (!calc.warpJob) return '';
  const rfd = calc.finish === 'RFD', pick = `${fmt.pick(calc.warpJobPerPick)}/pick`;
  // the charge itself is per greige metre: only what it makes per RFD metre is news
  if (calc.warpJob.basis === 'metre') return rfd ? `${fmt.rs(calc.warpJobPerSaleM)}/RFD m · ${pick}` : pick;
  return `${fmt.rs(calc.warpJobPerM)}/greige m · ${pick}`;
}

// The greige / RFD version of the same quality when it carries another charge: each version has its own, and a charge
// typed on one does not reach the other.
function otherVersion(fabric, job, idx) {
  const q = qualityIndex(idx).byMember[fabric.id];
  const rfd = (f) => f.finish === 'RFD';
  return q ? q.members.find((m) => m.id !== fabric.id && rfd(m) !== rfd(fabric) && !sameJob(warpJobOf(m.id, idx), job)) || null : null;
}

export function WarpJobSection({ fabric, calc }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!canWarpJob()) return null;
  const idx = getIndex();
  const hist = warpJobHistory(fabric.id, idx);
  const job = calc.warpJob;
  const other = otherVersion(fabric, job, idx);
  const inHousePick = job && calc.realisationNetPerPick !== null && calc.warpJobPerPick !== null ? calc.realisationNetPerPick + calc.warpJobPerPick : null;

  async function remove(h) {
    const after = warpJobAfterDelete(fabric.id, [h.id], idx);
    const text = h.inUse
      ? after ? `${jobWithDate(after)} applies again, for everyone.` : 'The fabric counts as warped in-house again, for everyone.'
      : 'It is removed for everyone. The charge in use stays as it is.';
    if (!(await askConfirm({ title: `Delete ${h.basis === 'in-house' ? '“in-house”' : h.text} from ${when(h)}?`, text, yes: 'Delete', danger: true }))) return;
    setBusy(true);
    try {
      await deleteWarpJobs(fabric.id, [h.id]);
    } catch (e) {
      toast(e.message || 'Could not delete', 'error');
    }
    setBusy(false);
  }

  return (
    <Section
      id="sec-warping"
      header="Outside warping"
      footer={hist.length ? 'The job charge when warping is done outside. It is part of the cost, so it lowers realisation and profit per pick. The newest date applies.' : 'Add the job charge when warping is done outside.'}
      guide="outside-warping"
    >
      {job ? (
        <>
          <Row label="Charge in use" sub={job.date ? `From ${fmt.date(job.date)}` : undefined} value={<span class="strong">{warpJobText(job)}</span>} valueSub={warpJobCost(calc) || undefined} />
          <Row label="Realisation if warped in-house" sub="With VATAV" value={inHousePick === null ? '—' : `${fmt.pick(inHousePick)} / pick`} valueSub={calc.realisationNetPerPick === null ? undefined : `${fmt.pick(calc.realisationNetPerPick)} with the charge`} />
        </>
      ) : <Row label="Warped in-house" sub={hist.length ? `From ${when(hist[0])}` : 'No outside charge'} />}
      {hist.map((h) => (
        <div class="row row-split wj-row">
          <div class="row-main">
            <div class="row-label">{h.text}</div>
            <div class="row-sub">From {when(h)}{h.saved ? ` · saved ${h.saved}` : ''}{h.inUse ? ' · in use' : ''}</div>
          </div>
          <IconButton label={`Delete ${h.text} from ${when(h)}`} disabled={busy} onClick={() => remove(h)}><span class="bad"><Icon.trash size={20} /></span></IconButton>
        </div>
      ))}
      {other ? <Row label={`${fabricLabel(other)} ${warpJobOf(other.id, idx) ? `has ${warpJobText(warpJobOf(other.id, idx))}` : 'has no outside charge'}`} sub="The greige and RFD versions each have their own charge. Tap to open it." chevron onClick={() => go(`/fabric/${other.id}`)} /> : null}
      <button type="button" class="add-row" onClick={() => setOpen(true)}><Icon.plus size={20} />{hist.length ? 'Change charge' : 'Add outside warping charge'}</button>
      {open ? <WarpJobSheet fabric={fabric} onClose={() => setOpen(false)} /> : null}
    </Section>
  );
}

export function WarpJobSheet({ fabric, onClose }) {
  const idx = getIndex();
  const cur = warpJobOf(fabric.id, { warpJobsByFabric: idx.warpJobsByFabric });
  const [basis, setBasis] = useState(cur ? cur.basis : 'kg');
  const [rate, setRate] = useState('');
  const [date, setDate] = useState(todayIst());
  const [busy, setBusy] = useState(false);
  const inHouse = basis === 'in-house';
  const { rate: v, bad } = typedRate(rate);
  const ready = inHouse || v !== null;
  const future = date > todayIst();
  const next = inHouse ? { basis } : { basis, rate: v };
  const c = ready ? fabricCalc(fabric, { ...idx, tryWarpJobs: { [fabric.id]: next } }) : null;
  const before = fabricCalc(fabric, idx);
  const newest = warpJobHistory(fabric.id, idx)[0] || null;
  const older = !!(newest && date && date < newest.date);
  const already = ready && !future && sameJob(warpJobOf(fabric.id, { warpJobsByFabric: idx.warpJobsByFabric }, date), next);

  async function save() {
    setBusy(true);
    try {
      const done = await saveWarpJob(fabric.id, { basis, rate, date });
      if (!done) toast('That already applies on this date', 'info');
      onClose();
    } catch (e) {
      toast(e.message || 'Could not save', 'error');
      setBusy(false);
    }
  }
  return (
    <Sheet open onClose={onClose} title="Outside warping charge" footer={<Button onClick={save} busy={busy} disabled={busy || !ready || !date || future || already}>Save</Button>}>
      <Section header={fabric.name} footer={inHouse ? 'From this date the fabric counts as warped in-house.' : basis === 'kg' ? 'Charged on the warp weight, shortage included.' : 'Charged on each greige metre.'}>
        <div class="row"><div class="fill"><Segmented label="How it is charged" options={SHEET_OPTIONS} value={basis} onChange={setBasis} /></div></div>
        {inHouse ? null : <NumField label="Charge" hint={cur ? `now ${warpJobText(cur)}` : undefined} value={rate} onInput={setRate} prefix="₹" suffix={basisSuffix(basis)} autofocus />}
        {!inHouse && bad ? <Row label={<span class="bad">{bad}</span>} /> : null}
        <Field label="From" type="date" value={date} max={todayIst()} onInput={setDate} />
        {future ? <Row label={<span class="bad">{FUTURE_WARP_JOB}</span>} /> : null}
        {already ? <Row label="Nothing to change" sub={`${jobWithDate(warpJobOf(fabric.id, { warpJobsByFabric: idx.warpJobsByFabric }, date))} already applies on this date.`} /> : null}
      </Section>
      {c && !future && !already ? (
        <Section header={older ? 'In history only' : 'What changes'} footer={older ? `${newest.basis === 'in-house' ? 'In-house' : newest.text} from ${when(newest)} is newer, so it stays in use.` : null}>
          {inHouse ? null : <Row label="Outside warping" value={`${fmt.rs(c.warpJobPerM)} per ${c.finish === 'RFD' ? 'greige ' : ''}m`} valueSub={`${fmt.pick(c.warpJobPerPick)} per pick`} />}
          {older ? null : <Row label="Realisation with VATAV" value={`${fmt.pick(c.realisationNetPerPick)} / pick`} valueSub={`${fmt.pick(before.realisationNetPerPick)} now`} strong />}
        </Section>
      ) : null}
    </Sheet>
  );
}

// ---------- the editor's box ----------
// State: { basis, rate, date }. rate '' = warped in-house. date is asked only once the charge differs from the one in use.
export const editorJobStart = (fabricId, idx) => {
  const j = fabricId ? warpJobOf(fabricId, { warpJobsByFabric: idx.warpJobsByFabric }) : null;
  return j ? { basis: j.basis, rate: String(j.rate), date: '' } : { basis: 'kg', rate: '', date: '' };
};
const typedJob = (s) => (String(s.rate ?? '').trim() === '' ? { basis: 'in-house' } : { basis: s.basis, rate: s.rate });
export const editorJobChanged = (s, start) => !sameJob(typedJob(s), typedJob(start));
// What the preview uses: null = in-house (also for a half-typed charge).
export const editorJobPreview = (s) => { const { rate } = typedRate(s.rate); return rate !== null ? { basis: s.basis, rate } : null; };
// The charge to save, or undefined when it was left alone. Throws when it can't be saved. An older date than the charge in
// use would only add to the history, so the editor asks for it on the fabric page instead.
export function editorJobToSave(s, start, fabricId, idx) {
  if (!editorJobChanged(s, start)) return undefined;
  const date = s.date || todayIst();
  if (date > todayIst()) throw new Error(FUTURE_WARP_JOB);
  const newest = fabricId ? warpJobHistory(fabricId, idx)[0] : null;
  if (newest && date < newest.date) throw new Error(`The outside warping history already has a newer entry, from ${fmt.date(newest.date)}. Add an older charge on the fabric page.`);
  const j = typedJob(s);
  const { bad } = typedRate(j.basis === 'in-house' ? '' : j.rate);
  if (bad) throw new Error(`Outside warping charge: ${bad} Leave it blank for in-house.`);
  return { ...j, date };
}

// calc: the editor's preview, for what the typed charge comes to.
export function WarpJobFields({ value, start, onChange, calc }) {
  const changed = editorJobChanged(value, start);
  const cleared = changed && String(value.rate ?? '').trim() === '';
  const { rate, bad } = typedRate(value.rate);
  const cost = rate !== null && calc ? warpJobCost(calc) : '';
  const set = (patch) => onChange({ ...value, ...patch });
  return (
    <div class="wj-edit">
      <NumField label="Outside warping charge" hint={cost || 'blank = in-house'} prefix="₹" suffix={basisSuffix(value.basis)} value={value.rate} onInput={(r) => set({ rate: r })} placeholder="none" />
      {bad ? <Row label={<span class="bad">{bad}</span>} /> : null}
      <div class="row"><div class="fill"><Segmented label="How it is charged" options={BASIS_OPTIONS} value={value.basis} onChange={(basis) => set({ basis })} /></div></div>
      {changed ? <Field label={cleared ? 'In-house from' : 'Charge from'} type="date" value={value.date || todayIst()} max={todayIst()} onInput={(date) => set({ date })} /> : null}
    </div>
  );
}
