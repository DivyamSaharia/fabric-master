// The fabric page (1.49.0): one deep green panel with the answer, then four parts: Overview, Costing, Construction,
// Production. A figure tried on Costing or Production shows its result in the green bar on every part (Dock).
import { useEffect, useRef, useState } from 'preact/hooks';
import { compareStart, fabricCalc, fabricLabel, fabricReview, fmt, loomPerDay, loomRealisation, num, priceForPick, productionForUnit, rateSources, spindleProfit, spindleRequirement, tfoPerSide, truthy, unitHasTfo, warpJobText, yarnConsumption } from '../calc.js';
import { beamRowsOf, slotLabelIn } from '../machines.js';
import { fabricFigures, shortUnit } from '../figures.js';
import {
  addPhoto, backendMode, canChat, canWarpJob, clearFabricTempYarns, clearTempDelta, clearTempPrice, clearTempRate, clearTempRpm, deleteFabric, deletePhoto, duplicateFabric, duplicateForRs, fabricTempYarnPlan, getIndex, reviewInfo, rsCopyPlan,
  saveFabricTempYarns, saveTempPriceToMaster, saveTempRpmToMaster, setCover, setTempDelta, setTempPrice, setTempRate, setTempRpm, settleReed, toast, useStore,
} from '../store.js';
import { readTry } from '../tryLink.js';
import { go, replace } from '../router.js';
import { askConfirm } from '../confirm.js';
import { reedMismatch, reedText, reedsOf } from '../reeds.js';
import { saleHistory } from '../saleRates.js';
import { Button, Chip, Dock, Empty, History, Icon, IconButton, Link, NavBar, NumField, Page, PhotoImg, Row, Section, Segmented, Sheet, Toggle, useWide } from '../ui.jsx';
import { Delta, Fixes, List, Pick, Split, Stepper, TryBox, fp, fr, signedRs, weave } from '../parts.jsx';
import { FixLink, FixReason, comparePath, metaOf, noRpm, rpmFix, speedFix, tpmText } from './fabrics.jsx';
import { openFix } from './fixSheets.jsx';
import { HelpButton } from './guide.jsx';
import { SaleRatesSection } from './saleRates.jsx';
import { WarpJobSection } from './warpJob.jsx';
import { NO_MONEY, exportFabricPdf, exportFabricXlsx, openWhatsAppText, preloadExports, whatsappText } from '../export/exports.js';
import { DETAILED_ALL, exportFabricPdfDetailed, exportFabricXlsxDetailed } from '../export/detailed.js';

export const FABRIC_TABS = [['overview', 'Overview'], ['costing', 'Costing'], ['construction', 'Construction'], ['production', 'Production']];
const isTab = (t) => FABRIC_TABS.some(([k]) => k === t);
export const fabricPath = (id, tab = 'overview') => `/fabric/${id}${tab === 'overview' ? '' : `/${tab}`}`;
const noTemps = (idx) => ({ ...idx, tempRates: {}, tempDeltas: {}, tempPrices: {}, tempRpms: {} });
const pc = (v) => `${fmt.n(v, v % 1 ? 1 : 0)}%`;

// A "Try … on the fabric page" link from the Chatbot (1.44.0): the page puts the value in its own Try box with the
// store's setter, as if typed here, then drops the query so back, reload or a shared address never apply it again.
const TRY_TAB = { sale: 'costing', yarn: 'costing', delta: 'costing', rpm: 'production' };
function useTryLink(id, query) {
  const q = query || {};
  useEffect(() => {
    const t = readTry(q, id, getIndex());
    if (!t) return;
    if (t.bad) {
      toast('That try link is out of date.');
      replace(`/fabric/${id}`);
      return;
    }
    if (t.kind === 'sale') setTempPrice(id, t.value);
    else if (t.kind === 'yarn') setTempRate(t.yarnId, t.value);
    else if (t.kind === 'rpm') setTempRpm(id, t.which, t.value);
    else if (t.kind === 'delta') setTempDelta(t.yarnId, t.value);
    toast(`Trying ${t.label} here. It clears when you leave this fabric.`);
    replace(fabricPath(id, TRY_TAB[t.kind]));
  }, [id, q.try, q.v, q.y, q.w]);
}

// Everything the four parts share. calc: as shown, with anything being tried. master: the same page on master figures.
export function fabricView(fabric, idx) {
  const calc = fabricCalc(fabric, idx);
  const midx = noTemps(idx);
  const sources = rateSources(calc, idx);
  const tried = !!(calc.priceTemp || calc.rpmTemp || sources.some((s) => s.temp !== null || s.tpm.some((t) => t.tempDelta !== null)));
  const master = tried ? fabricCalc(fabric, midx) : calc;
  const mfig = fabricFigures(master, fabric, midx);
  const fig = tried ? fabricFigures(calc, fabric, idx, mfig.main ? mfig.main.unit.id : null) : mfig;
  // the master figure for the same unit and loom width, so a change is measured on like for like
  // Only the 280 cm RPM is being tried: the loom figure shown is the one that moves
  const wideOnly = calc.rpmTempDp && !calc.rpmTempSp && fig.main ? fig.main.looms.find((l) => l.value !== null && l.loom && l.loom.rpmField === 'loom_rpm_dp') : null;
  if (wideOnly) fig.loom = wideOnly;
  const sameLoom = fig.loom ? [...mfig.units, mfig.main].filter((u) => u && u.unit.id === fig.main.unit.id).flatMap((u) => u.looms).find((l) => l.width === fig.loom.width) : null;
  return { fabric, idx, calc, master, sources, tried, ...fig, loomMaster: sameLoom ? sameLoom.value : null, profit: fig.main && !fig.assumed ? fig.main.profit.profitPerPick : null, profitMaster: mfig.main && !mfig.assumed ? mfig.main.profit.profitPerPick : null };
}

