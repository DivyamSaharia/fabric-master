// Adding and editing a fabric (1.49.0): the fields asked every time are in view, the ones used now and then sit under
// "More details" of their own section, and the green bar shows the result as you type.
import { useMemo, useRef, useState } from 'preact/hooks';
import { baseFabric, buildIndex, fabricCalc, fabricLabel, fmt, loomRealisationForUnit, num } from '../calc.js';
import { beamSlots, slotLabelIn } from '../machines.js';
import { unitsOf, yarnOptions } from '../describe.js';
import { canWarpJob, getIndex, getState, saveFabric, takeDraft, toast, useStore } from '../store.js';
import { back, replace, useLeaveGuard } from '../router.js';
import { local } from '../storage.js';
import { parseReed, reedMismatch, reedsOf, textToReeds } from '../reeds.js';
import { scrollToEl } from '../scroller.js';
import { Chip, Dock, Empty, Icon, IconButton, Link, NavBar, Page, SearchPicker, Segmented, TextButton } from '../ui.jsx';
import { Box, Fd, More, fp, fr } from '../parts.jsx';
import { HelpButton } from './guide.jsx';
import { WarpJobFields, editorJobPreview, editorJobStart, editorJobToSave, readyJob, warpYarnOn } from './warpJob.jsx';

const WEAVES = ['Plain', 'Cam', 'Dobby'];
const JUMPS = [['s-name', 'Name'], ['s-yarn', 'Yarns'], ['s-size', 'Size'], ['s-price', 'Price'], ['s-loom', 'Loom']];

// Today in India, yyyy-mm-dd.
export const todayIst = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const blankFabric = () => ({ name: '', weave: 'Plain', design_note: '', end_use: '', reed: '', ppi: '', reed_space_in: '', greige_width_in: '', warp_shortage_pct: '', weft_shortage_pct: '', price: '', sale_date: '', vatav_pct: '', finish: 'Greige', rfd_shortage_pct: '', processing_charge: '', brokering_pct: '', transport_charge: '', loom_rpm: '', loom_rpm_dp: '', loom_eff_pct: '', notes: '' });

// copy: opened by Duplicate, so Save goes on to the copy, not back to the fabric it was made from (1.49.2)
export function FabricEdit({ id, focus, copy }) {
  const st = useStore();
  const existing = id ? getIndex().fabricsById[id] : null;
  if (id && !existing) {
    return (
      <Page>
        <NavBar title="Edit fabric" backLabel="Back" backTo="/fabrics" />
        <Empty title={st.status.loading ? 'Loading…' : 'Fabric not found'} />
      </Page>
    );
  }
  return <FabricEditForm key={id || 'new'} id={id} focus={focus} copy={copy} />;
}

// The first box holding something that is not a number of zero or more, by its label on screen, or null. A box left as it
// opened is not asked about, so an old entry never stops an edit elsewhere.
export function badBox(f, lines, beams, was = {}) {
  const bad = (v) => { const t = String(v ?? '').trim().replace(/,/g, '').replace(/\s*%$/, ''); return t !== '' && !/^(\d+\.?\d*|\.\d+)$/.test(t); };
  const rfd = f.finish === 'RFD';
  const boxes = [['Pick', 'ppi'], ['Reed space', 'reed_space_in'], ['Warp shortage', 'warp_shortage_pct'], ['Weft shortage', 'weft_shortage_pct'], ['Sale rate', 'price'], ['VATAV', 'vatav_pct'],
    ...(rfd ? [['RFD shortage', 'rfd_shortage_pct'], ['Processing charge', 'processing_charge'], ['Transportation', 'transport_charge'], ['Brokering', 'brokering_pct']] : []),
    ['RPM on 190 cm', 'loom_rpm'], ['RPM on 280 cm', 'loom_rpm_dp']];
  const hit = boxes.find(([, k]) => bad(f[k]) && String(f[k]) !== String((was.f || {})[k] ?? ''));
  if (hit) return hit[0];
  const old = (l) => (was.lines || []).find((x) => x.id && x.id === l.id) || {};
  for (const l of lines.filter((x) => x.yarn_id)) {
    if (l.side === 'warp' && bad(l.ends) && String(l.ends) !== String(old(l).ends ?? '')) return 'Ends';
    if (l.side === 'weft' && bad(l.parts) && String(l.parts) !== String(old(l).parts ?? '')) return 'Pick share';
  }
  return Object.values(beams).some(bad) ? 'Beam length' : null;
}

