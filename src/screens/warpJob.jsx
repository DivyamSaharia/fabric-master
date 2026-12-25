// Outside warping (1.48.0, backend v21): the section on the fabric page, its pop-up and the boxes in the fabric editor.
// 1.49.0: it can also be typed as a ready warp rate, what a kg of ready warp costs with yarn and warping together. The app
// takes off the warp yarn's rate on the From date and saves the rest as an ordinary per kg charge with its date, so the
// Sheet, the maths and the Chatbot do not change, and the saved charge stays when the yarn rate moves later.
// Rows and rules live in ../warpJobs.js, the maths in calc.js fabricCalc.
import { useState } from 'preact/hooks';
import { fabricCalc, fabricLabel, fmt, num, warpJobOf, warpJobText } from '../calc.js';
import { askConfirm } from '../confirm.js';
import { readyCharge, warpYarnRate } from '../figures.js';
import { qualityIndex } from '../planner.js';
import { go } from '../router.js';
import { canWarpJob, deleteWarpJobs, getIndex, saveWarpJob, toast, todayIst } from '../store.js';
import { Button, Icon, IconButton, Link, Row, Sheet } from '../ui.jsx';
import { Box, Fd, List, Pick, fp, fr } from '../parts.jsx';
import { FUTURE_WARP_JOB, jobWithDate, sameJob, typedRate, warpJobAfterDelete, warpJobHistory } from '../warpJobs.js';

// The ways to type it: [value, name, what it is].
export const WARP_WAYS = [
  ['ready', 'Ready warp rate, per kg', 'Yarn and warping together'],
  ['kg', 'Job charge, per kg of warp', 'Only what the warper charges'],
  ['metre', 'Job charge, per greige metre', 'Only what the warper charges'],
  ['in-house', 'Warped in-house', 'No outside charge from this date'],
];
// short enough to show whole in the drop-down beside the box, on the narrowest phone
export const wayOptions = [{ value: 'ready', label: 'Ready warp rate' }, { value: 'kg', label: 'Charge per kg' }, { value: 'metre', label: 'Charge per metre' }];
export const basisSuffix = (basis) => (basis === 'metre' ? '/m' : '/kg');
const when = (h) => fmt.date(h.date) || 'no date';
// The yarn's own rate in the warp on a date, on master rates.
export const warpYarnOn = (fabric, idx, date) => warpYarnRate(fabricCalc(fabric, { ...idx, tempRates: {}, tempDeltas: {} }, date));
export const lowReady = (yarn) => `That is not more than the yarn's own rate, ${fmt.rate(yarn)}/kg, so there is no warping charge in it. Check the figure.`;

// The greige / RFD version of the same quality when it carries another charge: each version has its own, and a charge
// typed on one does not reach the other.
function otherVersion(fabric, job, idx) {
  const q = qualityIndex(idx).byMember[fabric.id];
  const rfd = (f) => f.finish === 'RFD';
  return q ? q.members.find((m) => m.id !== fabric.id && rfd(m) !== rfd(fabric) && !sameJob(warpJobOf(m.id, idx), job)) || null : null;
}

export function WarpJobSection({ fabric, calc }) {
  const [open, setOpen] = useState(false);
  if (!canWarpJob()) return null;
  const idx = getIndex();
  const hist = warpJobHistory(fabric.id, idx);
  const job = calc.warpJob;
  const other = otherVersion(fabric, job, idx);
  return (
    <section class="section" id="sec-warping">
      <div class="sec-h"><h2>Outside warping</h2><Link onClick={() => setOpen(true)}>{hist.length ? 'Change' : 'Add charge'}</Link></div>
      <List>
        <Row label={job ? warpJobText(job) : 'Warped in-house'} sub={job ? (job.date ? `since ${fmt.date(job.date)}` : undefined) : hist.length ? `from ${when(hist[0])}` : 'no charge on this fabric'} value={job ? `${fr(calc.warpJobPerM)}/m` : undefined} valueSub={job ? `${fp(calc.warpJobPerPick)} a pick` : undefined} chevron onClick={() => setOpen(true)} />
        {other ? <Row label={`${fabricLabel(other)} ${warpJobOf(other.id, idx) ? `has ${warpJobText(warpJobOf(other.id, idx))}` : 'has no outside charge'}`} sub="The greige and RFD versions each have their own charge. Tap to open it." chevron onClick={() => go(`/fabric/${other.id}/costing`)} /> : null}
      </List>
      {open ? <WarpJobSheet fabric={fabric} calc={calc} onClose={() => setOpen(false)} /> : null}
    </section>
  );
}

