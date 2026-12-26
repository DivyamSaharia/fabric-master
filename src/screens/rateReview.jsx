// Yarn rates to review (1.36.0, #/yarns/review). Rules R1–R13: claude/2026-12-02_yarn-rate-review-design.md.
// A base yarn's master rate that nobody has entered or checked for more than the limit (30 days) is listed here.
// Same rate writes reviewed_on on the rate row in use; New rate saves an ordinary rate row. No "confirm all".
import { useEffect, useState } from 'preact/hooks';
import { daysBetween, fmt, num, tempRateOf } from '../calc.js';
import { bigChange, reachText, reviewList } from '../rateReview.js';
import { canReview, confirmRate, getIndex, OLD_SCRIPT_REVIEW, reviewInfo, saveReviewedRate, sync, toast, undoReview, useStore } from '../store.js';
import { today } from '../schema.js';
import { go, replace } from '../router.js';
import { askConfirm } from '../confirm.js';
import { Empty, FoldSection, NavBar, Page, Section, Segmented, useWide } from '../ui.jsx';
import { HelpButton } from './guide.jsx';

// A check or rate the Sheet refused is taken back, so it is no longer done (and there is nothing to undo).
export function stillDone({ done }, idx) {
  const row = (idx.ratesByYarn[done.yarnId] || []).find((r) => r.id === done.rowId);
  if (!row) return false;
  const checked = String(row.reviewed_on || '').slice(0, 10);
  if (done.kind === 'same') return checked === done.date;
  return done.created || num(row.rate) !== num(done.prev.rate) || checked !== done.prev.reviewed_on.slice(0, 10);
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const lower = (s) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s);

// "Moves 20 fabrics · 1 TPM yarn" (the New rate form)
function movesLine(reach) {
  const parts = [reach.fabrics ? `Moves ${plural(reach.fabrics, 'fabric', 'fabrics')}` : 'Used in no fabric'];
  if (reach.tpmYarns) parts.push(plural(reach.tpmYarns, 'TPM yarn', 'TPM yarns'));
  return parts.join(' · ');
}

function ageBadge(item) {
  if (item.status === 'future') return 'future date';
  if (item.status === 'nodate') return 'no date';
  return `${item.days} ${item.days === 1 ? 'day' : 'days'}`;
}

// The yarn's name, opening its page (1.49.1). Only the name is the link: the row's other taps are Same rate and New rate.
function YarnName({ yarn, cls = 'row-label' }) {
  return <button type="button" class={`${cls} link-btn rv-name`} onClick={() => go(`/yarn/${yarn.id}`)}>{yarn.name}</button>;
}

// The rate in use and its date: "₹742 / kg · from 20 Oct"
function rateLine(item) {
  const r = item.row ? num(item.row.rate) : null;
  const checked = item.checked && item.checked !== item.rateFrom ? ` · checked ${fmt.day(item.checked)}` : '';
  return `${fmt.rate(r)} / kg · ${item.rateFrom ? `from ${fmt.day(item.rateFrom)}` : 'no date'}${checked}`;
}

const typed = {}; // yarn id → { rate, rateDate }: a new rate typed and not saved is still there when he comes back (1.49.2)