// focus (1.39.0): 'rpm' or 'rpm_dp' from a "Set … RPM" link opens the form on that Loom RPM box.
export const RPM_FIELD_LABEL = { rpm: 'Loom RPM (single panna)', rpm_dp: 'Loom RPM (double panna)' };
function FabricEditForm({ id, focus, copy }) {
  const st = useStore();
  const idx = getIndex();
  const existing = id ? idx.fabricsById[id] : null;
  // "Open in the full editor" from the Chatbot (1.37.0, V6): the card's values, read once
  const prefill = useMemo(() => { if (existing) return null; const p = local.get('fm.chat.prefill.v1', null); if (p) local.remove('fm.chat.prefill.v1'); return p && p.fabric ? p : null; }, []);
  // 1.47.0: "Open" on a "Not saved" banner: the editor opens with the edits the Sheet refused, read once
  const draft = useMemo(() => (existing ? takeDraft('fabric', id) : null), []);
  const [f, setF] = useState(() => (draft ? { ...draft.f } : { ...blankFabric(), ...baseFabric(existing || {}), ...(prefill ? prefill.fabric : {}) }));
  const [lines, setLines] = useState(() => (draft ? draft.lines.map((l) => ({ ...l })) : existing ? (idx.linesByFabric[id] || []).map((l) => ({ ...l })) : prefill && prefill.lines && prefill.lines.length ? prefill.lines : [{ side: 'warp', yarn_id: '', ends: '' }, { side: 'weft', yarn_id: '', parts: 1, pattern: '' }]));
  const [unitIds, setUnitIds] = useState(() => (draft ? draft.unitIds.slice() : existing ? unitsOf(id, idx).map((u) => u.id) : prefill && prefill.units ? prefill.units : []));
  // Reeds (1.43.0): the list opens filled from the fabric's rows, else from its reed text, so the person saving sees it.
  const reedStart = useMemo(() => {
    if (existing) return reedsOf(id, idx).map((r) => ({ id: r.id, reed_count: String(r.reed_count), ends_per_dent: r.ends_per_dent, is_default: r.is_default }));
    const t = prefill && prefill.fabric ? prefill.fabric.reed : '';
    return (textToReeds(t, []) || []).map((r) => ({ id: null, reed_count: String(r.reed_count), ends_per_dent: r.ends_per_dent, is_default: true }));
  }, []);
  const [reeds, setReeds] = useState(() => (draft ? draft.reeds.map((r) => ({ ...r })) : reedStart.length || focus !== 'reed' ? reedStart : [{ id: null, reed_count: '', ends_per_dent: '', is_default: true }]));
  // a reed text that is not a reed count, on a fabric without reed rows: kept as written until a reed is added
  const mismatch = existing ? reedMismatch(id, idx) : null;
  const unreadReed = existing && !reedStart.length && String(existing.reed ?? '').trim() !== '' && !parseReed(existing.reed) ? String(existing.reed).trim() : '';
  // Beam length typed per slot (unit + make + width), keyed by the slot's first loom group.
  const [beams, setBeams] = useState(() => {
    if (draft) return { ...draft.beams };
    const m = {};
    for (const b of existing ? idx.beamsByFabric[id] || [] : []) if (num(b.beam_length_m) !== null) m[b.loom_group_id] = String(b.beam_length_m);
    return m;
  });
  // outside warping charge (1.48.0): opens on the charge in use; a changed one is saved as a new dated row
  const jobStart = useMemo(() => editorJobStart(existing ? id : null, idx), []);
  const [job, setJob] = useState(() => (draft && draft.job ? { ...draft.job } : prefill && prefill.warpJob ? { basis: prefill.warpJob.basis, rate: String(prefill.warpJob.rate), date: prefill.warpJob.date } : jobStart));
  const slots = beamSlots(f.weave, unitIds, idx);
  const slotValue = (slot) => {
    const g = slot.groupIds.find((x) => beams[x] !== undefined && beams[x] !== '');
    return g ? beams[g] : '';
  };
  const [busy, setBusy] = useState(false);
  const up = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  // Sale date follows the selling price: a changed price dates the sale today, unless the date was set by hand.
  const [saleTouched, setSaleTouched] = useState(false);
  const origPrice = existing ? num(existing.price) : null;
  const origSale = existing ? String(existing.sale_date || '').slice(0, 10) : '';
  const setPrice = (v) => setF((x) => ({ ...x, price: v, sale_date: saleTouched ? x.sale_date : num(v) !== null && num(v) !== origPrice ? todayIst() : origSale }));
  const saleAuto = !saleTouched && num(f.price) !== null && num(f.price) !== origPrice && f.sale_date === todayIst();

  const tempId = existing ? existing.id : '__new__';
  const [preview, wj] = useMemo(() => {
    const t = getState().tables;
    const fab = { ...f, id: tempId };
    const ls = lines.filter((l) => l.yarn_id).map((l, i) => ({ ...l, id: l.id || `tmp${i}`, fabric_id: tempId, sort: i }));
    const tIdx = buildIndex({ ...t, Fabrics: [...(t.Fabrics || []).filter((x) => x.id !== tempId), fab], FabricYarns: [...(t.FabricYarns || []).filter((x) => x.fabric_id !== tempId), ...ls] }, getState().tempRates);
    // a ready warp rate becomes its per kg charge on the warp yarn's rate of the charge's date
    const resolved = readyJob(job, jobStart, job.way === 'ready' ? warpYarnOn(fab, tIdx, job.date || todayIst()) : null);
    return [fabricCalc(fab, { ...tIdx, tryWarpJobs: { [tempId]: editorJobPreview(resolved) } }), resolved];
  }, [f, lines, job, st.tables, st.tempRates]);
  // Cancel, Back or the back gesture asks before throwing away changes
  const startSnap = useRef(null);
  const snap = JSON.stringify([f, lines, unitIds, beams, reeds, job]);
  // edits brought back from a refused save count as unsaved changes, so leaving asks first
  if (startSnap.current === null) startSnap.current = draft ? '' : snap;
  const allowLeave = useLeaveGuard(snap !== startSnap.current, busy, copy && existing ? `The copy itself stays in the list, as ${existing.name}.` : undefined);

  if (id && !existing) {
    return (
      <Page>
        <NavBar title="Edit fabric" backLabel="Back" backTo="/fabrics" />
        <Empty title="Fabric not found" />
      </Page>
    );
  }

  const opts = yarnOptions(idx);
  const setLine = (i, patch) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const removeLine = (i) => setLines((ls) => ls.filter((_, j) => j !== i));
  const addLine = (side) => setLines((ls) => [...ls, side === 'warp' ? { side, yarn_id: '', ends: '' } : { side, yarn_id: '', parts: 1, pattern: '' }]);

  async function save() {
    if (!String(f.name || '').trim()) {
      toast('Add a quality name first', 'error');
      return;
    }
    const wrong = badBox(f, lines, beams, existing ? { f: existing, lines: idx.linesByFabric[id] } : {});
    if (wrong) {
      toast(`${wrong} must be a number, zero or more`, 'error');
      return;
    }
    setBusy(true);
    try {
      const warpJob = editorJobToSave(wj, jobStart, existing ? id : null, getIndex());
      const clean = lines.filter((l) => l.yarn_id);
      // the list as it opened, on a fabric whose Sheet text disagrees with its rows: rows and Sheet text are left alone, so
      // the amber line on the fabric page still asks which one to keep (nothing settled silently, design section 4)
      const untouched = JSON.stringify(reeds) === JSON.stringify(reedStart);
      const keepAsIs = (unreadReed && !reeds.length) || (untouched && mismatch);
      const reedList = keepAsIs ? undefined : reeds.map((r) => ({ id: r.id || null, reed_count: String(r.reed_count ?? '').trim(), ends_per_dent: String(r.ends_per_dent ?? '').trim(), is_default: !!r.is_default }));
      const fid = await saveFabric({ ...f, name: f.name.trim() }, clean, unitIds, slots.flatMap((slot) => slot.groupIds.map((loom_group_id) => ({ loom_group_id, beam_length_m: slotValue(slot) }))), reedList, { warpJob, draft: { f, lines, unitIds, beams, reeds, job } });
      if (!allowLeave()) return;
      if (existing && !copy) back(`/fabric/${fid}`);
      else replace(`/fabric/${fid}`);
    } catch (e) {
      toast(e.message, 'error');
    }
    setBusy(false);
  }

  const rfd = f.finish === 'RFD';
  const units = Object.values(idx.unitsById).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const loom = unitIds.map((u) => idx.unitsById[u]).filter(Boolean).flatMap((u) => loomRealisationForUnit(preview, { ...f, id: tempId }, u, idx)).find((l) => l.value !== null) || null;
  const lineBlock = (side) => {
    const own = lines.filter((l) => l.side === side);
    return lines.map((l, i) => {
      if (l.side !== side) return null;
      const pos = own.filter((x) => x.yarn_id).indexOf(l);
      const out = pos >= 0 ? preview[side][pos] : null;
      return (
        <div class="yblock">
          <div class="yline">
            <SearchPicker value={l.yarn_id} onChange={(v) => setLine(i, { yarn_id: v })} options={opts} label={`${side} yarn`} placeholder={`Choose ${side} yarn`} title={`Choose ${side} yarn`} searchHint="Search yarns, e.g. 75D or TPM 2000" />
            {side === 'warp'
              ? <Box label="Ends" value={l.ends} post="ends" ph="0" whole onInput={(v) => setLine(i, { ends: v })} />
              : <Box label="Pick share" value={l.parts} post="share" ph="1" onInput={(v) => setLine(i, { parts: v })} />}
            {own.length > 1 ? <IconButton label={`Remove ${side} yarn`} onClick={() => removeLine(i)}><Icon.x size={18} /></IconButton> : null}
          </div>
          {out && out.gpm !== null ? <p class="yout">{fmt.n(out.gpm, 1)} g a metre{out.costPerM !== null ? `, ${fr(out.costPerM)}` : ', no rate'}</p> : null}
        </div>
      );
    });
  };
  const box = (label, k, { hint, ...p } = {}) => <Fd label={label} hint={hint}><Box label={label} value={f[k]} onInput={up(k)} {...p} /></Fd>;
  // the reed in view is the default one; the others, and ends per dent, are under More details
  const main = reeds.find((r) => r.is_default) || reeds[0] || null;
  const setReed = (v) => setReeds((rs) => {
    if (!main) return v.trim() ? [{ id: null, reed_count: v, ends_per_dent: '', is_default: true }] : rs;
    if (!v.trim() && rs.length === 1 && !String(main.ends_per_dent || '').trim()) return [];
    return rs.map((r) => (r === main ? { ...r, reed_count: v } : r));
  });
  const others = reeds.filter((r) => r !== main);
  const reedNow = [main && String(main.ends_per_dent || '').trim() ? `${main.ends_per_dent} ends per dent` : null, others.length ? `also ${others.map((r) => r.reed_count || '?').join(', ')}` : null].filter(Boolean).join(', ');
  const patterns = lines.filter((l) => l.side === 'weft' && String(l.pattern || '').trim()).map((l) => l.pattern).join(', ');
  const beamsSet = slots.filter((s) => slotValue(s) !== '').length;
  const need = [!String(f.name || '').trim() ? 'name' : null, ...preview.missing.map((m) => (m === 'selling price' ? 'sale rate' : m))].filter(Boolean);
  return (
    <Page form cls="k-edit">
      <NavBar
        title={existing ? `Edit ${existing.name}` : 'New fabric'}
        left={<TextButton onClick={() => back(existing ? `/fabric/${id}` : '/fabrics')}>Cancel</TextButton>}
        right={<><HelpButton screen="edit" /><button type="button" class="btn sm" onClick={save} disabled={busy} title="Save (Ctrl+S)">{busy ? 'Saving…' : 'Save'}</button></>}
      >
        <nav class="ftabs jump" aria-label="Jump to">{JUMPS.map(([k, l]) => <button type="button" onClick={() => scrollToEl(document.getElementById(k), { smooth: true })}>{l}</button>)}</nav>
      </NavBar>

      <section class="section" id="s-name">
        <h2>Name and weave</h2>
        <div class="card pad">
          <Fd col label="Quality name" hint={String(f.name || '').trim() ? `Shows as ${fabricLabel(f)}` : 'The app adds the reed space and (RFD) for you'}><Box text label="Quality name" value={f.name} ph="e.g. Natural Crape" autofocus={!existing} onInput={up('name')} /></Fd>
          <Fd col label="Weave"><Segmented label="Weave" options={WEAVES} value={f.weave} onChange={up('weave')} /></Fd>
          <Fd col label="End use" hint="optional"><Box text label="End use" value={f.end_use} ph="e.g. Kurtis, sarees" onInput={up('end_use')} /></Fd>
          <More now={f.design_note}><Fd col label="Design note" hint="or article code"><Box text label="Design note" value={f.design_note} ph="e.g. 2/1 twill" onInput={up('design_note')} /></Fd></More>
        </div>
      </section>

      <section class="section" id="s-yarn">
        <h2>Yarns</h2>
        <div class="card pad">
          <h3>Warp{preview.totalEnds ? `, ${fmt.int(preview.totalEnds)} ends` : ''}</h3>
          {lineBlock('warp')}
          <div class="fd"><Link onClick={() => addLine('warp')}>Add a warp yarn</Link><Box label="Warp shortage" pre="shortage" post="%" value={f.warp_shortage_pct} onInput={up('warp_shortage_pct')} /></div>
          <h3>Weft</h3>
          {lineBlock('weft')}
          <div class="fd"><Link onClick={() => addLine('weft')}>Add a weft yarn</Link><Box label="Weft shortage" pre="shortage" post="%" value={f.weft_shortage_pct} onInput={up('weft_shortage_pct')} /></div>
          <More now={[preview.warpJob ? 'outside warping' : null, patterns || null].filter(Boolean).join(', ')}>
            {canWarpJob() ? <WarpJobFields value={job} job={wj} start={jobStart} onChange={setJob} calc={preview} /> : null}
            {lines.map((l, i) => (l.side === 'weft' ? (
              <Fd label="Weft pattern" hint={lines.filter((x) => x.side === 'weft').length > 1 ? (idx.yarnsById[l.yarn_id] || { name: 'yarn not chosen' }).name : null}><Box label="Pattern" value={l.pattern} ph="2S:2Z" onInput={(v) => setLine(i, { pattern: v })} text /></Fd>
            ) : null))}
          </More>
        </div>
        <p class="note">Shortage covers crimp and wastage. Pick share splits the picks between weft yarns.{!opts.length ? ' No yarns yet: add them in the Yarns tab first.' : ''}</p>
      </section>

      <section class="section" id="s-size">
        <h2>Size</h2>
        <div class="card pad">
          <div class="two">
            {box('Pick', 'ppi', { post: 'per inch', ph: '0' })}
            {box('Reed space', 'reed_space_in', { post: '″', ph: '0' })}
            <Fd label="Reed count"><Box label="Reed count" whole value={main ? main.reed_count : ''} ph="optional" autofocus={focus === 'reed'} onInput={setReed} /></Fd>
          </div>
          {unreadReed ? <p class="note warnt">The reed is written as “{unreadReed}”, which is not a reed count. Type the reed count; until then it stays as written.</p> : null}
          {mismatch ? <p class="note warnt">The Sheet says {mismatch.sheet || 'no reed'}. Change a reed here to save these reeds over it, or choose on the fabric page.</p> : null}
          <More now={reedNow}><ReedsMore reeds={reeds} setReeds={setReeds} main={main} /></More>
        </div>
      </section>

      <section class="section" id="s-price">
        <h2>Price and finish</h2>
        <div class="card pad">
          <Segmented label="Finish" options={['Greige', 'RFD']} value={rfd ? 'RFD' : 'Greige'} onChange={up('finish')} />
          <div class="two">
            <Fd label="Sale rate" hint={rfd ? 'per RFD metre' : null}><Box label="Selling price" pre="₹" post="/m" ph="0.00" value={f.price} onInput={setPrice} /></Fd>
            {box('VATAV', 'vatav_pct', { post: '%', ph: 'none' })}
            {rfd ? box('RFD shortage', 'rfd_shortage_pct', { post: '%', ph: '0' }) : null}
            {rfd ? box('Processing charge', 'processing_charge', { pre: '₹', post: '/m', ph: '0.00' }) : null}
            {rfd ? box('Transportation', 'transport_charge', { pre: '₹', post: '/m', ph: '0.00', hint: 'per RFD metre' }) : null}
            {rfd ? box('Brokering', 'brokering_pct', { post: '%', ph: '0' }) : null}
          </div>
          <More now={fmt.date(f.sale_date) ? `sale date ${fmt.day(f.sale_date)}${saleAuto ? ', price changed' : ''}` : ''}>
            <Fd label="Sale date" hint={saleAuto ? 'today, because the price changed' : 'of the last sale'}><Box date label="Sale date" value={String(f.sale_date || '').slice(0, 10)} onInput={(v) => { setSaleTouched(true); up('sale_date')(v); }} /></Fd>
          </More>
        </div>
      </section>

      <section class="section" id="s-loom">
        <h2>Loom</h2>
        <div class="card pad">
          <div class="two">
            <Fd label="RPM on 190 cm" hint="single panna"><Box label={RPM_FIELD_LABEL.rpm} whole value={f.loom_rpm} ph="not set" autofocus={focus === 'rpm'} onInput={up('loom_rpm')} /></Fd>
            <Fd label="RPM on 280 cm" hint="double panna"><Box label={RPM_FIELD_LABEL.rpm_dp} whole value={f.loom_rpm_dp} ph="not set" autofocus={focus === 'rpm_dp'} onInput={up('loom_rpm_dp')} /></Fd>
          </div>
          <Fd col label="Units that run it" hint="profit and loom figures need at least one">
            <div class="wrap">
              {units.map((u) => <Chip on={unitIds.includes(u.id)} onClick={() => setUnitIds((s) => (s.includes(u.id) ? s.filter((x) => x !== u.id) : [...s, u.id]))}>{u.name}</Chip>)}
              {!units.length ? <span class="mut">No units yet. Add them in the Units tab.</span> : null}
            </div>
          </Fd>
          <More now={beamsSet ? `beam length on ${beamsSet} of ${slots.length}` : 'beam length'}>
            {slots.map((slot) => (
              <Fd key={slot.key} label={slotLabelIn(slot.unit, slot)} hint="beam length"><Box label={slotLabelIn(slot.unit, slot)} post="m" ph="not set" value={slotValue(slot)} onInput={(v) => setBeams((m) => ({ ...m, ...Object.fromEntries(slot.groupIds.map((g) => [g, v])) }))} /></Fd>
            ))}
            {!slots.length ? <p class="note">{!unitIds.length ? 'Choose a unit first. Beam lengths are per loom width of its units.' : String(f.weave).toLowerCase() === 'dobby' ? 'A dobby quality needs a dobby loom group in its units.' : 'Add loom groups to its units first.'}</p> : null}
          </More>
        </div>
        <p class="note">Loom efficiency is set on each unit.</p>
      </section>

      <Dock>
        <div class="dk">
          <div><small>₹ per pick</small><b>{fp(preview.realisationNetPerPick)}</b></div>
          <div><small>Without VATAV</small><b>{fp(preview.realisationPerPick)}</b></div>
          <div><small>{rfd ? 'RFD cost' : preview.warpJob ? 'Total cost' : 'Yarn cost'}</small><b>{fr(preview.costPerSaleM)}</b></div>
          <div><small>{loom ? 'Loom a day' : 'GSM'}</small><b>{loom ? fr(loom.value, 0) : fmt.n(preview.gsm, 1)}</b></div>
        </div>
        {need.length ? <p>Still needed for every figure: {need.join(', ')}</p> : null}
      </Dock>
    </Page>
  );
}