export function WarpJobSheet({ fabric, calc, onClose }) {
  const idx = getIndex();
  const today = todayIst();
  const cur = warpJobOf(fabric.id, { warpJobsByFabric: idx.warpJobsByFabric });
  const [way, setWay] = useState(cur ? cur.basis : 'ready');
  const [text, setText] = useState('');
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const before = calc || fabricCalc(fabric, idx);
  const hist = warpJobHistory(fabric.id, idx);
  const inHouse = way === 'in-house', ready = way === 'ready';
  const { rate: n, bad } = typedRate(text);
  const late = date > today;
  const yarn = ready ? warpYarnOn(fabric, idx, date || today) : null;
  const names = before.warp.map((l) => l.yarn && l.yarn.name).filter(Boolean).join(' + ') || 'the warp yarn';
  const rate = ready ? readyCharge(n, yarn) : n;
  const low = ready && rate !== null && rate <= 0;
  const ok = inHouse || (rate !== null && rate > 0);
  const next = inHouse ? { basis: way } : { basis: ready ? 'kg' : way, rate };
  const c = ok ? fabricCalc(fabric, { ...idx, tryWarpJobs: { [fabric.id]: next } }) : null;
  const newest = hist[0] || null;
  const older = !!(newest && date && date < newest.date);
  const same = ok && !late && sameJob(warpJobOf(fabric.id, { warpJobsByFabric: idx.warpJobsByFabric }, date), next);
  const inHousePick = before.warpJob && before.realisationNetPerPick !== null && before.warpJobPerPick !== null ? before.realisationNetPerPick + before.warpJobPerPick : null;

  async function save() {
    setBusy(true);
    try {
      const done = await saveWarpJob(fabric.id, { basis: next.basis, rate: inHouse ? '' : String(next.rate), date });
      if (!done) toast('That already applies on this date', 'info');
      onClose();
    } catch (e) {
      toast(e.message || 'Could not save', 'error');
      setBusy(false);
    }
  }
  async function remove(h) {
    const after = warpJobAfterDelete(fabric.id, [h.id], idx);
    const what = h.inUse
      ? after ? `${jobWithDate(after)} applies again, for everyone.` : 'The fabric counts as warped in-house again, for everyone.'
      : 'It is removed for everyone. The charge in use stays as it is.';
    if (!(await askConfirm({ title: `Delete ${h.basis === 'in-house' ? '“in-house”' : h.text} from ${when(h)}?`, text: what, yes: 'Delete', danger: true }))) return;
    setBusy(true);
    try {
      await deleteWarpJobs(fabric.id, [h.id]);
    } catch (e) {
      toast(e.message || 'Could not delete', 'error');
    }
    setBusy(false);
  }
  return (
    <Sheet open onClose={onClose} title="Outside warping" footer={<Button onClick={save} busy={busy} disabled={busy || !ok || !date || late || same}>Save to master</Button>}>
      <p class="note top0">{fabric.name}. Now: {cur ? warpJobText(cur) : 'in-house'}.{inHousePick !== null ? ` Warped in-house it would be ${fp(inHousePick)} a pick, against ${fp(before.realisationNetPerPick)} now.` : ''}</p>
      <List>
        {WARP_WAYS.map(([k, name, about]) => (
          <div class="row"><label class="pickrow"><input type="radio" name="warp-way" checked={way === k} onChange={() => { setWay(k); setText(''); }} /><span><b>{name}</b>{way === k ? <small>{about}</small> : null}</span></label></div>
        ))}
      </List>
      {inHouse ? null : (
        <Fd label={ready ? 'Ready warp rate' : 'Job charge'} hint={ready ? (yarn === null ? 'the warp yarn has no rate on that date' : `warp yarn is ${fmt.rate(yarn)}/kg`) : null}>
          <Box label={ready ? 'Ready warp rate' : 'Warping charge'} value={text} pre="₹" post={basisSuffix(way)} ph="0" onInput={setText} />
        </Fd>
      )}
      {!inHouse && bad ? <p class="notice">{bad}</p> : null}
      {low ? <p class="notice">{lowReady(yarn)}</p> : null}
      <List>
        {ready ? <Row label="Warping charge" sub={ok ? `${fmt.rate(n)} less ${fmt.rate(yarn)} for ${names}` : `what you type, less ${yarn === null ? 'the yarn rate' : fmt.rate(yarn)} for ${names}`} value={ok ? `${fmt.rate(rate)}/kg of warp` : '—'} strong /> : null}
        {inHouse ? null : <Row label="Comes to" value={ok && c.warpJobPerM !== null ? `${fr(c.warpJobPerM)} a greige metre` : '—'} valueSub={ok && c.warpJobPerPick !== null ? `${fp(c.warpJobPerPick)} a pick` : undefined} />}
        {older ? null : <Row label="₹ per pick, with VATAV" sub={`now ${fp(before.realisationNetPerPick)}`} value={ok ? fp(c.realisationNetPerPick) : '—'} strong />}
      </List>
      <Fd label="From"><Box date label="Charge from" value={date} max={today} onInput={setDate} /></Fd>
      {late ? <p class="notice">{FUTURE_WARP_JOB}</p> : null}
      <p class="note">{same ? 'This charge already applies on that date, so there is nothing to save.' : older ? `In history only: ${newest.basis === 'in-house' ? 'in-house' : newest.text} from ${when(newest)} is newer, so it stays in use.` : `${ready ? 'The charge is worked out once, on the yarn rate of the From date, and saved. ' : ''}Older charges stay in the history.`}</p>
      {hist.length ? (
        <>
          <h3>History</h3>
          <List>
            {hist.map((h) => (
              <Row label={h.text} sub={`from ${when(h)}${h.saved ? `, saved ${h.saved}` : ''}${h.inUse ? ', in use' : ''}`} value={<IconButton label={`Delete ${h.text} from ${when(h)}`} disabled={busy} onClick={() => remove(h)}><span class="bad"><Icon.trash size={20} /></span></IconButton>} />
            ))}
          </List>
        </>
      ) : null}
    </Sheet>
  );
}