// One yarn in the list, with Same rate, Other date and New rate. Phone rows and laptop rows share it.
function ReviewRow({ item, days, allowed, onDone, wide }) {
  const idx = getIndex();
  const now = today();
  const yarn = item.yarn;
  const temp = tempRateOf(idx, yarn.id);
  const inUse = item.row ? num(item.row.rate) : null;
  const kept = typed[item.yarn.id];
  const [mode, setMode] = useState(kept ? 'new' : null); // null | 'other' | 'new'
  const [checkDate, setCheckDate] = useState(now);
  const [rate, setRate] = useState(kept ? kept.rate : '');
  const [rateDate, setRateDate] = useState(kept ? kept.rateDate : now);
  useEffect(() => { if (mode === 'new' && rate.trim()) typed[yarn.id] = { rate, rateDate }; else delete typed[yarn.id]; }, [mode, rate, rateDate]);
  const [busy, setBusy] = useState(false);
  const future = item.status === 'future';
  const minDate = item.rateFrom && item.rateFrom <= now ? item.rateFrom : '';

  async function same(date) {
    const d = date || now;
    if (d > now) return toast("A check can't be dated after today.", 'error');
    if (minDate && d < minDate) return toast(`Pick a day from ${fmt.date(minDate)} to today.`, 'error');
    const checked = item.rateFrom && item.rateFrom > d ? item.rateFrom : d;
    if (daysBetween(checked, now) > days) {
      const ok = await askConfirm({ title: `Still older than ${days} days`, text: `Checked as of ${fmt.date(d)}, this yarn will stay in the list.`, yes: 'Save check' });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const done = await confirmRate(yarn.id, d);
      onDone({ yarn, done, text: `Same rate ${fmt.rate(inUse)}, checked ${fmt.day(d)}` });
    } catch (e) {
      toast(e.message, 'error');
    }
    setBusy(false);
  }

  async function saveNew() {
    const n = num(rate);
    if (n === null || n <= 0) return toast('Enter the rate per kg', 'error');
    if (!rateDate || rateDate > now) return toast("A yarn rate can't be dated after today.", 'error');
    if (minDate && rateDate < minDate) return toast(`Pick a day from ${fmt.date(minDate)} (the rate in use) to today.`, 'error');
    const q = bigChange(inUse, n);
    if (q && !(await askConfirm({ title: q, text: `${yarn.name}: ${movesLine(item.reach)}.`, yes: 'Save' }))) return;
    setBusy(true);
    try {
      const done = await saveReviewedRate(yarn.id, n, rateDate);
      onDone({ yarn, done, text: `New rate ${fmt.rate(Math.round(n * 100) / 100)} from ${fmt.day(rateDate)}` });
      setMode(null);
      setRate('');
    } catch (e) {
      toast(e.message, 'error');
    }
    setBusy(false);
  }

  const off = busy || !allowed;
  const actions = future ? (
    <div class="rv-actions"><button type="button" class="rv-btn" onClick={() => go(`/yarn/${yarn.id}/edit`)}>Fix the date in Edit yarn</button></div>
  ) : (
    <div class="rv-actions">
      <button type="button" class="rv-btn primary" disabled={off} onClick={() => same(now)}>{busy && mode !== 'new' ? 'Saving…' : 'Same rate'}</button>
      <button type="button" class={`rv-btn ${mode === 'new' ? 'on' : ''}`} disabled={off} onClick={() => setMode(mode === 'new' ? null : 'new')}>New rate</button>
    </div>
  );
  const other = !future && mode !== 'new' ? (
    mode === 'other' ? (
      <div class="rv-form">
        <label class="rv-field"><span>Checked as of</span><input type="date" value={checkDate} min={minDate || undefined} max={now} onInput={(e) => setCheckDate(e.currentTarget.value)} aria-label="Checked as of" /></label>
        <div class="rv-form-btns">
          <button type="button" class="rv-btn primary" disabled={off || !checkDate} onClick={() => same(checkDate)}>Save</button>
          <button type="button" class="rv-btn" onClick={() => setMode(null)}>Cancel</button>
        </div>
      </div>
    ) : (
      <button type="button" class="rv-link" disabled={off} onClick={() => { setCheckDate(now); setMode('other'); }}>Other date</button>
    )
  ) : null;
  const form = mode === 'new' ? (
    <div class="rv-new">
      <div class="rv-form">
        <label class="rv-field"><span>₹ per kg</span><input inputmode="decimal" value={rate} placeholder="new rate" onInput={(e) => setRate(e.currentTarget.value)} aria-label="New rate per kg" /></label>
        <label class="rv-field"><span>Rate from</span><input type="date" value={rateDate} min={minDate || undefined} max={now} onInput={(e) => setRateDate(e.currentTarget.value)} aria-label="Rate from" /></label>
      </div>
      <div class="row-sub">{movesLine(item.reach)}</div>
      {temp !== null ? <button type="button" class="rv-link" onClick={() => setRate(String(temp))}>Use {fmt.rate(temp)} (temporary)</button> : null}
      <div class="rv-actions">
        <button type="button" class="rv-btn primary" disabled={off} onClick={saveNew}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" class="rv-btn" disabled={busy} onClick={() => setMode(null)}>Cancel</button>
      </div>
    </div>
  ) : null;
  const tempBadge = temp !== null ? <span class="badge amber">Temp {fmt.rate(temp)}</span> : null;

  if (wide) {
    return (
      <>
        <tr class="rv-tr">
          <td class="txt"><YarnName yarn={yarn} cls="tname" />{tempBadge ? <div>{tempBadge}</div> : null}</td>
          <td>{fmt.rate(inUse)}</td>
          <td class="txt">{item.rateFrom ? fmt.date(item.rateFrom) : 'no date'}</td>
          <td><span class="badge amber">{ageBadge(item)}</span></td>
          <td class="txt">{reachText(item.reach)}</td>
          <td class="txt rv-cell">{actions}{other}</td>
        </tr>
        {form ? <tr class="rv-tr-form"><td colSpan={6}>{form}</td></tr> : null}
      </>
    );
  }
  return (
    <div class="row rv">
      <div class="row-main">
        <div class="rv-top"><YarnName yarn={yarn} /><span class="badge amber">{ageBadge(item)}</span></div>
        <div class="row-sub">{rateLine(item)} · {lower(reachText(item.reach))}</div>
        {tempBadge ? <div class="rv-temp">{tempBadge}<span class="row-sub"> This phone uses {fmt.rate(temp)} for now. Same rate checks {fmt.rate(inUse)}, the master rate.</span></div> : null}
        {future ? <div class="row-sub amber-text">Dated after today. It stays here until the date is fixed.</div> : null}
        {actions}
        {other}
        {form}
      </div>
    </div>
  );
}