export function FabricDetail({ id, query, tab: at }) {
  useStore();
  useTryLink(id, query);
  const wide = useWide();
  const idx = getIndex();
  const fabric = idx.fabricsById[id];
  const [exportOpen, setExportOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  if (!fabric) {
    return (
      <Page>
        <NavBar title="Fabric" backLabel="Fabrics" backTo="/fabrics" />
        <Empty title="Fabric not found" text="It may have been deleted." />
      </Page>
    );
  }
  const tab = isTab(at) ? at : 'overview';
  const x = { ...fabricView(fabric, idx), wide, onShare: () => setExportOpen(true), onSave: () => setSaving(true) };
  const T = { overview: Overview, costing: Costing, construction: Construction, production: Production }[tab];
  return (
    <Page cls="k-fabric">
      <NavBar
        title={fabric.name}
        sub={metaOf(fabric, x.calc)}
        backLabel="Fabrics"
        backTo="/fabrics"
        right={
          <>
            <HelpButton screen={tab === 'overview' ? 'fabric' : tab} />
            {wide ? (
              <>
                <button type="button" class="btn line sm" onClick={x.onShare}><Icon.share size={18} />Share</button>
                <button type="button" class="btn line sm" onClick={() => go(`/fabric/${id}/edit`)}><Icon.edit size={18} />Edit</button>
              </>
            ) : (
              <>
                <IconButton label="Share" onClick={x.onShare}><Icon.share /></IconButton>
                <IconButton label="Edit" onClick={() => go(`/fabric/${id}/edit`)}><Icon.edit /></IconButton>
              </>
            )}
          </>
        }
      >
        <nav class="ftabs" aria-label="Parts of this fabric">
          {FABRIC_TABS.map(([k, l]) => <button type="button" class={tab === k ? 'on' : ''} aria-current={tab === k ? 'page' : undefined} onClick={() => tab !== k && replace(fabricPath(id, k))}>{l}</button>)}
        </nav>
      </NavBar>
      {wide ? <div class="cols"><div><T key={tab} {...x} /></div><aside class="rail"><Hanger {...x} /></aside></div> : <T key={tab} {...x} />}
      <ExportSheet open={exportOpen} onClose={() => setExportOpen(false)} fabric={fabric} calc={x.calc} idx={idx} />
      {saving ? <SaveTempSheet {...x} onClose={() => setSaving(false)} /> : null}
      {!wide && (tab !== 'overview' || x.tried) ? <Dock><DockFigures {...x} /></Dock> : null}
    </Page>
  );
}

// ---------- what is being tried ----------
// One line per figure tried on this page: [label, from, to, what it moves].
export function triedList({ fabric, calc, sources }) {
  const out = [];
  const per = calc.finish === 'RFD' ? '/RFD m' : '/m';
  if (calc.priceTemp) out.push({ label: 'Sale rate', from: calc.masterPrice === null ? 'not set' : fr(calc.masterPrice), to: `${fr(calc.price)}${per}`, moves: 'this fabric' });
  if (sources.some((s) => s.temp !== null || s.tpm.some((t) => t.tempDelta !== null))) {
    const plan = fabricTempYarnPlan(sources);
    const n = (k, w) => `${k} ${k === 1 ? w : `${w}s`}`;
    for (const b of plan.bases) out.push({ label: b.yarn.name, from: b.masterRate === null ? 'no rate' : fmt.rate(b.masterRate), to: `${fmt.rate(b.rate)}/kg`, moves: `${n(plan.fabrics, 'fabric')}, ${n(plan.yarns, 'yarn')}${plan.bases.length + plan.tpms.length > 1 ? ' with the other yarn changes' : ''}`, note: b.replacesToday !== null && b.replacesToday !== undefined ? `replaces today's ${fmt.rate(b.replacesToday)}` : '' });
    for (const t of plan.tpms) out.push({ label: `${t.yarn.name} delta`, from: fmt.rate(t.oldDelta), to: `${fmt.rate(t.newDelta)}/kg`, moves: 'every fabric using this TPM yarn' });
  }
  if (calc.rpmTempSp) out.push({ label: 'Loom RPM, 190 cm', from: calc.masterRpmSp ? fmt.int(calc.masterRpmSp) : 'not set', to: fmt.int(calc.rpmSp), moves: 'this fabric' });
  if (calc.rpmTempDp) out.push({ label: 'Loom RPM, 280 cm', from: calc.masterRpmDp ? fmt.int(calc.masterRpmDp) : 'not set', to: fmt.int(calc.rpmDp), moves: 'this fabric' });
  return out;
}
const resetTried = ({ fabric, sources }) => {
  clearTempPrice(fabric.id);
  clearFabricTempYarns(sources);
  clearTempRpm(fabric.id);
};
const TryButtons = (x) => (
  <div class="da">
    <button type="button" class="btn ghost" onClick={() => resetTried(x)}>Reset</button>
    <button type="button" class="btn lime" onClick={x.onSave}>Save to master</button>
  </div>
);

// Lists every change, then saves them through the same functions as before 1.49.0, one after the other. What could not
// be saved stays as a tried figure on the page.
function SaveTempSheet({ onClose, ...x }) {
  const [busy, setBusy] = useState(false);
  const list = triedList(x);
  const yarns = x.sources.some((s) => s.temp !== null || s.tpm.some((t) => t.tempDelta !== null));
  async function save() {
    setBusy(true);
    try {
      if (x.calc.priceTemp) await saveTempPriceToMaster(x.fabric.id);
      if (yarns) await saveFabricTempYarns(x.sources);
      if (x.calc.rpmTemp) await saveTempRpmToMaster(x.fabric.id);
      onClose();
    } catch (e) {
      toast(e.message || 'Could not save. What is still tried was not saved.', 'error');
      setBusy(false);
    }
  }
  return (
    <Sheet open onClose={onClose} title={`Save ${list.length === 1 ? 'this change' : `${list.length} changes`} to master?`} footer={<><Button kind="secondary" onClick={onClose} disabled={busy}>Not yet</Button><Button onClick={save} busy={busy} disabled={!list.length}>Save to master</Button></>}>
      <List>{list.map((c) => <Row label={c.label} sub={`changes ${c.moves}${c.note ? `, ${c.note}` : ''}`} value={`${c.from} to ${c.to}`.replaceAll('RFD m', 'RFD\u00a0m')} strong />)}</List>
      <p class="note">For everyone. Rates are dated today, and older ones stay in the history.{x.calc.rpmTemp ? ' Saved plans keep their own RPMs.' : ''}</p>
    </Sheet>
  );
}

// ---------- the answer ----------
// ", U2" after a figure of one unit. A fabric in no unit shows no profit; its loom figure names the unit it is worked out at.
const unitTag = ({ main, assumed }) => (main && !assumed ? `, ${shortUnit(main.unit.name)}` : '');
const loomTag = ({ main, assumed, loom }) => (loom ? `, ${fmt.int(loom.width)} cm${assumed ? ` at ${shortUnit(main.unit.name)}` : ''}` : '');
// The green bar under Costing, Construction and Production (and Overview while something is tried).
function DockFigures(x) {
  const { calc, master, loom, loomMaster, profit, profitMaster, tried } = x;
  const wide280 = loom && calc.rpmTempDp && !calc.rpmTempSp;
  return (
    <>
      {tried ? <p class="what">Trying {triedList(x).map((c) => `${c.label} ${c.to}`).join(', ')}</p> : null}
      <div class="dk">
        <div><small>₹ per pick</small><b>{fp(calc.realisationNetPerPick)}</b>{tried && calc.realisationNetPerPick !== null && master.realisationNetPerPick !== null ? <Delta v={calc.realisationNetPerPick - master.realisationNetPerPick} /> : null}</div>
        <div><small>Sale rate</small><b>{calc.price === null ? '—' : fr(calc.price, calc.price >= 1000 ? 0 : 2)}</b>{calc.priceTemp && calc.masterPrice !== null ? <Delta v={calc.price - calc.masterPrice} f={(v) => signedRs(v, 2)} /> : null}</div>
        <div><small>Profit{unitTag(x)}</small><b>{fmt.signedPick(profit)}</b>{tried && profit !== null && profitMaster !== null ? <Delta v={profit - profitMaster} /> : null}</div>
        <div><small>{wide280 ? `Loom, ${fmt.int(loom.width)} cm` : 'Loom a day'}</small><b>{loom ? fr(loom.value, 0) : '—'}</b>{tried && loom && loomMaster !== null ? <Delta v={Math.round(loom.value - loomMaster)} f={(v) => signedRs(v)} /> : null}</div>
      </div>
      {tried ? <TryButtons {...x} /> : null}
    </>
  );
}

function Photos({ fabric, idx, calc }) {
  const fileRef = useRef(null);
  const [viewer, setViewer] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [slide, setSlide] = useState(0);
  const photos = idx.photosByFabric[fabric.id] || [];
  async function onFiles(e) {
    const files = [...(e.currentTarget.files || [])];
    e.currentTarget.value = '';
    if (!files.length) return;
    setUploading(true);
    try {
      for (const file of files) await addPhoto(fabric.id, file);
    } catch (err) {
      toast(err.message || 'Photo upload failed', 'error');
    }
    setUploading(false);
  }
  return (
    <div class={`cloth ${photos.length ? 'photos' : ''}`} style={photos.length ? undefined : weave(fabric, calc.totalEnds)}>
      {photos.length ? (
        <>
          <div class="carousel" onScroll={(e) => setSlide(Math.round(e.currentTarget.scrollLeft / Math.max(1, e.currentTarget.clientWidth)))}>
            {photos.map((p) => <button type="button" class="slide" onClick={() => setViewer(p)} aria-label="Open photo"><PhotoImg photo={p} size="full" alt={fabric.name} /></button>)}
          </div>
          <span class="pill">{Math.min(slide + 1, photos.length)} / {photos.length}</span>
        </>
      ) : null}
      <button type="button" class="cloth-btn" onClick={() => fileRef.current && fileRef.current.click()} disabled={uploading}>
        {uploading ? <span class="spinner" aria-hidden="true" /> : <Icon.camera size={18} />}{uploading ? 'Uploading…' : 'Add photo'}
      </button>
      <input ref={fileRef} class="hidden-input" type="file" accept="image/*" multiple onChange={onFiles} aria-label="Add photo" />
      <PhotoSheet photo={viewer} onClose={() => setViewer(null)} />
    </div>
  );
}

function Hanger(x) {
  const { fabric, calc, master, main, loom, loomMaster, profit, tried, wide } = x;
  const per = calc.finish === 'RFD' ? '/RFD m' : '/m';
  const sale = calc.price === null ? 'Not set' : fr(calc.price);
  return (
    <div class="hanger">
      <Photos {...x} />
      <div class="answer">
        {tried ? <div class="trytag">Trying rates, not saved</div> : null}
        <div class="heroes">
          <div>
            <p>Realisation a pick</p><b>{fp(calc.realisationNetPerPick)}</b>
            {tried && calc.realisationNetPerPick !== null && master.realisationNetPerPick !== null ? <Delta v={calc.realisationNetPerPick - master.realisationNetPerPick} /> : null}
            <span>{calc.realisationNetPerM === null ? 'with VATAV' : `${fr(calc.realisationNetPerM)}${per}, with VATAV`}</span>
          </div>
          <div>
            <p>Sale rate {calc.finish === 'RFD' ? 'an RFD metre' : 'a metre'}</p><b class={sale.length > 7 ? 'long' : ''}>{sale}</b>
            {calc.priceTemp && calc.masterPrice !== null ? <Delta v={calc.price - calc.masterPrice} f={(v) => signedRs(v, 2)} /> : null}
            <span>{calc.priceTemp ? `trying, master ${calc.masterPrice === null ? 'not set' : fr(calc.masterPrice)}` : [fmt.day(fabric.sale_date), calc.vatavPct ? `VATAV ${pc(calc.vatavPct)}` : 'no VATAV'].filter(Boolean).join(', ')}</span>
          </div>
        </div>
        <dl>
          <div><dt>Profit{unitTag(x)}</dt><dd class={profit !== null && profit < 0 ? 'neg' : ''}>{fmt.signedPick(profit)}</dd></div>
          <div><dt>Loom a day{loomTag(x)}</dt><dd>{loom ? fr(loom.value, 0) : '—'}{wide && tried && loom && loomMaster !== null ? <Delta v={Math.round(loom.value - loomMaster)} f={(v) => signedRs(v)} /> : null}</dd></div>
          <div><dt>Without VATAV</dt><dd>{fp(calc.realisationPerPick)}</dd></div>
        </dl>
        <Split calc={calc} />
        {tried && wide ? <TryButtons {...x} /> : null}
      </div>
    </div>
  );
}

// ---------- Overview ----------
const MISSING = { 'selling price': 'sale rate' };
function fixItems(x, settle, busy) {
  const { fabric, idx, calc, units, sources } = x;
  const info = reviewInfo(idx);
  const items = [];
  const noRate = sources.filter((s) => !s.dates.length && s.temp === null);
  for (const s of noRate) items.push({ t: `${s.yarn.name} has no rate, so the cost is not complete`, a: 'Add rate', run: () => openFix({ kind: 'rate', id: s.yarn.id }) });
  const miss = calc.missing.filter((m) => !(m === 'yarn rate' && noRate.length)).map((m) => MISSING[m] || m);
  if (miss.length) items.push({ t: `To see every figure, add: ${miss.join(', ')}`, a: 'Edit', run: () => go(`/fabric/${fabric.id}/edit`) });
  for (const r of fabricReview(calc, idx, info.now, info.days)) {
    if (!r.base) continue;
    items.push({ t: `${r.base.name} rate ${r.status === 'future' ? 'is dated after today' : r.status === 'nodate' ? 'has no date and was never checked' : `has not been checked for ${r.days} days`}`, a: 'Check', run: () => (r.status === 'future' ? go(`/yarn/${r.base.id}/edit`) : openFix({ kind: 'rate', id: r.base.id })) });
  }
  const seen = new Set();
  for (const u of units) {
    for (const l of u.looms) {
      if (!noRpm(l.loom) || !l.loom.rpmField || seen.has(l.loom.rpmField)) continue;
      seen.add(l.loom.rpmField);
      items.push({ t: `No RPM for ${fmt.int(l.width)} cm looms, so ${u.unit.name} shows no figures on them`, a: 'Set RPM', run: () => openFix(rpmFix(fabric.id, l.loom.rpmField)) });
    }
  }
  for (const u of units) if (!u.looms.length) items.push({ t: `${u.unit.name} has no loom groups, so there is no loom figure for it`, a: 'Add', run: () => go(`/unit/${u.unit.id}/edit`) });
  if (!units.length) items.push({ t: 'Not assigned to any unit, so profit is not shown', a: 'Choose', run: () => openFix({ kind: 'units', id: fabric.id }) });
  const m = reedMismatch(fabric.id, idx);
  if (m) items.push({ t: `The Sheet says ${m.sheet ? `reed ${m.sheet}` : 'no reed'}, the app says ${m.rows}`, more: busy ? [] : [['Use it', () => settle(true)], [`Keep ${m.rows}`, () => settle(false)]] });
  return items;
}

function Overview(x) {
  const { fabric, calc, idx, units, main, loom, assumed, wide } = x;
  const [sheet, setSheet] = useState(null); // 'rs' | unit id
  const [busy, setBusy] = useState(false);
  const id = fabric.id;
  // Copying and deleting wait for the Sheet, which can take some seconds: the row says so and a second tap does nothing.
  // Whoever has moved on to another screen by then stays there.
  const [doing, setDoing] = useState('');
  const here = useRef(true);
  useEffect(() => () => { here.current = false; }, []);
  const act = async (what, fn) => {
    if (doing) return;
    setDoing(what);
    try {
      await fn(() => here.current);
    } catch (e) {
      toast(e.message, 'error');
    }
    setDoing('');
  };
  const settle = async (useSheet) => {
    setBusy(true);
    try {
      await settleReed(id, useSheet);
    } catch (e) {
      toast(e.message, 'error');
    }
    setBusy(false);
  };
  const reed = reedsOf(id, idx)[0];
  const to = (t) => () => replace(fabricPath(id, t));
  const day = loom ? loom.loom : null;
  return (
    <>
      {wide ? null : <Hanger {...x} />}
      <Fixes items={fixItems(x, settle, busy)} />
      <section class="section" id="sec-units">
        <div class="sec-h"><h2>What each unit earns</h2><Link onClick={() => openFix({ kind: 'units', id })}>{units.length ? 'Change units' : 'Choose units'}</Link></div>
        {units.length ? (
          <div class="tw">
            <table class="ut">
              <thead><tr><th class="l">Unit</th><th>Profit per pick</th><th>Loom a day</th></tr></thead>
              <tbody>
                {units.map((u) => {
                  const ls = u.looms.filter((l) => l.value !== null);
                  return (
                    <tr class="tap" onClick={() => setSheet(u.unit.id)}>
                      <td class="l"><button type="button" class="u-btn" aria-label={`More about ${u.unit.name}`}>{u.unit.name}</button><small>cost {fp(u.profit.costPerPick)}</small></td>
                      <td class={u.profit.profitPerPick === null ? '' : u.profit.profitPerPick >= 0 ? 'up' : 'dn'}>{fmt.signedPick(u.profit.profitPerPick)}</td>
                      <td>{ls.length ? ls.map((l) => <span class="ln">{fr(l.value, 0)}<small>{fmt.int(l.width)} cm</small></span>) : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <List><Row label="Not in any unit yet" sub="Choose the units that can run it to see profit per pick." /></List>}
      </section>
      <Section header="At a glance">
        <Row label="Construction" sub={[reed ? `${reedText(reed.reed_count, reed.ends_per_dent)} reed` : fabric.reed ? `${fabric.reed} reed` : 'no reed entered', calc.ppi ? `${calc.ppi} pick` : null, calc.rs ? `${calc.rs}″ reed space` : null].filter(Boolean).join(', ')} chevron onClick={to('construction')} />
        <Row label="Warp and weft a day" sub={day ? `one ${fmt.int(loom.width)} cm loom, ${fmt.int(day.mPerDay)} m${assumed ? `, at ${main.unit.name}` : ''}` : !units.length ? 'needs a unit first' : units.some((u) => u.looms.length) ? 'needs a loom RPM' : 'its unit has no loom groups'} value={day ? `${fmt.n(day.warpKg, 1)} + ${fmt.n(day.weftKg, 1)} kg` : '—'} chevron onClick={to('production')} />
      </Section>
      <Section header="More">
        <Row lead={<Icon.share size={20} />} label="Share this fabric" chevron onClick={x.onShare} />
        <Row lead={<Icon.copy size={20} />} label="Duplicate" sub={doing === 'copy' ? 'Copying…' : 'as it is'} value={doing === 'copy' ? <span class="spinner" /> : undefined} chevron={doing !== 'copy'} onClick={() => act('copy', async (still) => {
          const nid = await duplicateFabric(id);
          if (still()) go(`/fabric/${nid}/edit?copy=1`);
        })} />
        <Row lead={<Icon.copy size={20} />} label="Duplicate for new RS" sub="ends and sale rate scale with the reed space" chevron onClick={() => setSheet('rs')} />
        <button type="button" class="row danger" disabled={!!doing} onClick={async () => {
          const ok = await askConfirm({ title: `Delete ${fabric.name}?`, text: canChat() ? 'It goes for everyone, with its yarn lines, unit links, beam lengths, sale rates and photos. The owner can restore it from Settings → Chatbot → Recently deleted for 30 days.' : 'This removes it from the Sheet for everyone, with its yarn lines, unit links, beam lengths and photos.', yes: `Delete ${fabric.name}`, danger: true });
          if (!ok) return;
          act('delete', async (still) => {
            await deleteFabric(id);
            if (still() || location.hash.startsWith(`#/fabric/${id}`)) replace('/fabrics'); // also from its Costing, opened meanwhile
          });
        }}>{doing === 'delete' ? <span class="spinner" /> : <Icon.trash size={20} />}<span class="row-main">{doing === 'delete' ? 'Deleting…' : 'Delete fabric'}</span></button>
      </Section>
      <RsDuplicate id={id} fabric={fabric} open={sheet === 'rs'} onClose={() => setSheet(null)} />
      <UnitSheet u={units.find((u) => u.unit.id === sheet) || null} {...x} onClose={() => setSheet(null)} />
    </>
  );
}

// One unit's figures in full: profit per metre, spindle profit, every loom width.
function UnitSheet({ u, fabric, calc, idx, onClose }) {
  if (!u) return null;
  const { unit, profit: p } = u;
  const sp = spindleProfit(calc, fabric, unit, idx);
  const tfoNote = !calc.tpmLines.length ? null : !truthy(unit.has_tfo) ? 'No TFO division, so no spindle figures.' : (idx.tfoTypesByUnit[unit.id] || []).length ? null : 'No TFO types set in this unit.';
  return (
    <Sheet open onClose={onClose} title={unit.name} footer={<Button kind="secondary" onClick={() => { onClose(); go(`/unit/${unit.id}`); }}>Open the unit</Button>}>
      <List>
        <Row label="Profit per pick" sub={`realisation ${fp(calc.realisationNetPerPick)} less cost ${fp(p.costPerPick)}`} value={fmt.signedPick(p.profitPerPick)} strong tone={p.profitPerPick === null ? '' : p.profitPerPick >= 0 ? 'up' : 'dn'} />
        <Row label={`Profit per ${calc.finish === 'RFD' ? 'RFD metre' : 'metre'}`} value={fr(p.profitPerM)} />
        {u.looms.map((l) => <Row label={`Loom a day, ${fmt.int(l.width)} cm`} sub={l.value !== null ? `${fmt.int(l.loom.mPerDay)} m a day, ${l.panna === 2 ? 'double' : 'single'} panna` : noRpm(l.loom) ? <FixLink fix={rpmFix(fabric.id, l.loom.rpmField)}>{l.reason}</FixLink> : l.reason} value={l.value === null ? '—' : fr(l.value, 0)} />)}
        {sp ? <Row label="Spindle profitability" sub={sp.value !== null ? `profit per pick per spindle, ${fmt.int(sp.spindles)} spindles on ${sp.type.name}` : <FixReason fix={sp.fix} unitId={unit.id} fabricId={fabric.id} text={sp.reason} />} value={fmt.spin(sp.value)} tone={sp.value === null ? '' : sp.value >= 0 ? 'up' : 'dn'} /> : null}
      </List>
      {tfoNote ? <p class="note">{tfoNote}</p> : null}
    </Sheet>
  );
}

// ---------- Costing ----------
const T = ({ l, s, v, sum }) => <tr class={sum ? 'sum' : ''}><td class="l">{l}{s ? <small>{s}</small> : null}</td><td>{v}</td></tr>;
const STEP = 0.25;
const up25 = (v) => Math.ceil(v / STEP) * STEP;
function Costing(x) {
  const { fabric, calc, idx, units, sources } = x;
  const rfd = calc.finish === 'RFD', per = rfd ? 'RFD metre' : 'metre';
  // the page without the tried sale rate: a tried yarn rate stays in, so the chips and the target fit what is on screen
  const base = calc.priceTemp ? fabricCalc(fabric, { ...idx, tempPrices: {} }) : calc;
  const ku = units.map((u) => u.unit).find((u) => num(u.cost_per_pick) !== null) || null;
  const breakEven = ku ? priceForPick(base, fabric, num(ku.cost_per_pick)) : null;
  const noLoss = priceForPick(base, fabric, 0);
  const [target, setTarget] = useState({ text: '', price: null });
  const shownTarget = target.price !== null && calc.priceTemp && calc.price === target.price ? target.text : target.price === null ? target.text : '';
  const setSale = (v) => { setTarget({ text: '', price: null }); return setTempPrice(fabric.id, v); };
  const typeTarget = (text) => {
    const t = num(text), p = t === null ? null : priceForPick(base, fabric, t);
    const price = p !== null && Number.isFinite(p) && p > 0 ? Math.round(p * 100) / 100 : null;
    setTarget({ text, price });
    if (price !== null) setTempPrice(fabric.id, price);
    else if (!text.trim()) clearTempPrice(fabric.id);
  };
  const saleHist = saleHistory((idx.tables.Fabrics || []).find((f) => f.id === fabric.id) || fabric, idx.saleRatesByFabric[fabric.id] || []);
  const g = calc.g || 1;
  return (
    <>
      <section class="section" id="sec-rates">
        <h2 class="section-header">Try a sale rate</h2>
        <div class="card pad">
          <div class="tryhead"><span>Sale rate, ₹ {rfd ? 'an RFD metre' : 'a metre'}</span><span class="mut">master {calc.masterPrice === null ? 'not set' : fr(calc.masterPrice)}{calc.priceTemp ? <Link label="Reset the sale rate" onClick={() => { setTarget({ text: '', price: null }); clearTempPrice(fabric.id); }}>Reset</Link> : null}</span></div>
          <Stepper label={`Temporary sale rate for ${fabric.name}`} names={['Lower by 1 rupee', 'Lower by 25 paise', 'Raise by 25 paise', 'Raise by 1 rupee']} value={calc.priceTemp ? calc.price : null} base={calc.masterPrice} big={1} small={STEP} min={STEP} error="Temporary sale rate must be a number above zero" onSet={setSale} onClear={() => { setTarget({ text: '', price: null }); clearTempPrice(fabric.id); }} />
          <div class="wrap">
            {breakEven !== null ? <Chip onClick={() => setSale(up25(breakEven))}>No profit {fr(up25(breakEven))}</Chip> : null}
            {noLoss !== null ? <Chip onClick={() => setSale(up25(noLoss))}>Covers cost {fr(up25(noLoss))}</Chip> : null}
          </div>
          <div class="target">
            <span>Or start from the ₹ per pick you want<small>{base.vatavPct ? `with VATAV ${pc(base.vatavPct)}` : 'no VATAV on this fabric'}</small></span>
            <label class="box"><span>₹</span><input inputmode="decimal" aria-label="Target realisation per pick" value={shownTarget} placeholder={base.realisationNetPerPick === null ? '0.000' : base.realisationNetPerPick.toFixed(3)} onInput={(e) => typeTarget(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /><span>/pick</span></label>
          </div>
          {target.text.trim() && target.price === null ? <p class="note warnt">Can't work out a sale rate for that figure.</p> : null}
        </div>
        <p class="note">Tried rates clear when you leave this fabric, unless you save them to master.{ku ? ` No profit is at ${ku.name}'s cost per pick.` : ''}</p>
      </section>

      {sources.length ? (
        <section class="section" id="sec-yarn-rates">
          <h2 class="section-header">Try a yarn rate</h2>
          <div class="card">{sources.map((s) => <TryYarn key={s.yarn.id} s={s} />)}</div>
        </section>
      ) : null}

      <section class="section" id="sec-costing">
        <h2 class="section-header">Cost of one {per}</h2>
        <div class="tw">
          <table class="ct">
            <tbody>
              {[...calc.warp.map((l) => ['Warp', l]), ...calc.weft.map((l) => ['Weft', l])].map(([side, l]) => (
                <T l={`${side}, ${l.yarn ? l.yarn.name : 'yarn missing'}`} s={l.gpm === null ? 'weight not known yet' : `${fmt.n(l.gpm, 1)} g at ${l.rate === null ? 'no rate' : `${fmt.rate(l.rate)}/kg`}${l.temp ? ' (trying)' : ''}${g > 1.0001 ? `, ×${fmt.n(g, 3)} for RFD shortage` : ''}`} v={fr(l.costPerM === null || l.costPerM === undefined ? null : l.costPerM * g)} />
              ))}
              {!calc.warp.length && !calc.weft.length ? <T l="No yarns yet" s="Edit the fabric to add warp and weft yarns." v="—" /> : null}
              <T l="Yarn, total" s={rfd ? `${fr(calc.rmCost)} a greige metre, shortage in` : 'shortage in'} v={fr(calc.rmPerSaleM)} />
              {calc.warpJob ? <T l="Outside warping" s={warpJobText(calc.warpJob)} v={fr(calc.warpJobPerSaleM)} /> : null}
              {rfd ? <T l="Finishing" s={`processing ${fr(num(fabric.processing_charge))}, transport ${fr(num(fabric.transport_charge))}, brokering ${num(fabric.brokering_pct) ?? 0}%, RFD shortage ${num(fabric.rfd_shortage_pct) === null ? 'not set' : `${num(fabric.rfd_shortage_pct)}%`}`} v={fr(calc.finishingCost)} /> : null}
              <T sum l="Total cost" v={fr(calc.costPerSaleM)} />
              <T l="Sale rate" s={calc.priceTemp ? 'trying' : fmt.date(fabric.sale_date) ? `since ${fmt.date(fabric.sale_date)}` : null} v={calc.price === null ? 'Not set' : fr(calc.price)} />
              <T l="Realisation without VATAV" s={`${fp(calc.realisationPerPick)} per pick`} v={fr(calc.realisationPerM)} />
              <T l={`VATAV${calc.vatavPct ? `, ${pc(calc.vatavPct)}` : ''}`} v={calc.vatavPct ? (calc.vatavAmount === null ? '—' : `−${fr(calc.vatavAmount)}`) : 'None'} />
              <T sum l="Realisation with VATAV" s={`${fp(calc.realisationNetPerPick)} per pick`} v={fr(calc.realisationNetPerM)} />
            </tbody>
          </table>
        </div>
      </section>

      {canWarpJob() ? <WarpJobSection fabric={fabric} calc={calc} /> : null}
      <SaleRatesSection fabric={fabric} hist={saleHist} rfd={rfd} />
    </>
  );
}

// One base yarn: the steps and the box, its older rates one tap away, and the twisting delta of each TPM yarn on it.
function TryYarn({ s }) {
  const { yarn, dates, temp } = s;
  const now = dates.length ? dates[0] : null;
  return (
    <div class="yt">
      <div class="tryhead">
        <span><b>{yarn.name}</b></span>
        <span class="mut">{temp !== null ? <>master {now ? fmt.rate(now.rate) : 'no rate'}<Link label={`Reset ${yarn.name}`} onClick={() => clearTempRate(yarn.id)}>Reset</Link></> : now ? `₹ a kg, since ${fmt.day(now.date)}` : 'no rate yet'}</span>
      </div>
      <Stepper label={`Temporary rate for ${yarn.name}`} names={[`Lower ${yarn.name} by 5 rupees per kg`, `Lower ${yarn.name} by 1 rupees per kg`, `Raise ${yarn.name} by 1 rupees per kg`, `Raise ${yarn.name} by 5 rupees per kg`]} value={temp} base={now ? now.rate : null} big={5} small={1} dp={0} min={1} error="Temporary rate must be a number above zero" onSet={(v) => setTempRate(yarn.id, v)} onClear={() => clearTempRate(yarn.id)} />
      {dates.length > 1 ? (
        <div class="wrap old-r"><span>Older</span>{dates.slice(1).map((d) => <Chip on={temp === d.rate} onClick={() => setTempRate(yarn.id, d.rate)}>{fmt.rate(d.rate)} <small>{fmt.day(d.date)}</small></Chip>)}</div>
      ) : null}
      {s.tpm.map((t) => (
        <div class="target">
          <span>Twisting delta, {num(t.yarn.tpm) ? `${num(t.yarn.tpm)} TPM ` : ''}{t.yarn.twist || ''}<small>{(() => { const b = temp ?? (now ? now.rate : null), d = t.tempDelta ?? t.delta; return b === null ? 'the base yarn has no rate' : `${fmt.rate(b)} + ${fmt.rate(d)} = ${fmt.rate(b + d)}/kg`; })()}{t.tempDelta !== null ? `, master ${fmt.rate(t.delta)}` : ''}</small></span>
          <TryBox label={`Temporary delta for ${t.yarn.name}`} value={t.tempDelta} ph={String(t.delta)} pre="₹" post="/kg" zero error="Delta must be zero or more" onSet={(v) => setTempDelta(t.yarn.id, v)} onClear={() => clearTempDelta(t.yarn.id)} />
        </div>
      ))}
    </div>
  );
}

// ---------- Construction ----------
const G = ({ t, v, s }) => <div><dt>{t}</dt><dd>{v}{s ? <small>{s}</small> : null}</dd></div>;
function Construction({ fabric, calc, idx, units }) {
  const reeds = reedsOf(fabric.id, idx);
  const text = String(fabric.reed ?? '').trim();
  const unread = !reeds.length && text !== '';
  const short = (v) => (v !== '' && v !== undefined && v !== null ? `${v}%` : '—');
  const names = (a) => (a.length ? a.map((l) => (l.yarn ? l.yarn.name : 'yarn missing')).join(' + ') : 'no yarn yet');
  const beams = units.length ? beamRowsOf(fabric.id, idx) : [];
  return (
    <>
      <div class="big-c"><p>{names(calc.warp)} × {names(calc.weft)}</p><b>{reeds.length ? reeds[0].reed_count : text || '—'} × {calc.ppi ?? '—'} <span>/ {calc.rs ? `${calc.rs}″` : '—'}</span></b></div>
      <section class="section" id="sec-construction">
        <dl class="grid">
          <G t="Total ends" v={calc.totalEnds === null ? '—' : fmt.int(calc.totalEnds)} /><G t="Pick" v={calc.ppi ?? '—'} s="per inch" />
          <G t="Reed space" v={calc.rs ? `${calc.rs}″` : '—'} /><G t="GSM" v={calc.gsm === null ? '—' : fmt.n(calc.gsm, 1)} s="on reed space" />
          <G t="Weight" v={calc.kgPer100 === null || calc.kgPer100 === undefined ? '—' : `${fmt.n(calc.kgPer100, 2)} kg`} s="per 100 m" /><G t="Weave" v={fabric.weave || '—'} s={fabric.design_note} />
          <G t="Warp shortage" v={short(fabric.warp_shortage_pct)} /><G t="Weft shortage" v={short(fabric.weft_shortage_pct)} />
          <G t="TPM yarn" v={tpmText(calc)} /><G t="End use" v={fabric.end_use || '—'} />
        </dl>
      </section>
      <Section header="Warp and weft">
        {[...calc.warp, ...calc.weft].map((l) => {
          const warp = l.line.side === 'warp';
          return <Row label={l.yarn ? l.yarn.name : 'Yarn missing'} sub={warp ? `Warp, ${l.ends ? fmt.int(l.ends) : '—'} ends` : `Weft, ${calc.weft.length > 1 ? `${Math.round(l.share * 100)}% of picks` : 'every pick'}${l.line.pattern ? `, ${l.line.pattern}` : ''}`} value={l.gpm === null ? '—' : `${fmt.n(l.gpm, 1)} g/m`} valueSub={l.gpm === null ? undefined : `${fmt.n(l.kgPer100, 2)} kg per 100 m`} chevron={!!l.yarn} onClick={l.yarn ? () => go(`/yarn/${l.yarn.id}`) : undefined} />;
        })}
        {!calc.warp.length && !calc.weft.length ? <Row label="No yarns yet" sub="Edit the fabric to add warp and weft yarns." /> : null}
      </Section>
      <Section header="Reeds">
        {reeds.map((r, i) => <Row label={`Reed ${r.reed_count}`} sub={i === 0 ? 'used by default' : 'also runs on this'} value={r.ends_per_dent ? `${r.ends_per_dent} ends per dent` : undefined} />)}
        {unread ? <Row label={text} sub="Written like this in the master. It is not a reed count yet." value={<FixLink to={`/fabric/${fabric.id}/edit?focus=reed`}>Set reed count</FixLink>} /> : null}
        {!reeds.length && !unread ? <Row label="No reed entered" sub="Add it in Edit" chevron onClick={() => go(`/fabric/${fabric.id}/edit?focus=reed`)} /> : null}
      </Section>
      <Section header="Beam length" id="sec-beam">
        {beams.map((b) => <Row key={b.group.id} label={slotLabelIn(b.unit, b)} value={b.length !== null ? `${fmt.n(b.length, 0)} m` : 'Not set'} />)}
        {!beams.length ? <Row label={units.length ? 'No loom groups yet' : 'Needs a unit first'} sub={units.length ? 'Add loom groups to the unit to set beam lengths.' : 'Beam lengths are kept per loom width of its units.'} /> : null}
      </Section>
      <History row={fabric} added what="fabric" />
    </>
  );
}

// ---------- Production: one loom, one day ----------
function Production(x) {
  const { fabric, calc, idx, units, main, assumed } = x;
  const [pick, setPick] = useState(null);
  const choose = <Button onClick={() => openFix({ kind: 'units', id: fabric.id })}>Choose units</Button>;
  if (!main) return <Empty title="No unit yet" text="Choose the units that can run this fabric." action={choose} />;
  const list = assumed ? [main.unit] : units.map((u) => u.unit);
  const unit = list.find((u) => u.id === pick) || main.unit;
  // one block per loom width: Plain and Dobby looms of a width run at the same figures
  const byWidth = [];
  for (const r of productionForUnit(calc, fabric, unit, idx)) {
    const w = num(r.group.reed_width_cm);
    const b = byWidth.find((y) => y.w === w);
    if (b) { b.looms += r.looms || 0; b.groups.push(r); } else byWidth.push({ w, r, looms: r.looms || 0, groups: [r] });
  }
  // a unit with no loom groups: per panna, as before
  if (!byWidth.length) for (const panna of [1, 2]) byWidth.push({ w: null, r: { group: null, panna, loom: loomPerDay(calc, fabric, unit, panna) }, looms: 0, groups: [] });
  return (
    <>
      {assumed ? <Fixes items={[{ t: `Not assigned to any unit. These figures are for ${unit.name}.`, a: 'Choose', run: () => openFix({ kind: 'units', id: fabric.id }) }]} /> : null}
      {list.length > 1 ? (
        <div class="unitseg">{!namesFit(list.map((u) => u.name), x.wide)
          ? <Pick label="Unit" value={unit.id} options={list.map((u) => ({ value: u.id, label: u.name }))} onChange={setPick} />
          : <Segmented label="Unit" value={unit.id} options={list.map((u) => ({ value: u.id, label: u.name }))} onChange={setPick} />}</div>
      ) : null}
      {byWidth.map((b, i) => <LoomBlock key={`${b.w}${i}`} b={b} fabric={fabric} calc={calc} />)}
      <p class="note" id="sec-production">For one loom at {unit.name}, {num(unit.loom_eff_pct) ? `at ${pc(num(unit.loom_eff_pct))} efficiency` : 'loom efficiency not set'}, shortage included.</p>
      <Spindles {...x} unit={unit} />
    </>
  );
}

// Unit names side by side only where each can be read in full; else a drop-down (on a small laptop as on the phone).
export const namesFit = (names, wide) => {
  const n = names.join('').length;
  return wide ? n * 8.5 + names.length * 28 <= window.innerWidth - 700 : n <= 24;
};

function LoomBlock({ b, fabric, calc }) {
  const { w, r, looms, groups } = b;
  const l = r.loom;
  const dp = l ? l.rpmField === 'loom_rpm_dp' || (w !== null && w >= 250) || (w === null && r.panna === 2) : (w ?? 0) >= 250;
  const which = dp ? 'dp' : 'sp';
  const master = dp ? calc.masterRpmDp : calc.masterRpmSp;
  const temp = dp ? (calc.rpmTempDp ? calc.rpmDp : null) : calc.rpmTempSp ? calc.rpmSp : null;
  const title = w !== null ? `${fmt.int(w)} cm looms` : `${r.panna === 2 ? 'Double' : 'Single'} panna`;
  const day = loomRealisation(calc, l);
  const yarns = l && l.mPerDay !== null ? r.yarns || yarnConsumption(calc, l.mPerDay) : [];
  const sheds = [...new Set(groups.map((x) => x.group && x.group.shedding).filter(Boolean))];
  return (
    <section class="section">
      <div class="sec-h"><h2>{title}</h2><span class="mut">{[looms ? `${fmt.int(looms)} looms` : null, sheds.length > 1 ? sheds.join(' and ') : null, w !== null && r.panna ? `${r.panna === 2 ? 'double' : 'single'} panna` : null].filter(Boolean).join(', ')}</span></div>
      {!r.panna ? <List><Row label={r.reason} /></List> : (
        <div class="card pad">
          <div class="target top0">
            <span>Loom RPM{master ? <small>master {fmt.int(master)}{temp !== null ? ', trying' : ''}</small> : <small class="warnt">not in master yet</small>}</span>
            <TryBox label={`Temporary ${dp ? 'double' : 'single'} panna RPM for ${fabric.name}`} value={temp} ph={master ? String(master) : 'type to try'} live={!!master} post="RPM" error="RPM must be a number above zero" onSet={(v) => setTempRpm(fabric.id, which, v)} onClear={() => clearTempRpm(fabric.id, which)} />
          </div>
          {l && l.mPerDay !== null ? (
            <>
              <dl class="four">
                <div><dt>Metres a day</dt><dd>{fmt.int(l.mPerDay)}</dd></div><div><dt>Warp</dt><dd>{l.warpKg === null ? '—' : `${fmt.n(l.warpKg, 1)} kg`}</dd></div>
                <div><dt>Weft</dt><dd>{l.weftKg === null ? '—' : `${fmt.n(l.weftKg, 1)} kg`}</dd></div><div><dt>Loom a day</dt><dd>{fr(day, 0)}</dd></div>
              </dl>
              {yarns.length > 2 ? <ul class="yl">{yarns.map((y) => <li><span>{y.side === 'warp' ? 'Warp' : 'Weft'}, {y.yarn.name}</span><b>{y.kg === null ? '—' : `${fmt.n(y.kg, 2)} kg`}</b></li>)}</ul> : null}
            </>
          ) : <p class="need">{noRpm(l) ? 'Metres, kg and ₹ a day appear once the RPM is in. ' : l ? l.reason : r.reason}{noRpm(l) ? <Link onClick={() => openFix(rpmFix(fabric.id, dp ? 'loom_rpm_dp' : 'loom_rpm'))}>Set it in the master</Link> : null}</p>}
        </div>
      )}
    </section>
  );
}

// TFO spindles for one loom: loom width × TFO type, warp and weft apart; then what one side twists a day.
const reqLabel = (r) => [r.make, r.width ? `${fmt.int(r.width)} cm` : null].filter(Boolean).join(' ') || 'Looms';
export function Spindles({ unit, fabric, calc, idx }) {
  if (!calc.tpmLines.length) return null;
  const req = spindleRequirement(calc, fabric, unit, idx);
  if (!req) return <p class="note">{unit.name} has no TFO division, so no spindles are shown.</p>;
  const sp = spindleProfit(calc, fabric, unit, idx);
  const sides = unitHasTfo(calc, unit, idx) ? tfoPerSide(calc, unit, idx) : [];
  // Compare opens on master figures (temporary rates clear on the way), so its preset width ignores a temporary RPM
  const startCalc = calc.rpmTemp ? fabricCalc(fabric, { ...idx, tempRpms: {} }) : calc;
  const cell = (c, type) => (c.state === 'value' ? fmt.int(Math.round(c.value)) : c.state === 'speed' ? <FixLink fix={speedFix(unit.id, c.speedYarn, type.id)}>Set speed</FixLink> : '—');
  return (
    <>
      <section class="section" id="sec-spindles">
        <div class="sec-h"><h2>Spindles for one loom</h2><Link onClick={() => go(comparePath({ f: fabric.id, ...compareStart(startCalc, fabric, unit, idx) }))}>Compare fabrics</Link></div>
        <div class="tw">
          <table class="ut sp">
            <thead><tr><th class="l">Loom</th>{req.tiles.map((t) => <th>{t.type.name}{req.perSide === null ? <small>{fmt.int(t.perSide)} a side</small> : null}</th>)}</tr></thead>
            <tbody>
              {req.rows.map((r) => (
                <tr>
                  <td class="l"><b>{reqLabel(r)}</b><small>{r.sheddings.join(', ')}</small></td>
                  {r.cells.length ? r.cells.map((c) => (
                    <td>{[['warp', c.warp], ['weft', c.weft]].filter(([, a]) => a.state !== 'none').map(([s, a]) => <span class="ln">{cell(a, c.type)}<small>{s}</small></span>)}</td>
                  )) : <td class="why" colSpan={req.tiles.length}>{r.noRpm ? <FixLink fix={rpmFix(fabric.id, r.noRpm)}>Set the {fmt.int(r.width)} cm RPM</FixLink> : r.reason}</td>}
                </tr>
              ))}
              {!req.rows.length ? <tr><td class="l" colSpan={req.tiles.length + 1}>No loom of this unit can run this fabric.</td></tr> : null}
            </tbody>
          </table>
        </div>
        <p class="note">Spindles that keep one loom in TPM yarn, shortage included{req.perSide !== null ? `, ${fmt.int(req.perSide)} spindles a side` : ''}.{sp && sp.value !== null ? <> Profit per pick for each spindle: <b class={sp.value >= 0 ? 'up' : 'dn'}>{fmt.spin(sp.value)}</b>, {fmt.int(sp.spindles)} spindles on {sp.type.name}.</> : sp ? <> Profit for each spindle: <FixReason fix={sp.fix} unitId={unit.id} fabricId={fabric.id} text={sp.reason} />.</> : null}</p>
      </section>
      {sides.length ? (
        <Section header="What one TFO side twists a day">
          {sides.flatMap((t) => t.yarns.map((y) => (
            <Row label={y.yarn.name} sub={`${t.type.name}, ${fmt.int(t.perSide)} spindles${t.eff !== null ? `, ${pc(t.eff)} efficiency` : ''}`} value={y.kgPerSide === null ? <FixLink fix={speedFix(unit.id, y.yarn.id, t.type.id)}>{y.speed ? 'Speed incomplete' : 'Set speed'}</FixLink> : `${fmt.n(y.kgPerSide, 1)} kg`} />
          )))}
        </Section>
      ) : null}
    </>
  );
}

// ---------- pop-ups ----------
// Copy a fabric at a new reed space. Warp ends scale with RS; the sale rate is the one entered, or scaled with RS.
// The stored name stays, so the new RS shows on its own.
export function RsDuplicate({ id, fabric, open, onClose }) {
  const [rsIn, setRsIn] = useState('');
  const [priceIn, setPriceIn] = useState('');
  const [busy, setBusy] = useState(false);
  const here = useRef(false); // the pop-up closed while the copy was being made: he stays where he is (1.49.2)
  useEffect(() => { if (open) { setRsIn(''); setPriceIn(''); } here.current = open; return () => { here.current = false; }; }, [open]);
  const oldRs = num(fabric.reed_space_in);
  const newRs = num(rsIn);
  const price = num(priceIn);
  const plan = oldRs && newRs && newRs > 0 ? rsCopyPlan(id, newRs, price) : null;
  async function run() {
    if (!oldRs) return toast('Set the reed space on this fabric first', 'error');
    if (!newRs || newRs <= 0) return toast('Enter the new RS', 'error');
    setBusy(true);
    try {
      const nid = await duplicateForRs(id, newRs, price);
      if (here.current) { onClose(); go(`/fabric/${nid}`); }
    } catch (e) {
      toast(e.message, 'error');
    }
    setBusy(false);
  }
  return (
      <Sheet
        open={open}
        onClose={onClose}
        title="Duplicate for new RS"
        footer={oldRs ? <Button busy={busy} onClick={run}>Duplicate</Button> : null}
      >
        {oldRs ? (
          <>
            <Section header={fabric.name} footer={`Warp ends${price === null ? ' and sale rate' : ''} scale with RS. Everything else stays the same.`}>
              <NumField label="New RS" required value={rsIn} onInput={setRsIn} suffix="in" placeholder={String(oldRs)} autofocus />
              <NumField label="Sale rate" hint="optional" prefix="₹" value={priceIn} onInput={setPriceIn} placeholder={plan && plan.price !== null ? String(plan.price) : ''} />
            </Section>
            {plan ? (
              <Section header="New quality">
                <Row label="Name" value={fabricLabel({ name: plan.name, reed_space_in: newRs, finish: plan.fabric.finish })} />
                <Row label="RS" value={`${oldRs} → ${newRs} in`} />
                {plan.warp.map((w) => <Row label="Warp ends" sub={w.name} value={`${fmt.int(w.from)} → ${fmt.int(w.to)}`} />)}
                <Row label="Sale rate" value={plan.price === null ? '—' : `${fmt.rs(plan.price)} / m`} valueSub={price === null && plan.price !== null ? `scaled from ${fmt.rs(num(fabric.price))}` : undefined} />
              </Section>
            ) : null}
          </>
        ) : (
          <Section>
            <Row label="No reed space on this fabric" sub="Add the RS from Edit first." />
          </Section>
        )}
      </Sheet>
  );
}

function PhotoSheet({ photo, onClose }) {
  const [busy, setBusy] = useState(false);
  if (!photo) return null;
  return (
    <Sheet open={!!photo} onClose={onClose} title="Photo">
      <div class="photo-view"><PhotoImg photo={photo} size="full" /></div>
      <div class="actions">
        {!truthy(photo.is_cover) ? <Button kind="secondary" busy={busy} onClick={async () => { setBusy(true); try { await setCover(photo); onClose(); } catch (e) { toast(e.message, 'error'); } setBusy(false); }}>Set as cover</Button> : <Button kind="secondary" disabled>This is the cover photo</Button>}
        <Button kind="danger" busy={busy} onClick={async () => {
          if (!(await askConfirm({ title: 'Delete this photo?', text: 'It is removed for everyone.', yes: 'Delete photo', danger: true }))) return;
          setBusy(true);
          try {
            await deletePhoto(photo);
            onClose();
          } catch (e) {
            toast(e.message, 'error');
          }
          setBusy(false);
        }}>Delete photo</Button>
      </div>
    </Sheet>
  );
}

// ₹ switches under Detailed → Advanced (1.29.0): one per money group, each on its own. Basic has no ₹ at all.
export const MONEY_SWITCHES = [
  ['realisation', 'Realisation', 'Per pick and per m, with and without VATAV; profit per pick; spindle profitability'],
  ['sale', 'Sale rate', 'Sale rate, sale date, VATAV; the price line in WhatsApp and Copy text'],
  ['yarn', 'Yarn rates', 'Yarn rates and raw material cost tables'],
  ['costs', 'Costs', 'RM cost, RFD cost breakdown, unit cost per pick, profit per m'],
  ['loom', 'Loom realisation', '₹ per loom per day'],
  // not a ₹ switch (1.31.0): off, nothing tied to a unit goes in the file
  ['units', 'Unit-wise', 'Unit cost and profit, loom RPM and efficiency, looms, yarn-wise consumption, TFO and spindles, beam length'],
];
const MONEY_ONLY = MONEY_SWITCHES.filter(([k]) => k !== 'units');

function ExportSheet({ open, onClose, fabric, calc, idx }) {
  const [toDrive, setToDrive] = useState(backendMode() === 'sheet');
  const [busy, setBusy] = useState('');
  // Basic (no money at all) or Detailed (internal; every figure, or only the ₹ groups switched on under Advanced).
  // Back to Basic, Advanced closed and every switch on, each time the sheet opens.
  const [level, setLevel] = useState('basic');
  const [advanced, setAdvanced] = useState(false);
  const [sw, setSw] = useState({ ...DETAILED_ALL });
  useEffect(() => {
    if (open) {
      setLevel('basic');
      setAdvanced(false);
      setSw({ ...DETAILED_ALL });
      preloadExports().catch(() => {});
    }
  }, [open]);
  const detailed = level === 'detailed';
  // Basic carries no money anywhere; Detailed's WhatsApp and Copy text carry the price only with Sale rate on
  const text = whatsappText(fabric, calc, idx, detailed ? sw : NO_MONEY);
  const priced = detailed && sw.sale && calc.price !== null;
  const run = async (kind, fn) => {
    if (busy) return; // a second tap while the file is being made would share it again
    setBusy(kind);
    try {
      await fn();
    } catch (e) {
      if (e && e.name !== 'AbortError') toast(e.message || 'Export failed', 'error');
    }
    setBusy('');
  };
  const sheetMode = backendMode() === 'sheet';
  const onCount = MONEY_SWITCHES.filter(([k]) => sw[k]).length;
  // loom realisation is per unit, so it is not in the file with Unit-wise off
  const on = MONEY_ONLY.filter(([k]) => sw[k] && (k !== 'loom' || sw.units)).map(([, l]) => l.toLowerCase());
  const noUnits = sw.units ? '' : ' No unit-wise figures.';
  const detailedFooter = onCount === MONEY_SWITCHES.length
    ? 'Every figure, with costs, yarn rates and profit. Internal use only.'
    : on.length
      ? `Contains ₹: ${on.join(', ')}.${noUnits} Internal use only.`
      : sw.units
        ? 'Every ₹ switch is off: construction, consumption, looms and TFO only, no ₹ figures.'
        : 'No ₹ figures and no unit-wise figures: construction and consumption only.';
  return (
    <Sheet open={open} onClose={onClose} title={`Share ${fabric.name}`}>
      <Section header="Report" footer={detailed ? detailedFooter : 'No ₹ figures at all. Safe to send to anyone.'}>
        <div class="row"><div class="seg-fill"><Segmented label="Report" options={[{ value: 'basic', label: 'Basic' }, { value: 'detailed', label: 'Detailed' }]} value={level} onChange={setLevel} /></div></div>
        {detailed ? (
          <>
            <button type="button" class="row link-row" aria-expanded={advanced ? 'true' : 'false'} onClick={() => setAdvanced(!advanced)}>
              <span class="row-main row-label">Advanced</span>
              <span class="link">{advanced ? 'Hide' : onCount === MONEY_SWITCHES.length ? 'Choose what goes in' : `${onCount} of ${MONEY_SWITCHES.length} on`}</span>
            </button>
            {advanced ? MONEY_SWITCHES.map(([k, label, sub]) => (
              <div class="row money-switch">
                <div class="row-main"><div class="row-label">{label}</div><div class="row-sub">{sub}</div></div>
                <button type="button" class={`switch ${sw[k] ? 'on' : ''}`} aria-pressed={sw[k] ? 'true' : 'false'} aria-label={label} onClick={() => setSw((x) => ({ ...x, [k]: !x[k] }))}><span /></button>
              </div>
            )) : null}
          </>
        ) : null}
      </Section>
      <Section header={`${fabric.name} · ${calc.finish}`} footer={detailed ? (priced ? 'WhatsApp and Copy text add the price to the Basic text. Turn off Sale rate to leave it out.' : 'WhatsApp and Copy text send the Basic text, with no ₹ figures.') : null}>
        {detailed ? (
          <>
            <Row label="Detailed PDF" sub="Internal · key figures, every table, how each figure is worked out" onClick={() => run('dpdf', () => exportFabricPdfDetailed(fabric, calc, idx, { toDrive: sheetMode && toDrive, money: sw }))} value={busy === 'dpdf' ? <span class="spinner" /> : undefined} chevron={busy !== 'dpdf'} />
            <Row label="Detailed Excel" sub="The same sections on one sheet, numbers as numbers" onClick={() => run('dxlsx', () => exportFabricXlsxDetailed(fabric, calc, idx, { toDrive: sheetMode && toDrive, money: sw }))} value={busy === 'dxlsx' ? <span class="spinner" /> : undefined} chevron={busy !== 'dxlsx'} />
          </>
        ) : (
          <>
            <Row label="PDF spec sheet" sub="Photo, key figures, construction, warp and weft, no ₹ figures" onClick={() => run('pdf', () => exportFabricPdf(fabric, calc, idx, { toDrive: sheetMode && toDrive, money: NO_MONEY }))} value={busy === 'pdf' ? <span class="spinner" /> : undefined} chevron={busy !== 'pdf'} />
            <Row label="Excel sheet" sub="Construction, warp and weft, no ₹ figures" onClick={() => run('xlsx', () => exportFabricXlsx(fabric, calc, idx, { toDrive: sheetMode && toDrive, money: NO_MONEY }))} value={busy === 'xlsx' ? <span class="spinner" /> : undefined} chevron={busy !== 'xlsx'} />
          </>
        )}
        <Row label="WhatsApp message" sub={priced ? 'Contains price · Basic text with the price' : detailed ? 'Basic text, no ₹ figures' : 'Opens WhatsApp with the text below'} onClick={() => openWhatsAppText(text)} chevron />
        <Row label="Copy text" sub={priced ? 'Contains price · Basic text with the price' : detailed ? 'Basic text, no ₹ figures' : 'Paste it anywhere'} onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            toast('Copied');
          } catch {
            toast('Copy is not available here', 'error');
          }
        }} chevron />
      </Section>
      <Section footer={sheetMode ? 'Saves a copy of each PDF or Excel file in the Exports folder in your Drive.' : 'Available once your Google Sheet is connected.'}>
        {sheetMode ? <Toggle label="Also save to Drive folder" value={toDrive} onChange={setToDrive} /> : <Row label="Also save to Drive folder" value="Off" />}
      </Section>
      <Section header="WhatsApp text preview" flush>
        <div class="wa-bubble">{text}</div>
      </Section>
    </Sheet>
  );
}