// Ends per dent of the reed in view, and any other reed the fabric runs on. The one marked Default is the one in view.
function ReedsMore({ reeds, setReeds, main }) {
  const set = (r0, patch) => setReeds((rs) => rs.map((r) => (r === r0 ? { ...r, ...patch } : r)));
  const makeDefault = (r0) => setReeds((rs) => rs.map((r) => ({ ...r, is_default: r === r0 })));
  const remove = (r0) => setReeds((rs) => rs.filter((r) => r !== r0));
  const add = () => setReeds((rs) => [...rs, { id: null, reed_count: '', ends_per_dent: '', is_default: !rs.length }]);
  return (
    <>
      {main ? <Fd label="Ends per dent" hint={`of reed ${main.reed_count || '—'}, e.g. 3 or 1234`}><Box label="Ends per dent" value={main.ends_per_dent} ph="optional" onInput={(v) => set(main, { ends_per_dent: v })} text /></Fd> : null}
      {reeds.filter((r) => r !== main).map((r) => (
        <div class="yblock">
          <div class="yline">
            <Box label="Other reed count" whole value={r.reed_count} pre="Reed" ph="e.g. 88" onInput={(v) => set(r, { reed_count: v })} />
            <Box text label={`Ends per dent of reed ${r.reed_count || 'not typed yet'}`} value={r.ends_per_dent} ph="ends per dent" onInput={(v) => set(r, { ends_per_dent: v })} />
            <IconButton label="Remove reed" onClick={() => remove(r)}><Icon.x size={18} /></IconButton>
          </div>
          <Link onClick={() => makeDefault(r)} label={`Make reed ${r.reed_count || ''} the default`.replace('  ', ' ')}>Make it the default</Link>
        </div>
      ))}
      <div class="fd"><Link onClick={add}>Add another reed</Link></div>
      <p class="note">The reed count decides which reed is needed. Ends per dent is a note for the plant. Neither changes ends, weight or cost.</p>
    </>
  );
}
