import { useState } from 'preact/hooks';
import { fmt, unitProfit, warpJobText } from '../calc.js';
import { pastRateView } from '../saleRates.js';
import { deleteSaleRates, getIndex, toast } from '../store.js';
import { askConfirm } from '../confirm.js';
import { Button, Icon, Link, Row, Sheet } from '../ui.jsx';
import { List, fp, fr } from '../parts.jsx';

const when = (h) => (h.date ? fmt.date(h.date) : 'no date');

const signed = (v, f) => (v === null || v === undefined || !isFinite(v) ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${f(Math.abs(v))}`);

// One past sale rate on its own date: realisation at that rate with the yarn rates of that date, next to the
// rate in use at today's yarn rates. View only.
export function PastRateSheet({ fabric, h, inUse, rfd, onClose, onDelete, busy }) {
  if (!h) return null;
  const idx = getIndex();
  const per = rfd ? 'RFD m' : 'm';
  const v = pastRateView(fabric, h, idx);
  const t = v.then, n = v.now;
  const unit = (idx.assignmentsByFabric[fabric.id] || []).map((a) => idx.unitsById[a.unit_id]).find((u) => u && unitProfit(n, u).costPerPick !== null) || null;
  const pt = unit ? unitProfit(t, unit) : null;
  const pn = unit ? unitProfit(n, unit) : null;
  const early = v.yarns.filter((y) => y.early);
  const none = v.yarns.filter((y) => y.none);
  // outside warping is dated too (1.48.0): the charge in use on the rate's date, and today's
  const warped = !!(t.warpJob || n.warpJob);
  const thenJob = warpJobText(t.warpJob), nowJob = warpJobText(n.warpJob);
  const jobMoved = v.dated && thenJob !== nowJob;
  const lines = [
    ['Sale rate', fr(t.price), fr(n.price), signed(n.price === null || t.price === null ? null : t.price - n.price, fr)],
    ['Realisation per pick, with VATAV', fp(t.realisationNetPerPick), fp(n.realisationNetPerPick), signed(t.realisationNetPerPick === null || n.realisationNetPerPick === null ? null : t.realisationNetPerPick - n.realisationNetPerPick, fp)],
    ['Realisation per pick, without VATAV', fp(t.realisationPerPick), fp(n.realisationPerPick), signed(t.realisationPerPick === null || n.realisationPerPick === null ? null : t.realisationPerPick - n.realisationPerPick, fp)],
    [`Realisation per ${per}, with VATAV`, fr(t.realisationNetPerM), fr(n.realisationNetPerM), signed(t.realisationNetPerM === null || n.realisationNetPerM === null ? null : t.realisationNetPerM - n.realisationNetPerM, fr)],
    [`Raw material cost per ${per}`, fr(t.rmPerSaleM), fr(n.rmPerSaleM), signed(t.rmPerSaleM === null || n.rmPerSaleM === null ? null : t.rmPerSaleM - n.rmPerSaleM, fr)],
    ...(warped ? [[<>Outside warping per {per}<div class="row-sub">{thenJob} then · {nowJob} today</div></>, fr(t.warpJobPerSaleM), fr(n.warpJobPerSaleM), signed(t.warpJobPerSaleM === null || n.warpJobPerSaleM === null ? null : t.warpJobPerSaleM - n.warpJobPerSaleM, fr)]] : []),
    ...(rfd || warped ? [[`Total cost per ${per} (raw material${warped ? ' + outside warping' : ''}${rfd ? ' + finishing' : ''})`, fr(t.costPerSaleM), fr(n.costPerSaleM), signed(t.costPerSaleM === null || n.costPerSaleM === null ? null : t.costPerSaleM - n.costPerSaleM, fr)]] : []),
    ...(unit ? [[`Profit per pick at ${unit.name}`, fp(pt.profitPerPick), fp(pn.profitPerPick), signed(pt.profitPerPick === null || pn.profitPerPick === null ? null : pt.profitPerPick - pn.profitPerPick, fp)]] : []),
  ];
  const thenHead = h.date ? fmt.date(h.date) : 'This rate';
  return (
    <Sheet open onClose={onClose} title={`${fmt.rs(h.rate)} · ${when(h)}`} footer={<>{onDelete && !h.virtual ? <Button kind="danger" busy={busy} onClick={() => onDelete(h)}><Icon.trash size={18} />Delete this rate</Button> : null}<Button kind="secondary" onClick={onClose}>Done</Button></>}>
      <div class="past-rate">
        <p class="past-foot past-top">Sale rate per {rfd ? 'RFD metre' : 'metre'}{h.saved ? ` · saved ${h.saved}` : ''}{h.inUse ? ' · the rate in use' : ' · a past rate'}. Realisation at this rate, with the yarn rates of {v.dated ? 'its date' : 'today (it has no sale date)'}.</p>
        <div class="answer flat">
          <div class="heroes">
            <div><p>With VATAV{t.vatavPct ? ` (${fmt.n(t.vatavPct, t.vatavPct % 1 ? 1 : 0)}%)` : ''}</p><b>{fp(t.realisationNetPerPick)}</b><span>per pick, {fr(t.realisationNetPerM)}/{per}</span></div>
            <div><p>Without VATAV</p><b>{fp(t.realisationPerPick)}</b><span>per pick, {fr(t.realisationPerM)}/{per}</span></div>
          </div>
        </div>
        <div class={v.dated && (v.changed || early.length || jobMoved) ? 'notice' : 'note'} data-past-note>
          <span>
            {!v.dated
              ? 'This rate has no sale date, so today’s yarn rates are used.'
              : v.changed
                ? `Yarn rates have changed since ${fmt.date(h.date)} (${v.changed} of ${v.yarns.length} ${v.yarns.length === 1 ? 'yarn' : 'yarns'}). These figures use the rates of that date.`
                : `Yarn rates are the same today as on ${fmt.date(h.date)}.`}
            {jobMoved ? ` Outside warping was ${thenJob === 'In-house' ? 'in-house' : thenJob} on that date and is ${nowJob === 'In-house' ? 'in-house' : nowJob} today.` : ''}
            {early.length ? ` No rate on or before that date for ${early.map((y) => y.yarn.name).join(', ')}: the earliest rate it has is used.` : ''}
            {none.length ? ` No rate at all for ${none.map((y) => y.yarn.name).join(', ')}, so cost figures are blank.` : ''}
          </span>
        </div>
        <h3 class="past-h">{h.inUse ? 'At the yarn rates of its date, and at today’s yarn rates' : 'This rate on its date, and the rate in use at today’s yarn rates'}</h3>
        <table class="past-table">
          <thead><tr><th /><th>{thenHead}</th><th>{h.inUse ? 'Today' : `In use today${inUse ? ` (${fmt.rs(inUse.rate)})` : ''}`}</th><th>Difference</th></tr></thead>
          <tbody>{lines.map((r) => <tr><td>{r[0]}</td><td>{r[1]}</td><td>{r[2]}</td><td>{r[3]}</td></tr>)}</tbody>
        </table>
        <p class="past-foot">Difference = the first column minus the second. A minus means the figure is lower in the first column.{unit ? ` Profit uses ${unit.name}’s cost per pick.` : ''}</p>
        <h3 class="past-h">Yarn-wise: rate per kg and cost per {rfd ? 'greige ' : ''}metre</h3>
        <table class="past-table" data-past-qualities>
          <thead><tr><th /><th>{v.dated ? thenHead : 'Used'}</th><th>Today</th><th>Difference</th></tr></thead>
          <tbody>
            {v.qualities.map((q) => (
              <tr class={q.changed ? 'moved' : ''}>
                <td>{q.name}<div class="row-sub">{q.side}{q.gpm !== null ? ` · ${fmt.n(q.gpm, 1)} g per m` : ''}</div></td>
                <td>{fmt.rate(q.thenRate)}<div class="row-sub">{fmt.rs(q.thenCost)}/m</div></td>
                <td>{fmt.rate(q.nowRate)}<div class="row-sub">{fmt.rs(q.nowCost)}/m</div></td>
                <td>{q.changed ? signed(q.thenRate - q.nowRate, fmt.rate) : q.thenRate === null ? '—' : 'same'}{q.changed && q.thenCost !== null && q.nowCost !== null ? <div class="row-sub">{signed(q.thenCost - q.nowCost, fmt.rs)}/m</div> : null}</td>
              </tr>
            ))}
            <tr class="total">
              <td>Raw material per {rfd ? 'greige ' : ''}metre</td>
              <td>{fmt.rs(t.rmCost)}</td>
              <td>{fmt.rs(n.rmCost)}</td>
              <td>{signed(t.rmCost === null || n.rmCost === null ? null : t.rmCost - n.rmCost, fmt.rs)}</td>
            </tr>
          </tbody>
        </table>
        <p class="past-foot">Top figure: the yarn’s rate per kg (a TPM yarn’s rate is its base yarn’s rate plus its delta). Below it: that yarn’s cost in one {rfd ? 'greige ' : ''}metre, shortage included.{rfd ? ' The raw material cost per RFD m above also carries the RFD shortage.' : ''}</p>
        <h3 class="past-h">Base yarn rates, ₹ per kg</h3>
        <table class="past-table">
          <thead><tr><th /><th>{v.dated ? thenHead : 'Used'}</th><th>Today</th><th>Difference</th></tr></thead>
          <tbody>
            {v.yarns.map((y) => (
              <tr class={y.changed ? 'moved' : ''}>
                <td>{y.yarn.name}{y.tpm.length ? <div class="row-sub">base of {y.tpm.map((x) => x.name).join(', ')}</div> : null}{y.thenRate !== null && y.thenDate ? <div class="row-sub">{y.early ? 'earliest rate, from ' : 'rate from '}{fmt.date(y.thenDate)}{y.changed && y.nowDate ? ` · today’s from ${fmt.date(y.nowDate)}` : ''}</div> : null}</td>
                <td>{fmt.rate(y.thenRate)}</td>
                <td>{fmt.rate(y.nowRate)}</td>
                <td>{y.changed ? signed(y.thenRate - y.nowRate, fmt.rate) : y.none ? '—' : 'same'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p class="past-foot">View only, nothing is saved. Only sale rates, yarn rates and outside warping charges carry dates: construction, shortage, VATAV %, finishing charges, TPM deltas and the unit’s cost per pick are as they stand today. Temporary rates on this device are left out.</p>
      </div>
    </Sheet>
  );
}

// Sale rate history on the fabric page: tap a rate to see realisation at it on its date (view only),
// or delete rates. Deleting the rate in use brings back the next older one, for everyone.
export function SaleRatesSection({ fabric, hist, rfd }) {
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState(null);
  const [all, setAll] = useState(false);
  if (!hist.length) return null;
  const per = rfd ? 'RFD m' : 'm';
  const real = hist.filter((h) => !h.virtual);
  const inUse = hist.find((h) => h.inUse) || null;
  const older = real.filter((h) => !h.inUse);
  const viewed = view ? hist.find((h) => h.id === view) || null : null;

  async function remove(rows) {
    const list = rows.map((h) => `${fmt.rs(h.rate)} from ${when(h)}`).join(', ');
    const goesInUse = rows.some((h) => h.inUse);
    const left = real.filter((h) => !rows.includes(h));
    const after = goesInUse
      ? left.length
        ? `${fmt.rs(left[0].rate)} from ${when(left[0])} becomes the selling price again.`
        : 'This fabric will have no selling price.'
      : 'It is removed for everyone. The selling price stays as it is.';
    if (!(await askConfirm({ title: rows.length === 1 ? `Delete ${list}?` : `Delete ${rows.length} sale rates?`, text: rows.length === 1 ? after : `${list}. ${after.replace(/^It is/, 'They are')}`, yes: rows.length === 1 ? 'Delete sale rate' : `Delete ${rows.length} sale rates`, danger: true }))) return;
    setBusy(true);
    try {
      await deleteSaleRates(fabric.id, rows.map((h) => h.id));
      setView(null);
    } catch (e) {
      toast(e.message || 'Could not delete', 'error');
    } finally {
      setBusy(false);
    }
  }

  const shown = all ? hist : hist.slice(0, 2);
  return (
    <section class="section" id="sec-sale-rates">
      <div class="sec-h"><h2>Sale rate history</h2>{hist.length > 2 ? <Link onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${hist.length}`}</Link> : null}</div>
      <List>
        {!inUse ? <Row label="No sale rate set" sub="Add one in Edit, or tap a rate below to see its realisation." /> : null}
        {shown.map((h) => (
          <button type="button" class="row" aria-label={`See realisation at ${fmt.rs(h.rate)} from ${when(h)}${h.saved ? `, saved ${h.saved}` : ''}${h.inUse ? ', in use' : ''}`} onClick={() => setView(h.id)}>
            <span class="row-main"><span class="row-label">{fmt.rs(h.rate)} / {per}</span><span class="row-sub">from {when(h)}{h.saved ? `, saved ${h.saved}` : ''}{h.virtual ? ', the fabric’s price, not in the history' : ''}</span></span>
            {h.inUse ? <span class="row-value">in use</span> : null}
            <span class="row-chevron"><Icon.next size={16} /></span>
          </button>
        ))}
        {all && older.length > 1 ? (
          <button type="button" class="add-row danger" disabled={busy} onClick={() => remove(older)}><Icon.trash size={18} />Delete older rates</button>
        ) : null}
      </List>
      <PastRateSheet fabric={fabric} h={viewed} inUse={inUse} rfd={rfd} busy={busy} onDelete={(h) => remove([h])} onClose={() => setView(null)} />
    </section>
  );
}