function DoneRow({ entry, onUndo }) {
  const [busy, setBusy] = useState(false);
  return (
    <div class="row">
      <div class="row-main">
        <YarnName yarn={entry.yarn} />
        <div class="row-sub">{entry.text}</div>
      </div>
      <button type="button" class="rv-btn small" disabled={busy} onClick={async () => {
        setBusy(true);
        try {
          await undoReview(entry.done);
          onUndo(entry);
        } catch (e) {
          toast(e.message, 'error');
        }
        setBusy(false);
      }}>{busy ? 'Undoing…' : 'Undo'}</button>
    </div>
  );
}

function ReviewTable({ items, days, allowed, onDone }) {
  return (
    <div class="table-wrap">
      <table class="ftable rv-table">
        <thead>
          <tr>
            <th class="txt"><span class="th">Yarn</span></th>
            <th><span class="th">Rate ₹/kg</span></th>
            <th class="txt"><span class="th">Rate from</span></th>
            <th><span class="th">Not checked</span></th>
            <th class="txt"><span class="th">Moves</span></th>
            <th class="txt"><span class="th">Review</span></th>
          </tr>
        </thead>
        <tbody>
          {items.map((it) => <ReviewRow key={it.yarn.id} item={it} days={days} allowed={allowed} onDone={onDone} wide />)}
        </tbody>
      </table>
    </div>
  );
}

// The order picked, kept while the app is open so that Back from a yarn's page finds the same list (1.49.1).
let lastOrder = 'used';

