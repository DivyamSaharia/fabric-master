// Yarns (1.49.0): the list shows count and denier first with each TPM yarn under its base yarn; tapping a yarn opens a page
// to read, and Edit is its own screen.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { DEFAULT_TPM_DELTA, baseOf, fabricCalc, fmt, isTpm, num, rateReview, reviewText, tempDeltaOf, tempRateOf, tfoEff, tfoOutput, tpmDelta, tpmYarnName, truthy, yarnDenier, yarnRate } from '../calc.js';
import { SIDES_PER_MACHINE, spindlesPerSide } from '../machines.js';
import { canChat, canReview, confirmRate, deleteRates, deleteYarn, getIndex, reviewInfo, saveYarn, setRateCheck, toast, useStore, yarnUsage, takeDraft } from '../store.js';
import { today } from '../schema.js';
import { back, go, replace, useLeaveGuard } from '../router.js';
import { askConfirm } from '../confirm.js';
import { Button, Dock, Empty, History, Icon, IconButton, Link, NavBar, Page, Row, SearchBox, SearchPicker, Section, Segmented, TextButton, useWide } from '../ui.jsx';
import { Box, Fd, Fixes, List, Swatch, fp } from '../parts.jsx';
import { FixLink, coverOf, metaOf, speedFix } from './fabrics.jsx';
import { openFix } from './fixSheets.jsx';
import { HelpButton } from './guide.jsx';

// ---------- how a yarn's size is written ----------
const denDp = (d) => (Math.abs(d - Math.round(d)) < 0.05 ? 0 : 1);
const denText = (y, idx) => { const d = yarnDenier(y, idx); return d ? `${fmt.n(d, denDp(d))} D` : ''; };
// "30s" for a yarn counted in Ne (a TPM yarn with no count of its own uses its base yarn's)
const neText = (y, idx) => { const b = num(y.count) > 0 ? y : isTpm(y) ? baseOf(y, idx) : y; return b && b.count_unit === 'Ne' && num(b.count) > 0 ? `${num(b.count)}s` : ''; };
// "75 D", or "30s (177 D)"
export const sizeText = (y, idx) => { const n = neText(y, idx), d = denText(y, idx); return n ? `${n}${d ? ` (${d})` : ''}` : d || 'no count'; };
// what the name does not say already
const spec = (y) => [[y.material, y.form].filter((x) => x && !String(y.name).toLowerCase().includes(String(x).toLowerCase())).join(' '), num(y.filaments) ? `${num(y.filaments)} filaments` : '', y.lustre].filter(Boolean).join(', ');
const usedText = (n) => (n ? `${n} ${n === 1 ? 'fabric' : 'fabrics'}` : 'not used');
const daysText = (r) => (!r || r.days === null || r.days === undefined ? '' : r.days === 0 ? 'checked today' : `${r.days} ${r.days === 1 ? 'day' : 'days'} ago`);

// Search words in any order, so "75d 2000" finds 75D Polyester FDY 2000 TPM S/Z.
const words = (q) => q.toLowerCase().split(/\s+/).filter(Boolean);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// The search and the kind picked, kept while the app is open so that Back from a yarn's page finds the same list.
let listNow = { kind: 'all', search: '' };
export const resetYarnList = () => { listNow = { kind: 'all', search: '' }; };

// Yarns deleted from their Edit screen: their own page is still one step back, and is passed over.
const deleted = new Set();