// ---------- the editor's boxes ----------
// State: { basis, rate, date, way, ready }. way 'ready': ready holds what was typed, and readyJob() turns it into the
// charge. rate '' = warped in-house. date is asked only once the charge differs from the one in use.
export const editorJobStart = (fabricId, idx) => {
  const j = fabricId ? warpJobOf(fabricId, { warpJobsByFabric: idx.warpJobsByFabric }) : null;
  return j ? { basis: j.basis, rate: String(j.rate), date: '' } : { basis: 'kg', rate: '', date: '', way: 'ready', ready: '' }; // no charge yet: opens on the ready warp rate, as the pop-up does
};
const typedJob = (s) => (String(s.rate ?? '').trim() === '' ? { basis: 'in-house' } : { basis: s.basis, rate: s.rate });
export const editorJobChanged = (s, start) => !sameJob(typedJob(s), typedJob(start));
// The state with a ready warp rate turned into its per kg charge; an empty ready box leaves the charge as it was.
export function readyJob(s, start, yarn) {
  if (s.way !== 'ready') return s;
  const { rate, bad } = typedRate(s.ready);
  if (rate === null && !bad) return { ...start, date: s.date, yarn };
  const charge = readyCharge(rate, yarn);
  return { ...s, basis: charge > 0 ? 'kg' : start.basis, rate: charge > 0 ? String(charge) : start.rate, yarn, refused: bad || (yarn === null ? 'The warp yarn has no rate, so the charge in it can\'t be worked out.' : charge > 0 ? '' : lowReady(yarn)) };
}
// What the preview uses: null = in-house (also for a half-typed charge).
export const editorJobPreview = (s) => { const { rate } = typedRate(s.rate); return rate !== null ? { basis: s.basis, rate } : null; };
// The charge to save, or undefined when it was left alone. Throws when it can't be saved. An older date than the charge in
// use would only add to the history, so the editor asks for it on the fabric page instead.
export function editorJobToSave(s, start, fabricId, idx) {
  if (s.refused) throw new Error(`Ready warp rate: ${s.refused}`);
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

// value: as typed; job: readyJob() of it; calc: the editor's preview, for what the charge comes to.
export function WarpJobFields({ value, job = value, start, onChange, calc }) {
  const ready = value.way === 'ready';
  const changed = editorJobChanged(job, start);
  const cleared = changed && String(job.rate ?? '').trim() === '';
  const { rate, bad } = typedRate(value.rate);
  const set = (patch) => onChange({ ...value, ...patch });
  const cost = calc && calc.warpJobPerM ? `${fr(calc.warpJobPerM)} a greige metre, ${fp(calc.warpJobPerPick)} a pick` : '';
  const typedReady = ready && typedRate(value.ready).rate !== null;
  const blank = String(start.rate ?? '').trim() ? 'Blank keeps the charge as it is.' : 'Leave it blank if warped in-house.';
  return (
    <div class="wj-edit">
      <Fd col label="Outside warping">
        <div class="yline top0">
          <Pick label="How warping is charged" value={value.way || value.basis} options={wayOptions} onChange={(v) => set(v === 'ready' ? { way: 'ready', ready: '' } : { way: '', ready: '', basis: v })} />
          {ready ? <Box label="Ready warp rate" pre="₹" post="/kg" ph="none" value={value.ready ?? ''} onInput={(r) => set({ ready: r })} />
            : <Box label="Outside warping charge" pre="₹" post={basisSuffix(value.basis)} ph="none" value={value.rate} onInput={(r) => set({ rate: r })} />}
        </div>
      </Fd>
      <p class={`note ${(!ready && bad) || job.refused ? 'warnt' : ''}`}>{ready
        ? job.refused || (typedReady ? `Charge ${fmt.rate(num(job.rate))}/kg of warp, which is ${cost}.` : job.yarn === null ? 'What a kg of ready warp costs, yarn and warping together. ' + blank : `Yarn and warping together. The warp yarn is ${fmt.rate(job.yarn)}/kg. ${blank}`)
        : bad || (rate !== null ? `Comes to ${cost || '—'}.` : 'Leave it blank if warped in-house.')}</p>
      {changed ? <Fd label={cleared ? 'In-house from' : 'Charge from'}><Box date label={cleared ? 'In-house from' : 'Charge from'} value={value.date || todayIst()} max={todayIst()} onInput={(date) => set({ date })} /></Fd> : null}
    </div>
  );
}