// Done in this visit: kept in memory only, so Undo lasts until you leave the screen or reload (R11).
export function RateReview({ query }) {
  const st = useStore();
  const wide = useWide();
  const idx = getIndex();
  const info = reviewInfo(idx);
  const days = info.days;
  const [order, setOrderState] = useState(lastOrder);
  const setOrder = (v) => {
    lastOrder = v;
    setOrderState(v);
  };
  const [done, setDone] = useState([]);
  const allowed = canReview();
  useEffect(() => {
    sync();
  }, []);
  const fabric = query.fabric ? idx.fabricsById[query.fabric] || null : null;
  const list = fabric || order !== 'used' ? reviewList(idx, info.now, days, { order, fabricId: fabric ? fabric.id : null }) : info.list;
  const onDone = (entry) => {
    setDone((d) => [entry, ...d.filter((x) => x.done !== entry.done)]);
    toast(`${entry.yarn.name}: ${lower(entry.text)}`);
  };
  const onUndo = (entry) => setDone((d) => d.filter((x) => x !== entry));
  const doneNow = done.filter((e) => stillDone(e, idx));
  const rows = (items) => items.map((it) => <ReviewRow key={it.yarn.id} item={it} days={days} allowed={allowed} onDone={onDone} />);

  return (
    <Page>
      <NavBar title="Yarn rates to check" sub={`Not checked in the last ${days} days`} backLabel="Yarns" backTo="/yarns" right={<HelpButton screen="review" />}>
        <div class="find"><Segmented label="Order" options={[{ value: 'used', label: 'Most used first' }, { value: 'oldest', label: 'Oldest first' }]} value={order} onChange={setOrder} /></div>
      </NavBar>
      {!allowed ? <div class="notice">{OLD_SCRIPT_REVIEW} The list below still shows which rates are old.</div> : null}
      {st.status.error ? <div class="notice">{st.status.error} Reviewing needs a connection; the list is from this device's copy.</div> : null}
      {fabric ? (
        <div class="list-meta"><span>Yarns of {fabric.name}</span><button type="button" class="text-btn" onClick={() => replace('/yarns/review')}>Show all</button></div>
      ) : null}
      {list.toReview.length ? (
        wide ? (
          <section class="section">
            <h2 class="section-header">To check · {list.count}</h2>
            <ReviewTable items={list.toReview} days={days} allowed={allowed} onDone={onDone} />
            <p class="section-footer">Same rate keeps the rate and its date, and marks it checked today. New rate adds a dated rate; one dated before today also counts as checked today.</p>
          </section>
        ) : (
          <Section header={`To check · ${list.count}`} footer="Same rate keeps the rate and its date, and marks it checked today. New rate adds a dated rate; one dated before today also counts as checked today.">{rows(list.toReview)}</Section>
        )
      ) : (
        <Empty title={fabric ? `All yarn rates of ${fabric.name} were checked in the last ${days} days.` : `All yarn rates were checked in the last ${days} days.`} />
      )}
      {doneNow.length ? (
        <Section header="Done in this visit" footer="Undo works until you leave this screen. After that, use the yarn page.">
          {doneNow.map((e) => <DoneRow key={e.done.rowId + e.done.kind} entry={e} onUndo={onUndo} />)}
        </Section>
      ) : null}
      {list.noRate.length ? (
        <Section header="No rate · not counted" footer="Open a yarn to enter its rate.">
          {list.noRate.map((it) => (
            <button type="button" class="row" onClick={() => go(`/yarn/${it.yarn.id}`)}>
              <div class="row-main"><div class="row-label">{it.yarn.name}</div><div class="row-sub">{reachText(it.reach)}</div></div>
            </button>
          ))}
        </Section>
      ) : null}
      {list.unused.length ? (
        <FoldSection fold="reviewUnused" id="review-unused" header="Used in no fabric · not counted" summary={plural(list.unused.length, 'yarn', 'yarns')}>
          {rows(list.unused)}
        </FoldSection>
      ) : null}
    </Page>
  );
}