// ---------------- list ----------------
export function YarnList() {
  const st = useStore();
  const idx = getIndex();
  const wide = useWide();
  const [kind, setKindState] = useState(listNow.kind);
  const [search, setSearchState] = useState(listNow.search);
  const setKind = (v) => { listNow = { ...listNow, kind: v }; setKindState(v); };
  const setSearch = (v) => { listNow = { ...listNow, search: v }; setSearchState(v); };
  const info = reviewInfo(idx);
  const all = st.tables.Yarns || [];
  const q = search.trim().toLowerCase();
  const groups = useMemo(() => {
    const by = (a, b) => String(a.name).localeCompare(String(b.name), 'en', { numeric: true });
    const kids = {};
    for (const y of all) if (isTpm(y)) (kids[y.base_yarn_id] ||= []).push(y);
    const terms = words(q);
    const hit = (y) => { const t = [y.name, y.material, y.form].filter(Boolean).join(' ').toLowerCase(); return terms.every((w) => t.includes(w)); };
    const out = all.filter((y) => !isTpm(y)).sort(by).map((y) => ({ y, kids: kind === 'base' ? [] : (kids[y.id] || []).slice().sort((a, b) => (num(a.tpm) ?? 0) - (num(b.tpm) ?? 0) || by(a, b)) }));
    // a TPM yarn whose base yarn is gone still shows, on its own
    const lost = kind === 'base' ? [] : all.filter((y) => isTpm(y) && !all.some((b) => b.id === y.base_yarn_id)).sort(by).map((y) => ({ y, kids: [] }));
    return [...out, ...lost].filter((g) => (kind !== 'tpm' || g.kids.length || isTpm(g.y)) && (hit(g.y) || g.kids.some(hit)));
  }, [st.tables, kind, q]);
  // what the list holds, counted: "11 base yarns, 6 TPM yarns"
  const nTpm = groups.reduce((n, g) => n + g.kids.length + (isTpm(g.y) ? 1 : 0), 0), nBase = groups.filter((g) => !isTpm(g.y)).length;
  const counts = [nBase || !nTpm ? plural(nBase, 'base yarn', 'base yarns') : null, nTpm ? plural(nTpm, 'TPM yarn', 'TPM yarns') : null].filter(Boolean).join(', ');
  const used = useMemo(() => {
    const m = {};
    for (const l of idx.tables.FabricYarns || []) if (idx.fabricsById[l.fabric_id]) (m[l.yarn_id] ||= new Set()).add(l.fabric_id);
    return m;
  }, [idx]);
  // a base yarn counts the fabrics it reaches through its TPM yarns too
  const reach = (g) => new Set([g.y, ...all.filter((z) => isTpm(z) && z.base_yarn_id === g.y.id)].flatMap((y) => [...(used[y.id] || [])])).size;
  const trying = (r) => (r && r.temp ? <span class="badge amber tag-temp">trying</span> : null);
  return (
    <Page>
      <NavBar
        large
        title="Yarns"
        sub={wide ? `${all.length} yarns` : null}
        right={<><HelpButton screen="yarns" />{wide
          ? <button type="button" class="btn sm" onClick={() => go(`/yarn/new${kind === 'tpm' ? '?kind=tpm' : ''}`)}><Icon.plus size={18} />New yarn</button>
          : <IconButton solid label="New yarn" onClick={() => go(`/yarn/new${kind === 'tpm' ? '?kind=tpm' : ''}`)}><Icon.plus /></IconButton>}</>}
      >
        <div class="find">
          <SearchBox value={search} onInput={setSearch} placeholder="Search yarns" />
          <Segmented label="Yarn kind" options={[{ value: 'all', label: 'All' }, { value: 'base', label: 'Base' }, { value: 'tpm', label: 'TPM' }]} value={kind} onChange={setKind} />
        </div>
      </NavBar>
      {info.list.count ? (
        <button type="button" class="due" onClick={() => go('/yarns/review')}><Icon.warn /><span><b>{info.list.count} yarn {info.list.count === 1 ? 'rate' : 'rates'} to check</b><small>Not checked in the last {info.days} days</small></span><Icon.next size={18} /></button>
      ) : null}
      {groups.length ? (
        <>
          <div class="lh"><span>{counts}</span><span>₹ a kg</span></div>
          <div class="ygrid">
            {groups.map((g) => {
              const { y } = g, r = rateReview(y, idx, info.now, info.days), rate = yarnRate(y, idx);
              return (
                <div class="list yg">
                  <Row label={y.name} strong sub={<><span class="cnt">{sizeText(y, idx)}</span>{[spec(y), usedText(isTpm(y) ? (used[y.id] || new Set()).size : reach(g))].filter(Boolean).join(', ')}</>}
                    value={<>{rate ? fmt.rate(rate.rate) : '—'}{trying(rate)}</>} valueSub={!rate ? 'no rate' : r && r.needs ? <span class="warnt">{r.status === 'future' ? 'future date' : r.status === 'nodate' ? 'no date' : `${r.days} days old`}</span> : daysText(r)} chevron onClick={() => go(`/yarn/${y.id}`)} />
                  {g.kids.map((z) => {
                    const zr = yarnRate(z, idx), n = (used[z.id] || new Set()).size;
                    return (
                      <button type="button" class="row kid" aria-label={z.name} onClick={() => go(`/yarn/${z.id}`)}>
                        <span class="row-main"><span class="row-label">{num(z.tpm) ? num(z.tpm) : 'no'} TPM {z.twist}</span><span class="row-sub"><span class="cnt">{sizeText(z, idx)}</span>+{fmt.rate(tpmDelta(z))} twisting, {usedText(n)}</span></span>
                        <span class="row-value">{zr ? fmt.rate(zr.rate) : '—'}{trying(zr)}</span>
                        <span class="row-chevron"><Icon.next size={16} /></span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <Empty title={st.status.loading ? 'Loading…' : all.length ? 'No yarn matches' : 'No yarns yet'} text={all.length ? 'Try part of the name, such as 75D.' : 'Base yarns first; TPM yarns are made from a base yarn.'} action={<Button onClick={() => go('/yarn/new')}>Add yarn</Button>} />
      )}
    </Page>
  );
}

// ---------------- a yarn, to read ----------------
// The base rate over time, as steps: a rate holds until the next one.
function Spark({ rows }) {
  const p = rows.filter((r) => num(r.rate) !== null && /^\d{4}-/.test(String(r.effective_date || ''))).map((r) => ({ v: num(r.rate), t: Date.parse(String(r.effective_date).slice(0, 10)) })).reverse();
  if (p.length < 2) return null;
  const lo = Math.min(...p.map((z) => z.v)), hi = Math.max(...p.map((z) => z.v)), t0 = p[0].t, t1 = Math.max(Date.parse(today()), p[p.length - 1].t);
  const X = (t) => 6 + ((t - t0) / (t1 - t0 || 1)) * 288, Y = (v) => 52 - ((v - lo) / (hi - lo || 1)) * 40;
  let d = `M${X(p[0].t).toFixed(1)} ${Y(p[0].v).toFixed(1)}`;
  for (const z of p.slice(1)) d += `H${X(z.t).toFixed(1)}V${Y(z.v).toFixed(1)}`;
  d += `H${X(t1).toFixed(1)}`;
  return <svg class="spark" viewBox="0 0 300 64" role="img" aria-label={`Rate went from ${fmt.rate(p[0].v)} to ${fmt.rate(p[p.length - 1].v)}`}><path d={d} fill="none" stroke="currentColor" stroke-width="2.5" />{p.map((z) => <circle cx={X(z.t)} cy={Y(z.v)} r="3.5" fill="currentColor" />)}</svg>;
}

export function YarnPage({ id }) {
  const st = useStore();
  const idx = getIndex();
  const [busy, setBusy] = useState(false);
  const [allUses, setAllUses] = useState(false);
  const y = idx.yarnsById[id];
  const gone = !y && deleted.has(id);
  useEffect(() => { if (gone) replace('/yarns'); }, [gone]);
  if (gone) return <Page><NavBar title="Yarn" backLabel="Yarns" backTo="/yarns" /></Page>;
  if (!y) {
    return (
      <Page>
        <NavBar title="Yarn" backLabel="Yarns" backTo="/yarns" />
        <Empty title={st.status.loading ? 'Loading…' : 'Yarn not found'} text={st.status.loading ? '' : 'It may have been deleted.'} />
      </Page>
    );
  }
  const tpm = isTpm(y), base = tpm ? baseOf(y, idx) : y;
  const info = reviewInfo(idx);
  const r = rateReview(y, idx, info.now, info.days);
  const rate = yarnRate(y, idx);
  const history = base ? idx.ratesByYarn[base.id] || [] : [];
  const { uses, children } = yarnFabricUses(id, idx);
  const direct = new Set(uses.filter((u) => !u.via).map((u) => u.fabric.id)), through = new Set(uses.filter((u) => u.via).map((u) => u.fabric.id));
  const nAll = new Set([...direct, ...through]).size;
  const run = (fn, done) => async () => {
    setBusy(true);
    try {
      await fn();
      toast(done);
    } catch (e) {
      toast(e.message, 'error');
    }
    setBusy(false);
  };
  const same = base && r && r.needs && r.status !== 'future' && r.status !== 'norate';
  const shown = allUses ? uses : uses.slice(0, 12);
  return (
    <Page cls="k-narrow">
      <NavBar title={y.name} sub={tpm ? (base ? `Twisted from ${base.name}` : 'Base yarn not set') : [y.material, y.form].filter(Boolean).join(' ') || 'Base yarn'} backLabel="Yarns" backTo="/yarns"
        right={<><HelpButton screen="yarns" /><IconButton label="Edit" onClick={() => go(`/yarn/${id}/edit`)}><Icon.edit /></IconButton></>} />
      <div class="answer flat">
        <dl class="yf">
          {neText(y, idx) ? <div><dt>Count</dt><dd>{neText(y, idx)} Ne</dd></div> : null}
          <div><dt>Denier</dt><dd>{denText(y, idx) || 'not set'}</dd></div>
          {tpm ? <div><dt>TPM</dt><dd>{num(y.tpm) ? num(y.tpm) : 'not set'}</dd></div> : num(y.filaments) ? <div><dt>Filaments</dt><dd>{num(y.filaments)}</dd></div> : null}
          {tpm ? <div><dt>Twist</dt><dd>{y.twist || '—'}</dd></div> : y.lustre ? <div><dt>Lustre</dt><dd>{y.lustre}</dd></div> : null}
        </dl>
        <p>Rate in use, ₹ a kg{rate && rate.temp ? ' (trying, not saved)' : ''}</p>
        <div class="hero"><b>{rate ? fmt.rate(rate.rate) : '—'}</b><span>{!rate ? (tpm ? 'the base yarn has no rate yet' : 'no rate yet') : tpm ? `${fmt.rate(rate.baseRate)} base + ${fmt.rate(rate.delta)} twisting` : rate.temp ? `master ${rate.masterRate === null ? 'not set' : fmt.rate(rate.masterRate)}` : rate.date ? `since ${fmt.date(rate.date)}` : 'no date'}</span></div>
        {tpm ? null : <Spark rows={history} />}
        {base ? (
          <div class="da">
            {same && canReview() ? <button type="button" class="btn ghost" disabled={busy} onClick={run(() => confirmRate(base.id), 'Rate checked')}>Same rate</button> : null}
            <button type="button" class="btn lime" onClick={() => openFix({ kind: 'rate', id: base.id })}>{tpm ? 'New base rate' : 'New rate'}</button>
          </div>
        ) : null}
      </div>
      <Fixes items={r && r.needs ? [{ t: `${tpm ? `The rate of ${base.name}` : 'This rate'} ${r.status === 'future' ? 'is dated after today' : r.status === 'nodate' ? 'has no date' : `was ${reviewText(r)}`}`, ...(r.status === 'future' ? { a: 'Edit', run: () => go(`/yarn/${base.id}/edit`) } : {}) }] : []} />
      {!tpm ? (
        <Section header="Rate history" footer={history.length ? 'The latest rate is the one in use. Delete one from Edit.' : null}>
          {history.map((h, i) => (
            <Row label={`${fmt.rate(num(h.rate))} / kg`} sub={<>{fmt.day(h.effective_date) ? `from ${fmt.day(h.effective_date)}` : 'no date'}{h.reviewed_on ? `, checked ${fmt.day(h.reviewed_on)}${h.reviewed_by ? ` by ${h.reviewed_by}` : ''}` : ''}</>} value={i === 0 ? 'in use' : undefined}>
              {h.reviewed_on ? <Link disabled={busy} onClick={async () => {
                if (!(await askConfirm({ title: 'Remove this check?', text: `The rate counts from ${fmt.date(h.effective_date) || 'no date'} again, so it may need checking at once.`, yes: 'Remove check' }))) return;
                await run(() => setRateCheck(h.id, ''), 'Check removed')();
              }}>Remove check</Link> : null}
            </Row>
          ))}
          {!history.length ? <Row label="No rate yet" sub="Fabrics using it can't be costed until it has one." /> : null}
        </Section>
      ) : null}
      {!tpm && children.length ? (
        <Section header="TPM yarns made from it">
          {children.map((c) => <Row label={`${num(c.tpm) ? num(c.tpm) : 'no'} TPM ${c.twist || ''}`} sub={`+${fmt.rate(tpmDelta(c))} twisting, ${usedText(new Set(uses.filter((u) => u.via && u.via.id === c.id).map((u) => u.fabric.id)).size)}`} value={fmt.rate((yarnRate(c, idx) || { rate: null }).rate)} chevron onClick={() => go(`/yarn/${c.id}`)} />)}
        </Section>
      ) : null}
      {tpm ? <TpmProduction yarn={y} idx={idx} /> : null}
      <Section header={nAll ? `Used in ${usedText(nAll)}` : 'Not used in any fabric'} footer={direct.size && through.size ? `${usedText(direct.size)} directly, ${through.size} through its TPM yarns.` : null}>
        {shown.map((u) => {
          const c = fabricCalc(u.fabric, idx);
          return (
            <button type="button" class="row frow" onClick={() => go(`/fabric/${u.fabric.id}`)}>
              <Swatch fabric={u.fabric} ends={c.totalEnds} size={36} photo={coverOf(u.fabric.id, idx)} />
              <span class="row-main"><span class="row-label f-name">{u.fabric.name}</span><span class="row-sub">{sideText(u.sides)}{u.via ? `, through ${num(u.via.tpm) ? `${num(u.via.tpm)} TPM ${u.via.twist || ''}` : u.via.name}` : ''} · {metaOf(u.fabric, c)}</span></span>
              <span class="row-value f-val">{fp(c.realisationNetPerPick)}</span>
            </button>
          );
        })}
        {uses.length > shown.length ? <button type="button" class="add-row" onClick={() => setAllUses(true)}>Show all {uses.length}</button> : null}
        {!uses.length ? <Row label="No fabric uses it" sub={children.length ? 'Not directly, nor through its TPM yarns.' : undefined} /> : null}
      </Section>
      <History row={y} added what="yarn" />
    </Page>
  );
}

// ---------------- add and edit ----------------
const blankYarn = (kind) => ({ name: '', kind, base_yarn_id: '', material: '', form: '', count: '', count_unit: 'D', filaments: '', lustre: '', tpm: '', twist: 'S/Z', tpm_delta: String(DEFAULT_TPM_DELTA), notes: '' });

export function YarnEdit({ id, query }) {
  const st = useStore();
  const existing = id && id !== 'new' ? getIndex().yarnsById[id] : null;
  if (id && id !== 'new' && !existing) {
    return (
      <Page>
        <NavBar title="Yarn" backLabel="Yarns" backTo="/yarns" />
        <Empty title={st.status.loading ? 'Loading…' : 'Yarn not found'} />
      </Page>
    );
  }
  return <YarnEditForm key={`${id || 'new'}${query.kind || ''}`} id={id} query={query} />;
}

function YarnEditForm({ id, query }) {
  useStore();
  const idx = getIndex();
  const existing = id && id !== 'new' ? idx.yarnsById[id] : null;
  // 1.47.0: "Open" on a "Not saved" banner: the edits the Sheet refused, read once
  const draft = useMemo(() => (existing ? takeDraft('yarn', id) : null), []);
  const [y, setY] = useState(() => {
    if (draft) return { ...draft.y };
    const start = { ...blankYarn(query.kind === 'tpm' ? 'tpm' : 'base'), ...(existing || {}) };
    if (num(start.tpm_delta) === null) start.tpm_delta = String(DEFAULT_TPM_DELTA);
    return start;
  });
  const current = existing && !isTpm(existing) ? yarnRate(existing, { ...idx, tempRates: {} }) : null;
  const tempNow = existing && !isTpm(existing) ? tempRateOf(idx, existing.id) : null;
  const tempDeltaNow = existing && isTpm(existing) ? tempDeltaOf(idx, existing.id) : null;
  const [rate, setRate] = useState(draft ? draft.rate : current ? String(current.rate) : '');
  const [rateDate, setRateDate] = useState(draft ? draft.rateDate : today());
  const [busy, setBusy] = useState(false);
  // Cancel, Back or the back gesture asks before throwing away changes
  const startSnap = useRef(null);
  const snap = JSON.stringify([y, rate, rateDate]);
  if (startSnap.current === null) startSnap.current = draft ? '' : snap;
  const allowLeave = useLeaveGuard(snap !== startSnap.current, busy);
  const up = (k) => (v) => setY((x) => ({ ...x, [k]: v }));
  if (id && id !== 'new' && !existing) {
    return (
      <Page>
        <NavBar title="Yarn" backLabel="Yarns" backTo="/yarns" />
        <Empty title="Yarn not found" />
      </Page>
    );
  }
  const tpm = y.kind === 'tpm';
  const base = tpm ? idx.yarnsById[y.base_yarn_id] : null;
  const baseDenier = base ? yarnDenier(base, idx) : null;
  const baseRate = base ? yarnRate(base, idx) : null;
  const history = existing ? idx.ratesByYarn[existing.id] || [] : [];
  const usage = existing ? yarnUsage(existing.id) : { fabrics: 0, tpmChildren: 0 };
  const baseOptions = Object.values(idx.yarnsById).filter((x) => !isTpm(x)).sort((a, b) => String(a.name).localeCompare(String(b.name))).map((x) => ({ value: x.id, label: x.name }));
  const rateChanged = !tpm && rate !== '' && (!current || num(rate) !== current.rate);
  const delta = num(y.tpm_delta) ?? DEFAULT_TPM_DELTA;
  // 1.45.0: a TPM yarn's name is built from its base yarn, TPM and twist
  const builtName = tpm && num(y.tpm) > 0 ? tpmYarnName(base ? base.name : '', y.tpm, y.twist || 'S/Z') : '';

  async function removeRates(rows) {
    const named = (r) => `${fmt.rate(num(r.rate))} ${fmt.date(r.effective_date) ? `from ${fmt.date(r.effective_date)}` : 'with no date'}`;
    const list = rows.map(named).join(', ');
    const left = history.filter((h) => !rows.includes(h));
    const after = rows.includes(history[0])
      ? left.length
        ? ` ${named(left[0])} will apply instead.`
        : tpm
          ? ''
          : ' This yarn will have no rate.'
      : '';
    if (!(await askConfirm({ title: `Delete ${list}?`, text: after.trim() || 'It is removed for everyone.', yes: rows.length === 1 ? 'Delete rate' : `Delete ${rows.length} rates`, danger: true }))) return;
    setBusy(true);
    try {
      await deleteRates(rows.map((r) => r.id));
      if (!tpm && rows.includes(history[0])) {
        // the rate box shows the rate now in use; that is saved already, so it is not a change to ask about on leaving
        const now = left.length ? String(num(left[0].rate)) : '';
        if (startSnap.current) { const s = JSON.parse(startSnap.current); startSnap.current = JSON.stringify([s[0], now, s[2]]); }
        setRate(now);
      }
    } catch (e) {
      toast(e.message, 'error');
    }
    setBusy(false);
  }

  async function save() {
    if (!tpm && !String(y.name || '').trim()) {
      toast('Add a name first', 'error');
      return;
    }
    if (tpm && !y.base_yarn_id) {
      toast('Choose the base yarn', 'error');
      return;
    }
    if (tpm && !(num(y.tpm) > 0)) {
      toast('Type the TPM', 'error');
      return;
    }
    if (String(y.count ?? '').trim() !== '' && String(y.count) !== String((existing || {}).count ?? '') && (num(y.count) === null || num(y.count) < 0)) {
      toast('Count must be a number', 'error');
      return;
    }
    if (rateChanged && !(num(rate) > 0)) {
      toast('Rate must be a number above zero', 'error');
      return;
    }
    if (!tpm && rateChanged && rateDate > today()) {
      toast("A yarn rate can't be dated after today.", 'error');
      return;
    }
    if (tpm && String(y.tpm_delta ?? '').trim() !== '' && String(y.tpm_delta) !== String((existing || {}).tpm_delta ?? '') && num(y.tpm_delta) === null) {
      toast('Delta must be a number', 'error');
      return;
    }
    setBusy(true);
    try {
      const row = { ...y, name: tpm ? builtName : y.name.trim() };
      if (!tpm) {
        row.base_yarn_id = '';
        row.tpm = '';
        row.twist = '';
        row.tpm_delta = '';
      } else {
        row.tpm_delta = delta;
      }
      const yid = await saveYarn(row, rateChanged ? num(rate) : null, rateDate, { draft: { y, rate, rateDate } });
      if (!allowLeave()) return;
      if (existing) back(`/yarn/${yid}`);
      else replace(`/yarn/${yid}`);
    } catch (e) {
      toast(e.message, 'error');
    }
    setBusy(false);
  }

  const rateNow = tpm ? (baseRate ? baseRate.rate + delta : null) : num(rate);
  const shownDenier = yarnDenier({ ...y, kind: tpm ? 'tpm' : 'base' }, idx);
  const need = [!tpm && !String(y.name || '').trim() ? 'name' : null, tpm && !y.base_yarn_id ? 'base yarn' : null, tpm && !(num(y.tpm) > 0) ? 'TPM' : null].filter(Boolean);
  return (
    <Page form cls="k-edit">
      <NavBar
        title={existing ? `Edit ${existing.name}` : 'New yarn'}
        left={<TextButton onClick={() => back(existing ? `/yarn/${id}` : '/yarns')}>Cancel</TextButton>}
        right={<><HelpButton screen="edit-yarn" /><button type="button" class="btn sm" onClick={save} disabled={busy} title="Save (Ctrl+S)">{busy ? 'Saving…' : 'Save'}</button></>}
      />
      {!existing ? <div class="mt8"><Segmented label="Yarn kind" options={[{ value: 'base', label: 'Base yarn' }, { value: 'tpm', label: 'TPM yarn' }]} value={y.kind} onChange={(k) => setY({ ...y, kind: k })} /></div> : null}
      <section class="section">
        <h2>{tpm ? 'TPM yarn' : 'Base yarn'}</h2>
        <div class="card pad">
          {tpm ? (
            <>
              <Fd col label="Twisted from"><SearchPicker label="Base yarn" title="Choose the base yarn" placeholder="Choose a base yarn" searchHint="Search base yarns" value={y.base_yarn_id} options={baseOptions} onChange={up('base_yarn_id')} /></Fd>
              <Fd label="TPM"><Box label="TPM" whole value={y.tpm} ph="0" onInput={up('tpm')} /></Fd>
              <Fd label="Twist"><Segmented label="Twist direction" options={['S', 'Z', 'S/Z']} value={y.twist || 'S/Z'} onChange={up('twist')} /></Fd>
              <p class="note">{builtName ? <>Its name will be <b class="tpm-name" data-testid="tpm-name">{builtName}</b>.</> : <>The app builds the name from the base yarn, TPM and twist. <span data-testid="tpm-name">—</span></>}</p>
            </>
          ) : (
            <>
              <Fd col label="Name" hint={usage.tpmChildren ? 'TPM yarns made from it are renamed too' : null}><Box text label="Name" value={y.name} ph="e.g. 75D Polyester FDY" onInput={up('name')} /></Fd>
              <Fd label="Material"><Box text label="Material" value={y.material} ph="Polyester" onInput={up('material')} /></Fd>
              <Fd label="Form"><Box text label="Form" value={y.form} ph="FDY, DTY, spun" onInput={up('form')} /></Fd>
            </>
          )}
        </div>
      </section>
      <section class="section">
        <h2>Count</h2>
        <div class="card pad">
          <Fd label="Count" hint={tpm ? 'blank uses the base yarn’s' : null}><div class="pair"><Box label="Count" value={y.count} ph={tpm && baseDenier ? fmt.n(baseDenier, 0) : '0'} onInput={up('count')} /><Segmented label="Count unit" options={[{ value: 'D', label: 'D' }, { value: 'Ne', label: 'Ne' }]} value={y.count_unit || 'D'} onChange={up('count_unit')} /></div></Fd>
          {tpm ? null : (
            <>
              <Fd label="Filaments"><Box label="Filaments" whole value={y.filaments} ph="optional" onInput={up('filaments')} /></Fd>
              <Fd label="Lustre"><Box text label="Lustre" value={y.lustre} ph="SD, BR, FD" onInput={up('lustre')} /></Fd>
            </>
          )}
        </div>
      </section>
      <section class="section">
        <h2>Rate</h2>
        <div class="card pad">
          {tpm ? (
            <Fd label="Twisting delta" hint="added to the base rate"><Box label="Delta" value={y.tpm_delta} pre="₹" post="/kg" ph={String(DEFAULT_TPM_DELTA)} onInput={up('tpm_delta')} /></Fd>
          ) : (
            <>
              <Fd label="Rate" hint={current ? `now ${fmt.rate(current.rate)}` : 'optional'}><Box label="Rate" value={rate} pre="₹" post="/kg" ph="0" onInput={setRate} /></Fd>
              {rateChanged ? <Fd label="Rate from"><Box date label="Rate from" value={rateDate} max={today()} onInput={setRateDate} /></Fd> : null}
            </>
          )}
          {tempNow !== null || tempDeltaNow !== null ? <p class="note warnt">A tried figure of {fmt.rate(tempNow !== null ? tempNow : tempDeltaNow)} is on for this yarn on this device. It is not saved here.</p> : null}
        </div>
      </section>
      {history.length ? (
        <section class="section">
          <h2>{tpm ? 'Old TPM rates (not used)' : 'Rate history'}</h2>
          <List>
            {history.map((r, i) => (
              <Row label={`${fmt.rate(num(r.rate))} / kg`} sub={`${fmt.day(r.effective_date) ? `From ${fmt.day(r.effective_date)}` : 'No date'}${i === 0 && !tpm ? ', in use' : ''}`} value={<IconButton label={`Delete rate from ${String(r.effective_date || '').slice(0, 10)}`} disabled={busy} onClick={() => removeRates([r])}><span class="bad"><Icon.trash size={20} /></span></IconButton>} />
            ))}
            {history.length > 1 && !tpm ? <button type="button" class="add-row danger" disabled={busy} onClick={() => removeRates(history.slice(1))}><Icon.trash size={18} />Delete older rates</button> : null}
          </List>
          <p class="note">{tpm ? 'Entered before rates moved to base rate plus delta. They are no longer used and can be deleted.' : 'The latest rate is the one in use. Delete it and the next older rate applies.'}</p>
        </section>
      ) : null}
      {existing ? (
        <div class="actions">
          <Button kind="danger" disabled={!!(usage.fabrics || usage.tpmChildren)} onClick={async () => {
            if (!(await askConfirm({ title: `Delete ${existing.name}?`, text: canChat() ? 'Its rate history and TFO speeds go too, for everyone. The owner can restore it from Settings → Chatbot → Recently deleted for 30 days.' : 'Its rate history goes too, for everyone.', yes: `Delete ${existing.name}`, danger: true }))) return;
            try {
              await deleteYarn(existing.id);
              deleted.add(existing.id);
              if (allowLeave()) back('/yarns');
            } catch (e) {
              toast(e.message, 'error');
            }
          }}><Icon.trash size={20} /> Delete yarn</Button>
          {usage.fabrics || usage.tpmChildren ? <p class="note top0">A yarn in use cannot be deleted. Remove it from its fabrics or TPM yarns first.</p> : null}
        </div>
      ) : null}
      <Dock>
        <div class="dk">
          <div><small>Rate a kg</small><b>{rateNow === null ? '—' : fmt.rate(rateNow)}</b></div>
          <div><small>Denier</small><b>{shownDenier ? fmt.n(shownDenier, denDp(shownDenier)) : '—'}</b></div>
          {tpm ? <div><small>Base + twisting</small><b>{baseRate ? `${fmt.rate(baseRate.rate)} + ${fmt.rate(delta)}` : '—'}</b></div> : null}
          {existing ? <div><small>Used in</small><b>{usedText(new Set(yarnFabricUses(id, idx).uses.map((u) => u.fabric.id)).size)}</b></div> : null}
        </div>
        {need.length ? <p>Still needed: {need.join(', ')}</p> : null}
      </Dock>
    </Page>
  );
}

const sideText = (sides) => (sides.has('warp') && sides.has('weft') ? 'Warp and weft' : sides.has('warp') ? 'Warp' : 'Weft');

// Fabrics that use a yarn. Direct lines first; for a base yarn also the fabrics that use one of its TPM yarns,
// each with the TPM yarn it goes through (via). One entry per fabric and route, sorted by fabric name.
export function yarnFabricUses(yarnId, idx) {
  const routes = [{ id: yarnId, via: null }];
  const children = Object.values(idx.yarnsById)
    .filter((y) => y.base_yarn_id === yarnId && isTpm(y))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  for (const c of children) routes.push({ id: c.id, via: c });
  const out = [];
  for (const r of routes) {
    const byFabric = new Map();
    for (const l of idx.tables.FabricYarns || []) {
      if (l.yarn_id !== r.id || !idx.fabricsById[l.fabric_id]) continue;
      if (!byFabric.has(l.fabric_id)) byFabric.set(l.fabric_id, new Set());
      byFabric.get(l.fabric_id).add(l.side);
    }
    const list = [...byFabric].map(([fid, sides]) => ({ fabric: idx.fabricsById[fid], sides, via: r.via }));
    list.sort((a, b) => String(a.fabric.name).localeCompare(String(b.fabric.name)));
    out.push(...list);
  }
  return { uses: out, children };
}

// TPM yarn page: what one spindle and one machine make per day of this yarn, at every unit and TFO type where the
// yarn has a TFO speed. Same formula as the spindle requirement (calc.tfoOutput): RPM as stored (already ×2),
// efficiency from the speed, else its TFO type, else the unit default. A machine = 2 sides × spindles per side.
export function tpmProductionRows(yarn, idx) {
  const denier = yarnDenier(yarn, idx);
  const out = [];
  const units = Object.values(idx.unitsById).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  for (const unit of units) {
    const speeds = (idx.speedsByUnit[unit.id] || []).filter((s) => s.yarn_id === yarn.id);
    const types = idx.tfoTypesByUnit[unit.id] || [];
    if (!speeds.length) {
      // a unit with a TFO division but no speed for this yarn: listed, blank
      if (truthy(unit.has_tfo) && types.length) out.push({ unit, rows: [], none: true, noTfo: false });
      continue;
    }
    const rows = [];
    for (const type of types) {
      const sp = speeds.find((s) => s.tfo_type_id === type.id) || null;
      if (!sp) {
        rows.push({ type, speed: null, reason: 'No speed set' });
        continue;
      }
      const eff = tfoEff(sp, type, unit);
      const q = tfoOutput(sp.rpm, yarn.tpm, eff, denier);
      const perSide = spindlesPerSide(type);
      const machine = q !== null ? q * perSide * SIDES_PER_MACHINE : null;
      rows.push({ type, speed: sp, rpm: num(sp.rpm), eff, perSpindle: q, perMachine: machine, spindles: perSide * SIDES_PER_MACHINE, machines: num(type.machines),
        reason: q !== null ? null : !num(yarn.tpm) ? 'Set the TPM' : !denier ? 'Set the count' : eff === null ? 'Set the TFO efficiency' : 'Set the RPM' });
    }
    out.push({ unit, rows, noTfo: !truthy(unit.has_tfo) });
  }
  return out;
}

function TpmProduction({ yarn, idx }) {
  const list = tpmProductionRows(yarn, idx);
  return (
    <>
      {list.map(({ unit, rows, noTfo, none }) => (
        <Section header={`TFO speeds, ${unit.name}`} footer="kg a day at each TFO speed and efficiency. A machine is 2 sides.">
          {noTfo ? <Row label="TFO division switched off on this unit" /> : none ? <Row label="No speed set yet" sub="Spindle figures need one." value={<FixLink fix={speedFix(unit.id, yarn.id, ((idx.tfoTypesByUnit[unit.id] || [])[0] || {}).id)}>Set speed</FixLink>} /> : null}
          {rows.map((r) => (
            <Row
              label={r.type.name}
              sub={r.speed ? `${r.rpm !== null ? `${fmt.int(r.rpm)} RPM` : 'no RPM'}, ${r.eff !== null ? `${fmt.n(r.eff, 0)}%` : 'no efficiency'}, ${r.machines ? `${fmt.int(r.machines)} machines of ` : ''}${fmt.int(r.spindles)} spindles` : 'no speed set'}
              value={r.perSpindle !== null && r.perSpindle !== undefined ? `${fmt.n(r.perMachine / SIDES_PER_MACHINE, 1)} kg a side` : <FixLink fix={speedFix(unit.id, yarn.id, r.type.id)}>{r.speed ? r.reason : 'Set speed'}</FixLink>}
              valueSub={r.perSpindle !== null && r.perSpindle !== undefined ? `${fmt.n(r.perSpindle, 3)} a spindle, ${fmt.n(r.perMachine, 1)} a machine` : undefined}
            />
          ))}
        </Section>
      ))}
      {!list.length ? <Section header="TFO speeds"><Row label="No unit has a TFO division yet" /></Section> : null}
    </>
  );
}
