// Planner: an average day at a unit. Looms per quality per loom group → consumption of every yarn, realisation and
// profit. At a unit with a TFO division also TFO sides per TPM yarn per TFO type and yarn bought in → balance per
// TPM yarn (kg). "All units" adds up the latest saved plan of each unit (read-only).
// 1.49.0: the plan's figures in one green panel, then four parts: Looms, Reeds, TFO, Yarn. A quality is one line; tap it
// for its RPM, efficiency and reed. What is missing or short is one amber list, each with a button that goes there.
// The open plan is a working draft kept on this device; plans are saved by date to the Sheet (TfoBalancePlans/Lines).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { fmt, num } from '../calc.js';
import { deletePlan, duplicatePlan, getIndex, saveLoomRpmToMaster, savePlan, saveReedsToMaster, saveTfoRpmToMaster, toast, useStore, reviewInfo } from '../store.js';
import { reedCount, stockByWidth } from '../reeds.js';
import { local } from '../storage.js';
import { askConfirm } from '../confirm.js';
import { go } from '../router.js';
import { planReview, planReviewText } from '../rateReview.js';
import {
  cleanPlan, computePlan, defaultPlanName, emptyPlan, groupLabel, groupOptions, keys, linesToPlan,
  allUnitsRollup, planSig, planSummary, planToLines, plannerUnits, resetAll, todayIst, tpmYarns, usesWideRpm, withSetting,
  afterNewDefault, mainReed, qualityReeds, reedChoice, reedKey, reedUse, rowReeds, withRowReeds,
} from '../planner.js';
import { HelpButton } from './guide.jsx';
import { Badge, Button, Chip, Empty, Icon, IconButton, Link, NavBar, Page, Row, SearchPicker, Segmented, Sheet, Toggle, useWide } from '../ui.jsx';
import { Box, Count, Fd, Fixes, List, Pick, fp, fr } from '../parts.jsx';
import { scrollTo, scrollToEl, scroller } from '../scroller.js';
import { openFix } from './fixSheets.jsx';
import { SheetImport } from './sheetImport.jsx';

const KEY = 'fm.planner.v1';
export const ALL = 'all';

// ---------- the working draft, per unit, on this device ----------
function readStore() {
  const s = local.get(KEY, null);
  return s && typeof s === 'object' ? { unitId: s.unitId || '', drafts: s.drafts && typeof s.drafts === 'object' ? s.drafts : {}, part: s.part || 'looms', assignedOnly: !!s.assignedOnly, showMoney: s.showMoney !== false, allFigures: !!s.allFigures } : { unitId: '', drafts: {}, part: 'looms', assignedOnly: false, showMoney: true, allFigures: false };
}

const blankDraft = (unitId) => {
  const plan = emptyPlan(unitId);
  return { plan, planId: null, name: '', date: '', savedSig: planSig(plan) };
};

function normalDraft(d, unitId) {
  if (!d || !d.plan) return blankDraft(unitId);
  const plan = { ...emptyPlan(unitId), ...d.plan, unitId };
  return { plan, planId: d.planId || null, name: d.name || '', date: d.date || '', savedSig: d.savedSig ?? planSig(emptyPlan(unitId)) };
}

const parseSummary = (s) => {
  try {
    const v = JSON.parse(s || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
};

const kg = (v, dp = 1) => (v === null || v === undefined ? '—' : `${fmt.n(v, dp)} kg`);
const signedKg = (v) => (v === null || v === undefined ? '—' : `${v > 0.05 ? '+' : v < -0.05 ? '−' : ''}${fmt.n(Math.abs(v), 1)} kg`);
const mtr = (v) => (v === null || v === undefined ? '—' : `${fmt.int(v)} m`);
const rs0 = (v) => fr(v, 0);
const n0 = (v) => fmt.n(v, v % 1 ? 1 : 0);
const plural = (n, one, many = `${one}s`) => `${fmt.int(n)} ${n === 1 ? one : many}`;

// ---------- inputs ----------
// A number box that keeps what you type while it has focus (so clearing it to type a new value does not snap back).
function NumBox({ value, onChange, label, placeholder, need, edited, focusKey, pendingFocus }) {
  const ref = useRef(null);
  const [text, setText] = useState(null);
  useEffect(() => {
    if (focusKey && pendingFocus && pendingFocus.current === focusKey) {
      pendingFocus.current = null;
      setTimeout(() => {
        if (ref.current) {
          ref.current.focus();
          ref.current.select();
        }
      }, 80);
    }
  }, []);
  const shown = text !== null ? text : value === null || value === undefined ? '' : String(value);
  return (
    <input
      ref={ref}
      class={`pbox ${edited ? 'edited' : ''} ${need ? 'need' : ''}`}
      type="text"
      inputmode="decimal"
      aria-label={label}
      placeholder={placeholder}
      value={shown}
      onFocus={(e) => setText(e.currentTarget.value)}
      onInput={(e) => {
        const v = e.currentTarget.value;
        setText(v);
        onChange(v);
      }}
      onBlur={() => setText(null)}
    />
  );
}

// ---------- the screen ----------
export function Planner() {
  const st = useStore();
  const idx = getIndex();
  const wide = useWide();
  const units = plannerUnits(idx);
  const [store, setStore] = useState(readStore);
  const showAll = units.length > 1 && store.unitId === ALL;
  const unitId = units.some((u) => u.id === store.unitId) ? store.unitId : units[0] ? units[0].id : '';
  const draft = normalDraft(store.drafts[unitId], unitId);
  const savedPlans = (idx.tables.TfoBalancePlans || []).filter((p) => p.unit_id === unitId);
  const planRow = draft.planId ? savedPlans.find((p) => p.id === draft.planId) || null : null;
  const plan = draft.plan;
  const model = useMemo(() => computePlan(plan, idx), [plan, idx]);
  // reeds (1.43.0): separate from computePlan, so no other figure changes
  const reeds = useMemo(() => reedUse(plan, idx), [plan, idx]);
  const [reedSheet, setReedSheet] = useState(null); // row key whose reeds are being chosen
  const [reedMaster, setReedMaster] = useState(null); // { key, count } for Save to master
  const unsaved = planSig(plan) !== draft.savedSig || (draft.planId && !planRow);
  const [sheet, setSheet] = useState(null); // 'save' | 'plans' | 'export' | 'more' | 'import'
  const pendingFocus = useRef(null);
  const part = store.part;
  const [openRow, setOpenRow] = useState(''); // the one quality, TFO yarn or TFO type whose boxes are open
  const setPart = (v) => {
    setStore((x) => ({ ...x, part: v }));
    // keep the part switch where it is when the new part is shorter or longer
    requestAnimationFrame(() => { const b = scroller(), n = document.querySelector('.ptabs'); if (b && n && b.scrollTop > Number(n.dataset.y)) scrollTo(Number(n.dataset.y)); });
  };
  // go to a box that needs a figure: its part, its row open, the box ready to type in
  const goTo = (v, row, id) => {
    setStore((x) => ({ ...x, part: v }));
    setOpenRow(row);
    setTimeout(() => { const el = document.getElementById(id); if (el) { scrollToEl(el, { gap: 120 }); el.focus(); } }, 80);
  };
  // go to a card or a row (opened when row is given), just under the part switch, also when its part is already open
  const show = (v, id, row) => {
    setStore((x) => ({ ...x, part: v }));
    if (row) setOpenRow(row);
    setTimeout(() => scrollToEl(document.getElementById(id), { gap: 64 }), 80);
  };
  // A tap or a figure typed in a row can lengthen or shorten what is above it (things to fix, the TPM balance, another
  // open row). The control just used stays where it was on the screen, so the next tap lands on it. Chrome does part of
  // this by itself and an iPhone does not, so it is done here for both (overflow-anchor is off on this screen).
  const held = useRef(null);
  const hold = (e) => {
    const row = e.target.closest && e.target.closest('.lr'), el = row && e.target.closest('button, input');
    // the row stands in when the control goes away with the tap (Reset)
    const now = el ? [el, row].map((x) => ({ x, top: x.getBoundingClientRect().top })) : null;
    held.current = now;
    if (now) setTimeout(() => { if (held.current === now) held.current = null; }, 60);
  };
  useLayoutEffect(() => {
    const box = scroller(), h = (held.current || []).find((k) => k.x.isConnected);
    if (!h || !box) return;
    const by = h.x.getBoundingClientRect().top - h.top;
    if (Math.abs(by) >= 1) box.scrollTop += by;
  });

  useEffect(() => local.set(KEY, store), [store]);

  const setDraft = (patch) => setStore((s) => {
    const cur = normalDraft(s.drafts[unitId], unitId);
    const next = typeof patch === 'function' ? patch(cur) : { ...cur, ...patch };
    return { ...s, unitId, drafts: { ...s.drafts, [unitId]: next } };
  });
  const setPlan = (fn) => setDraft((d) => ({ ...d, plan: fn(d.plan) }));

  if (!units.length) {
    return (
      <Page cls="planner">
        <NavBar large title="Planner" right={<HelpButton screen="planner" />} />
        <Empty title={st.status.loading ? 'Loading…' : 'No unit has loom groups yet'} text={st.status.loading ? '' : 'Open a unit on the Units tab, tap Edit and add its loom groups. The unit then shows here.'} />
      </Page>
    );
  }

  const unitPicker = units.length > 1
    ? <Pick label="Unit" value={showAll ? ALL : unitId} options={[...units.map((u) => ({ value: u.id, label: u.name })), { value: ALL, label: 'All units' }]} onChange={(v) => { setOpenRow(''); setStore((s) => ({ ...s, unitId: v })); }} />
    : null;
  const showMoney = store.showMoney !== false;
  const moneyChip = <Chip on={showMoney} onClick={() => setStore((x) => ({ ...x, showMoney: !showMoney }))}>{showMoney ? '₹ shown' : '₹ hidden'}</Chip>;

  if (showAll) return <AllUnits idx={idx} showMoney={showMoney} chips={<div class="chips">{unitPicker}{moneyChip}</div>} onOpenUnit={(id) => setStore((s) => ({ ...s, unitId: id }))} />;

  // ----- edits -----
  const addLoom = (groupId, fabricId) => {
    if (!fabricId) return;
    pendingFocus.current = `looms:${fabricId}:${groupId}`;
    setPlan((p) => (p.looms.some((r) => r.fabricId === fabricId && r.groupId === groupId) ? p : { ...p, looms: [...p.looms, { fabricId, groupId, looms: '' }] }));
  };
  const setLooms = (fabricId, groupId, v) => setPlan((p) => ({ ...p, looms: p.looms.map((r) => (r.fabricId === fabricId && r.groupId === groupId ? { ...r, looms: v } : r)) }));
  const removeLoom = (fabricId, groupId) => setPlan((p) => {
    const settings = { ...p.settings };
    delete settings[keys.rpm(fabricId, groupId)];
    delete settings[keys.eff(fabricId, groupId)];
    const soldAs = { ...p.soldAs };
    delete soldAs[`${fabricId}:${groupId}`];
    // a removed row takes its reed lines with it (1.43.0)
    const reedLines = { ...(p.reeds || {}) };
    delete reedLines[reedKey(fabricId, groupId)];
    return { ...p, settings, soldAs, reeds: reedLines, looms: p.looms.filter((r) => !(r.fabricId === fabricId && r.groupId === groupId)) };
  });
  const setSoldAs = (k, v) => setPlan((p) => {
    const soldAs = { ...p.soldAs };
    if (v === 'rfd') soldAs[k] = 'rfd';
    else delete soldAs[k];
    return { ...p, soldAs };
  });
  const addSide = (typeId, yarnId) => {
    if (!yarnId) return;
    pendingFocus.current = `sides:${yarnId}:${typeId}`;
    setPlan((p) => (p.sides.some((r) => r.yarnId === yarnId && r.typeId === typeId) ? p : { ...p, sides: [...p.sides, { yarnId, typeId, sides: '' }] }));
  };
  const setSides = (yarnId, typeId, v) => setPlan((p) => ({ ...p, sides: p.sides.map((r) => (r.yarnId === yarnId && r.typeId === typeId ? { ...r, sides: v } : r)) }));
  const removeSide = (yarnId, typeId) => setPlan((p) => {
    const settings = { ...p.settings };
    delete settings[keys.tfoRpm(yarnId, typeId)];
    return { ...p, settings, sides: p.sides.filter((r) => !(r.yarnId === yarnId && r.typeId === typeId)) };
  });
  const addReceipt = (yarnId) => {
    if (!yarnId) return;
    pendingFocus.current = `rec:${yarnId}`;
    setPlan((p) => (p.receipts.some((r) => r.yarnId === yarnId) ? p : { ...p, receipts: [...p.receipts, { yarnId, kg: '' }] }));
  };
  const setReceipt = (yarnId, v) => setPlan((p) => ({ ...p, receipts: p.receipts.map((r) => (r.yarnId === yarnId ? { ...r, kg: v } : r)) }));
  const removeReceipt = (yarnId) => setPlan((p) => ({ ...p, receipts: p.receipts.filter((r) => r.yarnId !== yarnId) }));
  const setSetting = (s) => (raw) => setPlan((p) => withSetting(p, s.key, raw, s.master));

  // Save to master (1.39.0): an RPM edited in the plan becomes the master value for everyone; the plan's own edit is then
  // dropped, so the box reads the (new) master. Other saved plans keep their own edits.
  const unitName = (idx.unitsById[unitId] || {}).name || 'this unit';
  async function loomRpmToMaster(q, group, s) {
    const field = usesWideRpm(group) ? 'loom_rpm_dp' : 'loom_rpm';
    const names = q.members.map((m) => m.name).join(', ');
    const which = field === 'loom_rpm_dp' ? 'double panna RPM (used on 280 cm looms)' : 'single panna RPM';
    const ok = await askConfirm({
      title: `Save ${n0(s.value)} RPM to master?`,
      text: `${names} ${q.members.length === 1 ? 'gets' : 'get'} a ${which} of ${n0(s.value)}, for everyone. ${s.master === null ? 'There is no master RPM now.' : `The master is ${n0(s.master)} now.`} The fabric page, shares and plans that don't set their own RPM use it.`,
      yes: `Save ${n0(s.value)} RPM to master`,
    });
    if (!ok) return;
    try {
      await saveLoomRpmToMaster(q.members.map((m) => m.id), field, s.value);
      setPlan((p) => withSetting(p, s.key, '', null));
    } catch (e) {
      toast(e.message || 'Could not save the loom RPM', 'error');
    }
  }
  async function tfoRpmToMaster(yarn, type, s) {
    const ok = await askConfirm({
      title: `Save ${n0(s.value)} TFO RPM to master?`,
      text: `${yarn.name} on ${type.name} at ${unitName} gets a TFO speed of ${n0(s.value)} RPM (already × 2), for everyone. ${s.master === null ? 'There is no master speed now.' : `The master is ${n0(s.master)} now.`} Every fabric using this yarn at ${unitName} moves.`,
      yes: `Save ${n0(s.value)} RPM to master`,
    });
    if (!ok) return;
    try {
      await saveTfoRpmToMaster(unitId, yarn.id, type.id, s.value);
      setPlan((p) => withSetting(p, s.key, '', null));
    } catch (e) {
      toast(e.message || 'Could not save the TFO speed', 'error');
    }
  }

  // Reeds (1.43.0, design 7.4): a reed chosen in the plan saved to master for every fabric of the quality.
  async function saveAllReeds() {
    const list = reeds.notInMaster;
    if (!list.length) return;
    const firstOf = new Map();
    for (const x of list) if (!firstOf.has(x.q.id)) firstOf.set(x.q.id, x.count);
    const lines = list.map((x) => {
      const qr = qualityReeds(x.q, idx);
      const asDef = qr.def === null && firstOf.get(x.q.id) === x.count;
      return `${x.q.label}: ${x.count} ${asDef ? 'as its default reed' : 'as another reed'}`;
    });
    const ok = await askConfirm({
      title: `Save ${list.length} ${list.length === 1 ? 'reed' : 'reeds'} to master?`,
      text: `${lines.join('; ')}. A fabric with no reed gets it as its default; a fabric that has one gets it as another reed. Ends per dent stays blank. For everyone.`,
      yes: `Save ${list.length} ${list.length === 1 ? 'reed' : 'reeds'}`,
    });
    if (!ok) return;
    // the plan's rows are handled before the save (7.4), and put back if the save fails
    const before = plan.reeds || {};
    setPlan((p) => [...firstOf.entries()].reduce((acc, [qid, c]) => {
      const q = list.find((x) => x.q.id === qid).q;
      return qualityReeds(q, idx).def === null ? afterNewDefault(acc, qid, null, c) : acc;
    }, p));
    try {
      await saveReedsToMaster(list.map((x) => ({ fabricIds: x.q.members.map((m) => m.id), count: x.count, asDefault: false })));
    } catch (e) {
      setPlan((p) => ({ ...p, reeds: before }));
      toast(e.message || 'Could not save the reeds', 'error');
    }
  }

  const openSaved = (row) => {
    const lines = (idx.tables.TfoBalanceLines || []).filter((l) => l.plan_id === row.id);
    const p = cleanPlan(linesToPlan(unitId, lines), idx);
    setDraft({ plan: p, planId: row.id, name: row.name || '', date: String(row.plan_date || '').slice(0, 10), savedSig: planSig(p) });
    setSheet(null);
    scrollTo(0);
  };

  const nSettings = Object.keys(plan.settings || {}).length;
  const resetSettings = async () => {
    if (await askConfirm({ title: 'Reset all settings?', text: `Every edited setting in this plan (${nSettings}) goes back to the master value. Looms, sides and receipts stay.`, yes: 'Reset all settings' })) setPlan(resetAll);
  };
  const clearPlan = async () => {
    if (await askConfirm({ title: 'Clear the plan?', text: 'This empties the working plan on this device: looms, sides, receipts and edited settings. Saved plans are not touched.', yes: 'Clear plan', danger: true })) setDraft(blankDraft(unitId));
  };
  const hasInputs = plan.looms.length || plan.sides.length || plan.receipts.length || nSettings;
  const t = model.totals;
  const hasTfo = model.hasTfo;
  // how many planned looms each kind of figure covers (no change to any figure)
  const plannedRows = model.groups.flatMap((g) => g.rows).filter((r) => r.looms > 0);
  const rateLooms = plannedRows.filter((r) => r.mPerDay !== null).reduce((a, r) => a + r.looms, 0);
  const moneyPart = partOf(t.realLooms, t.looms);
  const ratePart = partOf(rateLooms, t.looms);

  // Four headline figures; the rest open with All figures. warn: what a figure leaves out, or what is short.
  const fig = {
    real: { t: 'Realisation a day', v: rs0(t.plantRealisation), warn: moneyPart, s: !t.realLooms ? 'needs looms with a sale rate' : '' },
    profit: { t: 'Profit a day', v: rs0(t.plantProfit), warn: moneyPart, s: t.costPerPick === null ? 'needs the cost per pick' : '', neg: t.plantProfit < 0 },
    looms: { t: 'Looms planned', v: `${fmt.int(t.looms)} of ${fmt.int(t.capacity)}`, warn: t.looms > t.capacity ? 'more than the unit has' : '', s: t.looms < t.capacity ? `${fmt.int(t.capacity - t.looms)} free` : '' },
    net: { t: 'TPM yarn, net a day', v: signedKg(t.net), neg: t.net < -0.05, warn: [t.short ? `${fmt.int(t.short)} of ${plural(model.balance.length, 'yarn')} short` : '', ratePart ? `from ${ratePart}` : ''].filter(Boolean).join(', ') },
    yarn: { t: 'Yarn used a day', v: kg(t.yarnKg, 0), warn: ratePart },
    prod: { t: 'Metres a day', v: mtr(t.metresPerDay), warn: ratePart },
    avgloom: { t: 'Loom a day, average', v: rs0(t.avgLoomRealisation), warn: moneyPart },
    avgprofit: { t: 'Profit a loom a day', v: rs0(t.avgLoomProfit), warn: moneyPart, neg: t.avgLoomProfit < 0 },
    avgpick: { t: 'Average ₹ per pick', v: fp(t.avgPerPick), warn: moneyPart, s: moneyPart ? '' : 'with VATAV' },
    ppp: { t: 'Profit per pick, average', v: fp(t.avgProfitPerPick), warn: moneyPart, neg: t.avgProfitPerPick < 0 },
    cpp: { t: 'Cost per pick here', v: fp(t.costPerPick) },
    tpmc: { t: 'TPM yarn used a day', v: kg(t.tpmConsumption, 0), warn: ratePart },
    tfo: { t: 'TFO makes a day', v: kg(t.tfoOutput, 0) },
    out: { t: 'Received a day', v: kg(t.received, 0) },
  };
  const money = ['real', 'profit', 'avgloom', 'avgprofit', 'avgpick', 'ppp', 'cpp'], tfoOnly = ['net', 'tpmc', 'tfo', 'out'];
  const keysShown = ['real', 'profit', 'looms', 'net', 'yarn', 'prod', 'avgloom', 'avgprofit', 'avgpick', 'ppp', 'cpp', 'tpmc', 'tfo', 'out'].filter((k) => (showMoney || !money.includes(k)) && (hasTfo || !tfoOnly.includes(k)));
  const head = keysShown.slice(0, 4).map((k) => fig[k]), rest = keysShown.slice(4).map((k) => fig[k]);

  const review = showMoney ? planReview(model, idx, reviewInfo(idx).now, reviewInfo(idx).days) : [];
  const fixes = planFixes({ model, reeds, showMoney, unitId, goTo, show, saveAllReeds });
  const partProps = { model, reeds, plan, idx, wide, unitId, showMoney, openRow, setOpenRow, pendingFocus, setSetting, unitName };
  const planText = `${units.length === 1 ? `${unitName}: ` : ''}${planRow ? `${planRow.name || 'Plan'}, ${fmt.date(planRow.plan_date)}` : 'working plan, not saved yet'}`.replace(/^w/, 'W');

  return (
    <Page cls="planner">
      <NavBar
        large
        title="Planner"
        sub={<span class="plan-state">{planText}{planRow ? <span class={unsaved ? 'warnt' : ''}>{unsaved ? ', unsaved changes' : ', saved'}</span> : null}</span>}
        right={(
          <>
            <HelpButton screen="planner" />
            {wide ? (
              <>
                <button type="button" class="btn sm secondary" onClick={() => setSheet('import')}><Icon.camera size={18} />Import sheet photo</button>
                <button type="button" class="btn sm secondary" onClick={() => setSheet('plans')}><Icon.folder size={18} />Saved plans</button>
                <button type="button" class="btn sm secondary" onClick={() => setSheet('export')}><Icon.share size={18} />Share</button>
              </>
            ) : <IconButton label="More: saved plans, share, clear" onClick={() => setSheet('more')}><Icon.dots /></IconButton>}
            <button type="button" class="btn sm" onClick={() => setSheet('save')}>Save</button>
          </>
        )}
      >
        <div class="chips">
          {unitPicker}
          {moneyChip}
          {wide ? null : <button type="button" class="chip" onClick={() => setSheet('import')}><Icon.camera size={18} />Import</button>}
          {nSettings ? <button type="button" class="chip" onClick={resetSettings}>Reset {plural(nSettings, 'edit')}</button> : null}
          {wide ? <button type="button" class="chip" disabled={!hasInputs && !planRow} onClick={clearPlan}>Clear plan</button> : null}
        </div>
      </NavBar>

      <Figures head={head} rest={rest} all={store.allFigures} onAll={() => setStore((x) => ({ ...x, allFigures: !x.allFigures }))} />
      <Fixes items={fixes} fold />

      <nav class="ptabs" aria-label="Parts of the plan" ref={(e) => { if (e && e.previousElementSibling && e.parentElement) { const b = e.previousElementSibling; e.dataset.y = b.offsetTop + b.offsetHeight - e.parentElement.offsetTop + 4; } }}>
        <Segmented label="Parts of the plan" options={[{ value: 'looms', label: 'Looms' }, { value: 'reeds', label: 'Reeds' }, { value: 'tfo', label: 'TFO' }, { value: 'yarn', label: 'Yarn' }]} value={PARTS.includes(part) ? part : 'looms'} onChange={setPart} />
      </nav>
      <div onClickCapture={hold} onInputCapture={hold}>
        {part === 'reeds' ? <ReedsPart {...partProps} />
          : part === 'tfo' ? <TfoPart {...partProps} onAdd={addSide} onSides={setSides} onRemove={removeSide} onRpmToMaster={tfoRpmToMaster} onAddReceipt={addReceipt} onReceipt={setReceipt} onRemoveReceipt={removeReceipt} />
            : part === 'yarn' ? <YarnPart {...partProps} />
              : <LoomsPart {...partProps} assignedOnly={store.assignedOnly} setAssignedOnly={(v) => setStore((x) => ({ ...x, assignedOnly: v }))} onAdd={addLoom} onLooms={setLooms} onRemove={removeLoom} onSoldAs={setSoldAs} onRpmToMaster={loomRpmToMaster} onReeds={(key) => setReedSheet(key)} onReedMaster={(key, count) => setReedMaster({ key, count })} />}
      </div>
      {review.length ? <p class="note">{planReviewText(review, reviewInfo(idx).days)}. <Link onClick={() => go('/yarns/review')}>Check them</Link></p> : null}

      <Sheet open={sheet === 'more'} onClose={() => setSheet(null)} title="This plan">
        <List>
          <Row lead={<Icon.folder size={20} />} label="Saved plans" chevron onClick={() => setSheet('plans')} />
          <Row lead={<Icon.share size={20} />} label="Share this plan" sub="PDF or Excel, with or without ₹" chevron onClick={() => setSheet('export')} />
          <Row lead={<Icon.camera size={20} />} label="Import a sheet photo" chevron onClick={() => setSheet('import')} />
          {hasInputs || planRow ? <Row lead={<Icon.trash size={20} />} label="Clear plan" danger onClick={() => { setSheet(null); clearPlan(); }} /> : null}
        </List>
      </Sheet>
      <ReedSheet open={!!reedSheet && !!reeds.rows[reedSheet]} onClose={() => setReedSheet(null)} row={reedSheet ? reeds.rows[reedSheet] : null} reeds={reeds} plan={plan} unitId={unitId} idx={idx} setPlan={setPlan} />
      <ReedMasterSheet target={reedMaster && reeds.rows[reedMaster.key] ? { ...reedMaster, row: reeds.rows[reedMaster.key] } : null} onClose={() => setReedMaster(null)} plan={plan} setPlan={setPlan} />
      <SaveSheet open={sheet === 'save'} onClose={() => setSheet(null)} draft={draft} planRow={planRow} unitId={unitId} model={model} onSaved={(d) => setDraft(d)} />
      <PlansSheet open={sheet === 'plans'} onClose={() => setSheet(null)} idx={idx} unitId={unitId} hasTfo={hasTfo} plans={savedPlans} currentId={planRow ? planRow.id : null} unsaved={!!(unsaved && hasInputs)} showMoney={showMoney} onOpen={openSaved} onDeleted={(id) => { if (id === draft.planId) setDraft((d) => ({ ...d, planId: null, savedSig: '' })); }} />
      <ExportSheet open={sheet === 'export'} onClose={() => setSheet(null)} model={model} reeds={reeds} planRow={planRow} unsaved={unsaved} showMoney={showMoney} />
      <SheetImport
        open={sheet === 'import'}
        onClose={() => setSheet(null)}
        idx={idx}
        unitId={unitId}
        list={model.qualities}
        plan={plan}
        onApply={(next, n) => {
          // an imported day is a new plan: Save offers today's date and a new name
          setDraft((d) => ({ ...d, plan: next, planId: null, name: '', date: '', savedSig: '' }));
          scrollTo(0);
          toast(`Imported ${n.qualities} ${n.qualities === 1 ? 'quality' : 'qualities'}, ${n.looms} looms${n.stopped ? ` · ${n.stopped} stopped` : ''}. Save to keep it.`);
        }}
      />
    </Page>
  );
}

const PARTS = ['looms', 'reeds', 'tfo', 'yarn'];
const domId = (k) => `box-${k.replace(/[^\w-]/g, '_')}`;

// Looms planned vs looms a figure covers: money needs RPM, efficiency and a price; kg and metres need RPM and efficiency.
export function partOf(covered, total) {
  return total > 0 && covered < total ? `${fmt.int(covered)} of ${fmt.int(total)} looms` : '';
}

// The plan's answer: four figures, the rest behind "All figures".
function Figures({ head, rest, all, onAll }) {
  const F = (x) => <div><dt>{x.t}</dt><dd class={x.neg ? 'neg' : ''}>{x.v}</dd>{x.warn ? <small>{x.warn}</small> : x.s ? <small class="soft">{x.s}</small> : null}</div>;
  return (
    <div class="answer flat plan">
      <dl class="pf">{head.map(F)}</dl>
      {all && rest.length ? <dl class="pm">{rest.map(F)}</dl> : null}
      {rest.length ? <button type="button" class="more" aria-expanded={all ? 'true' : 'false'} onClick={onAll}>{all ? 'Fewer figures' : 'All figures'}</button> : null}
    </div>
  );
}

// What the plan leaves out or is short of, as one list. Worst first; each with a button that goes to it.
function planFixes({ model, reeds, showMoney, unitId, goTo, show, saveAllReeds }) {
  const n = model.notes, idx = getIndex(), out = [];
  const rowKey = (r) => reedKey(r.fabricId, r.group.id);
  const where = (r) => `${r.q.label} on ${groupLabel(r.group)}`;
  for (const g of model.groups) if (g.over) out.push({ bad: true, t: `${groupLabel(g.group)}: ${fmt.int(g.used)} looms planned, only ${fmt.int(g.capacity)} there`, a: 'Show', run: () => show('looms', domId(`group-${g.group.id}`)) });
  for (const r of n.needRpm) out.push({ t: `${where(r)} has no RPM, so its ${plural(r.looms, 'loom')} ${r.looms === 1 ? 'is' : 'are'} left out`, a: 'Enter RPM', run: () => goTo('looms', rowKey(r), domId(`rpm-${rowKey(r)}`)) });
  for (const r of n.needEff) out.push({ t: `${where(r)} has no loom efficiency, so it is left out`, a: 'Enter it', run: () => goTo('looms', rowKey(r), domId(`eff-${rowKey(r)}`)) });
  for (const x of model.types) if (x.over) out.push({ bad: true, t: `${x.type.name}: ${fmt.int(x.used)} sides planned, only ${fmt.int(x.avail.value)} there`, a: 'Show', run: () => show('tfo', domId(`type-${x.type.id}`)) });
  for (const r of n.needTfo) out.push({ t: `${r.yarn.name} on ${r.type.name} has no TFO RPM, so its output is left out`, a: 'Enter RPM', run: () => goTo('tfo', `tfo:${r.yarn.id}:${r.type.id}`, domId(`tfo-${r.yarn.id}-${r.type.id}`)) });
  if (showMoney) {
    const seen = new Set();
    for (const r of n.noReal) {
      const name = r.q.label + (r.soldAs === 'rfd' && r.q.both ? ' (RFD)' : '');
      if (seen.has(name)) continue;
      seen.add(name);
      out.push({ t: `${name} has no sale rate or cost, so it is left out of the ₹ figures`, a: 'Open', run: () => go(`/fabric/${(r.record || { id: r.fabricId }).id}`) });
    }
    if (n.noCost) out.push({ t: `${model.unit ? model.unit.name : 'This unit'} has no cost per pick, so profit is not shown`, a: 'Set it', run: () => go(`/unit/${unitId}/edit`) });
  }
  for (const y of n.noCount) out.push({ t: `${y.name} has no count, so it is left out of the kg`, a: 'Edit yarn', run: () => go(`/yarn/${y.id}/edit`) });
  for (const w of reeds.widths) {
    for (const l of w.lines) {
      const stock = () => openFix({ kind: 'stock', unitId, width: w.width, count: l.count });
      if (l.short) out.push({ bad: true, t: `Reed ${l.count}, ${fmt.int(w.width)} cm: ${fmt.int(l.used)} needed, ${fmt.int(l.stock)} in stock`, a: 'Stock', run: stock });
      else if (l.noStock) out.push({ t: `Reed ${l.count}, ${fmt.int(w.width)} cm: no stock entered`, a: 'Stock', run: stock });
    }
    if (w.noReed) {
      const first = model.groups.filter((g) => num(g.group.reed_width_cm) === w.width).flatMap((g) => g.rows).find((r) => r.looms > 0 && (reeds.rows[rowKey(r)] || {}).mode === 'none');
      out.push({ t: `${fmt.int(w.width)} cm: ${plural(w.noReed.looms, 'loom')} with no reed (${w.noReed.qualities.join(', ')})`, a: 'Show', run: () => (first ? show('looms', domId(`row-${rowKey(first)}`), rowKey(first)) : show('looms', '')) });
    }
  }
  const m = reeds.notInMaster.length;
  if (m) out.push({ t: `${plural(m, 'reed')} not in master: ${reeds.notInMaster.map((x) => `${x.count} for ${x.q.label}`).join(', ')}`, a: 'Save all', run: saveAllReeds });
  for (const b of model.balance || []) if (b.balance < -0.05) out.push({ bad: true, t: `${b.yarn.name}: short by ${kg(-b.balance)} a day`, a: 'TFO', run: () => show('tfo', domId('balance')) });
  const tp = idx.tempPrices || {};
  const temps = [...new Set(model.groups.flatMap((g) => g.rows).filter((r) => r.looms > 0 && r.record && tp[r.record.id]).map((r) => `${r.record.name} ${fmt.rs(tp[r.record.id])}/m`))];
  if (showMoney && temps.length) out.push({ t: `A tried sale rate is in these figures, on this device only: ${temps.join(', ')}` });
  return out;
}

// A box that starts from the master figure. Edited: the master figure and a Reset show beside its name.
function SetBox({ s, id, name, label, post, onChange, onEdit, onSave }) {
  const [text, setText] = useState(null);
  const shown = text !== null ? text : s.value === null || s.value === undefined ? '' : String(s.value);
  return (
    <div class="fd">
      <span>{name}{s.edited ? <small>{s.master === null ? 'no master' : `master ${n0(s.master)}`} · <Link label={`Reset ${label}`} onClick={() => { setText(null); onChange(''); }}>Reset</Link></small> : null}
        {s.edited && onSave && s.value !== null && s.value > 0 ? <small><Link label={`Save ${label} to master`} onClick={onSave}>Save to master</Link></small> : null}
      </span>
      <Box id={id} label={label} post={post} bad={s.missing} ph={s.missing ? 'Enter' : ''} value={shown} onFocus={(e) => setText(e.currentTarget.value)} onBlur={() => setText(null)} onInput={(v) => { if (onEdit) onEdit(); setText(v); onChange(v); }} />
    </div>
  );
}
// − and + for looms or TFO sides; takes the focus when its row was just added.
function PlanCount({ label, value, onChange, focusKey, pendingFocus }) {
  const ref = useRef(null);
  useEffect(() => {
    if (pendingFocus.current !== focusKey) return;
    pendingFocus.current = null;
    setTimeout(() => { if (ref.current) ref.current.focus(); }, 80);
  }, []);
  return <Count label={label} value={value} onChange={onChange} inputRef={ref} />;
}
const Cap = ({ used, total, over }) => <div class="cap" aria-hidden="true"><i class={over ? 'over' : ''} style={{ width: `${Math.min(100, total ? (used / total) * 100 : used ? 100 : 0)}%` }} /></div>;

// ---------- Looms ----------
const AGAIN = 'again:'; // Add quality value for a quality already in the loom group (1.43.1)
const reedPlural = (n) => plural(n, 'loom');
const pannaText = (r) => (r.panna === 2 ? 'double panna' : 'single panna');

function LoomsPart({ model, reeds, idx, unitId, showMoney, openRow, setOpenRow, pendingFocus, setSetting, assignedOnly, setAssignedOnly, onAdd, onLooms, onRemove, onSoldAs, onRpmToMaster, onReeds, onReedMaster }) {
  if (!model.groups.length) return <Empty title="No looms in this unit" text="Add loom groups on the unit page first." action={<Button onClick={() => go(`/unit/${unitId}/edit`)}>Edit the unit</Button>} />;
  return (
    <div class="pgrid">
      {model.groups.map((b) => {
        const g = b.group, name = groupLabel(g);
        const opts = groupOptions(model.qualities, g, idx, { assignedOnly, unitId, exclude: b.rows.map((r) => r.fabricId) });
        const label = (q) => `${q.label}, ${q.fabric.weave || 'Plain'}${q.both ? ', greige and RFD' : ''}`;
        // a quality already in this group stays in the list (1.43.1): picking it opens its row's reed pop-up, so the same
        // quality can run on another reed. One row per quality and loom group stays the rule.
        const again = b.rows.map((r) => ({ value: `${AGAIN}${r.fabricId}`, label: `${label(r.q)}: add on another reed` }));
        const options = [
          ...(opts.tpm.length ? [{ group: 'Uses TPM yarn', options: opts.tpm.map((q) => ({ value: q.id, label: label(q) })) }] : []),
          ...(opts.other.length ? [{ group: 'Other qualities', options: opts.other.map((q) => ({ value: q.id, label: label(q) })) }] : []),
          ...(again.length ? [{ group: 'Already in this group', options: again }] : []),
        ];
        const pick = (v) => {
          if (v && v.startsWith(AGAIN)) onReeds(reedKey(v.slice(AGAIN.length), g.id));
          else onAdd(g.id, v);
        };
        return (
          <section class="section" id={domId(`group-${g.id}`)}>
            <div class="sec-h"><h2>{name}</h2><span class={b.over ? 'dn' : 'mut'}>{fmt.int(b.used)} of {b.capacity === null ? '—' : fmt.int(b.capacity)} looms</span></div>
            <div class="card">
              <Cap used={b.used} total={b.capacity} over={b.over} />
              {b.rows.map((r) => {
                const key = reedKey(r.fabricId, g.id), rr = reeds.rows[key], open = openRow === key || r.rpm.missing || r.eff.missing, tail = `${r.q.label} ${name}`;
                const reedText = !rr || rr.mode === 'none' ? 'no reed' : `reed ${rr.parts.map((x) => x.count).join(' + ')}`;
                const shorts = rr ? rr.parts.filter((x) => x.short).map((x) => x.count) : [];
                const reedBad = [shorts.length ? (rr.parts.length > 1 ? `, ${shorts.join(' and ')} short` : ' short') : '', rr && rr.over > 0 ? `, ${reedPlural(rr.over)} too many` : '', rr && rr.mode === 'split' && rr.missing > 0 ? `, ${reedPlural(rr.missing)} without a reed` : ''].join('');
                const reedAmb = rr && rr.parts.some((x) => !x.inMaster) ? ', not in master' : '';
                return (
                  <div class={`lr ${open ? 'open' : ''}`} id={domId(`row-${key}`)}>
                    <div class="l1">
                      <button type="button" class="ln-b" aria-expanded={open ? 'true' : 'false'} onClick={() => setOpenRow(openRow === key ? '' : key)}>
                        <b>{r.q.label}</b>
                        <small>{r.mPerDay === null ? <span class="dn">{r.rpm.missing ? 'needs an RPM' : 'needs an efficiency'}</span> : <>{fmt.int(r.mTotal)} m a day{showMoney ? `, ${rs0(r.realPerLoom)} a loom` : ''}</>}, <span class={reedBad ? 'dn' : reedAmb || !rr || rr.mode === 'none' ? 'warnt' : ''}>{reedText}{reedBad}{reedAmb}</span></small>
                      </button>
                      <PlanCount label={`Looms ${tail}`} value={r.loomsRaw} onChange={(v) => onLooms(r.fabricId, g.id, v)} focusKey={`looms:${r.fabricId}:${g.id}`} pendingFocus={pendingFocus} />
                    </div>
                    {open ? (
                      <div class="l2">
                        <div class="two">
                          <SetBox id={domId(`rpm-${key}`)} s={r.rpm} name="RPM" label={`RPM ${tail}`} onEdit={() => setOpenRow(key)} onChange={setSetting(r.rpm)} onSave={() => onRpmToMaster(r.q, g, r.rpm)} />
                          <SetBox id={domId(`eff-${key}`)} s={r.eff} name="Efficiency" label={`Efficiency ${tail}`} post="%" onEdit={() => setOpenRow(key)} onChange={setSetting(r.eff)} />
                        </div>
                        {r.q.both ? <Fd label="Sold as"><Segmented small label={`Sold as ${r.q.label}`} options={[{ value: 'greige', label: 'Greige' }, { value: 'rfd', label: 'RFD' }]} value={r.soldAs} onChange={(v) => onSoldAs(r.soldKey, v)} /></Fd> : null}
                        <ReedChips rr={rr} label={r.q.label} onChange={() => onReeds(key)} onMaster={(c) => onReedMaster(key, c)} />
                        {r.mPerDay === null ? null : <dl class="lfig">
                          <div><dt>Metres a loom a day</dt><dd>{fmt.int(r.mPerDay)}</dd></div>
                          <div><dt>Runs as</dt><dd>{pannaText(r)}</dd></div>
                          {r.tpm ? <div><dt>TPM yarn a day</dt><dd>{kg(r.tpmKg)}</dd></div> : null}
                          {showMoney ? <div><dt>Realisation a loom</dt><dd>{rs0(r.realPerLoom)}</dd></div> : null}
                          {showMoney ? <div><dt>Profit a loom</dt><dd class={r.profitPerLoom < 0 ? 'dn' : ''}>{rs0(r.profitPerLoom)}</dd></div> : null}
                          {showMoney ? <div><dt>₹ per pick</dt><dd>{fp(r.perPick)}</dd></div> : null}
                        </dl>}
                        <div class="lx">
                          <Link label={`Open ${r.q.label}`} onClick={() => go(`/fabric/${(r.record || { id: r.fabricId }).id}`)}>Open fabric</Link>
                          <Link red label={`Remove ${r.q.label}`} onClick={() => onRemove(r.fabricId, g.id)}>Remove</Link>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
              <SearchPicker add value="" label={`Add a quality to ${name}`} title={`Add to ${name}`} placeholder="+ Add a quality" searchHint="Search qualities" options={options} onChange={pick} extra={<Chip on={assignedOnly} onClick={() => setAssignedOnly(!assignedOnly)}>Assigned to this unit only</Chip>} />
            </div>
          </section>
        );
      })}
    </div>
  );
}

// ---------- Reeds (1.43.0, design section 7) ----------
// Each loom width: every reed in stock plus any reed the plan uses, lowest first. Tap a reed to change its stock.
function ReedsPart({ reeds, unitId }) {
  return (
    <>
      <div class="pgrid">
        {reeds.widths.map((w) => (
          <section class="section" aria-label={`Reeds ${fmt.int(w.width)} cm`}>
            <div class="sec-h"><h2>Reeds, {fmt.int(w.width)} cm looms</h2><Link label={`Change reed stock, ${fmt.int(w.width)} cm`} onClick={() => openFix({ kind: 'stock', unitId, width: w.width })}>Change stock</Link></div>
            <div class="card pad">
              {w.lines.map((l) => (
                <button type="button" class="reed" title={l.qualities.join(', ')} aria-label={`Reed ${l.count}: ${l.noStock ? `${l.used} used, no stock entered` : l.short ? `${l.used} of ${l.stock}, ${-l.left} short` : `${l.used} of ${l.stock}, ${l.left} left`}`} onClick={() => openFix({ kind: 'stock', unitId, width: w.width, count: l.count })}>
                  <b>{l.count}</b>
                  <span class="rt"><i class={l.short ? 'over' : l.noStock ? 'amb' : ''} style={{ width: `${l.noStock ? 100 : l.stock > 0 ? Math.min(100, (l.used / l.stock) * 100) : l.used > 0 ? 100 : 0}%` }} /></span>
                  <span class={l.short ? 'dn' : l.noStock ? 'warnt' : ''}>{l.noStock ? `${fmt.int(l.used)} used, no stock entered` : l.short ? `${fmt.int(l.used)} of ${fmt.int(l.stock)}, ${fmt.int(-l.left)} short` : `${fmt.int(l.used)} of ${fmt.int(l.stock)}, ${fmt.int(l.left)} left`}</span>
                </button>
              ))}
              {w.noReed ? <p class="warnt">{reedPlural(w.noReed.looms)} with no reed: {w.noReed.qualities.join(', ')}</p> : null}
              {!w.lines.length && !w.noReed ? <p class="mut">No reeds used yet</p> : null}
            </div>
          </section>
        ))}
      </div>
      {reeds.widths.length ? <p class="note">One reed for each running loom, all looms of a width together. A shortage is a warning only: the plan still saves.</p> : <Empty title="No reeds to show" text="Add looms to the plan first." />}
    </>
  );
}

// The reeds of an open row: one chip per reed (looms shown when split), "not in master" with Save to master, Set reed when
// the quality has none, Change and Another reed (1.43.1; both open the reed pop-up).
function ReedChips({ rr, label, onChange, onMaster }) {
  if (!rr) return null;
  const extra = rr.parts.filter((x) => !x.inMaster);
  return (
    <div class="fd reedline">
      <span>Reed</span>
      <div class="wrap">
        {rr.mode === 'none' ? <button type="button" class="chip warnt" onClick={onChange} aria-label={`Set reed ${label}`}>Set reed</button> : null}
        {rr.parts.map((x) => <span class={`rchip ${!x.inMaster ? 'warnt' : x.short ? 'dn' : ''}`}><b>{x.count}</b>{rr.mode === 'split' ? `, ${reedPlural(x.looms)}` : ''}{!x.inMaster ? ', not in master' : ''}</span>)}
        {rr.mode !== 'none' ? <Link label={`Change reed ${label}`} onClick={onChange}>Change or split</Link> : null}
        {extra.map((x) => <Link label={`Save reed ${x.count} of ${label} to master`} onClick={() => onMaster(x.count)}>{extra.length > 1 ? `Save ${x.count} to master` : 'Save to master'}</Link>)}
      </div>
    </div>
  );
}

// "Change ›" / "+ Another reed": the quality's reeds (default first), every other reed in stock at this width ("Not on
// this fabric"), and "Other reed…". One ticked reed takes all the row's looms. In a split (1.43.1) the main reed takes the
// rest (shown as text) and every other reed gets a looms box; a newly ticked reed starts at 0 and takes looms from the
// main. The reed that held the looms stays main; unticking it makes the next reed main (mainReed). A split saved before
// 1.43.1 (a figure for every reed) reads as saved until the first change here, which rewrites it with a main reed.
// Changes go into the plan as they are made.
function ReedSheet({ open, onClose, row, reeds, plan, unitId, idx, setPlan }) {
  const [typed, setTyped] = useState('');
  const [extra, setExtra] = useState([]);
  useEffect(() => { if (!open) { setTyped(''); setExtra([]); } }, [open]);
  if (!row) return <Sheet open={false} onClose={onClose} title="Reed" />;
  const { q, group, qr, looms } = row;
  const width = num(group.reed_width_cm);
  const stock = stockByWidth(unitId, idx)[width] || [];
  const wl = reeds.widths.find((x) => x.width === width) || { lines: [] };
  const ticked = row.parts.map((p) => p.count);
  const lines = (plan.reeds || {})[reedKey(q.id, group.id)] || {};
  const counts = [...new Set([...qr.all, ...stock.map((x) => x.reed_count), ...ticked, ...extra])];
  const options = counts.map((c) => ({ count: c, isDefault: c === qr.def, onFabric: qr.has(c), stock: stock.find((x) => x.reed_count === c) || null, line: wl.lines.find((l) => l.count === c) || null }))
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || Number(b.onFabric) - Number(a.onFabric) || a.count - b.count);
  const split = ticked.length > 1;
  const cur = reedChoice(plan, q.id, group.id, qr);
  const main = ticked.length ? (split ? cur.main : ticked[0]) : null;
  // every change starts from the row as stored now (the old form is rewritten with main = 'all')
  const change = (fn) => setPlan((p) => {
    const c = reedChoice(p, q.id, group.id, qr);
    const rr = rowReeds(p, q.id, group.id, looms, qr);
    const now = rr.parts.length ? { main: rr.parts.length > 1 ? c.main : rr.parts[0].count, others: rr.parts.length > 1 ? c.others : [] } : { main: null, others: [] };
    const next = fn(now);
    const list = next.main === null ? next.others : [{ count: next.main, looms: 'all' }, ...next.others];
    return withRowReeds(p, q.id, group.id, list, qr);
  });
  const tick = (c) => change(({ main: m, others }) => {
    if (m === null) return { main: c, others: [] };
    if (c === m) {
      if (!others.length) return { main: m, others }; // the last reed stays ticked
      const nm = mainReed(others.map((x) => x.count), qr);
      return { main: nm, others: others.filter((x) => x.count !== nm) };
    }
    if (others.some((x) => x.count === c)) return { main: m, others: others.filter((x) => x.count !== c) };
    return { main: m, others: [...others, { count: c, looms: '0' }] };
  });
  const setLooms = (c, v) => change(({ main: m, others }) => ({ main: m, others: others.map((x) => (x.count === c ? { ...x, looms: v } : x)) }));
  const typedCount = reedCount(typed);
  const addTyped = () => {
    if (typedCount === null) return;
    if (!counts.includes(typedCount)) setExtra((x) => [...x, typedCount]);
    if (!ticked.includes(typedCount)) tick(typedCount);
    setTyped('');
  };
  const sub = (o) => {
    const l = o.line;
    const used = l ? l.used : 0;
    if (!o.stock) return <span class="warnt">No stock entered{used ? ` · ${reedPlural(used)} on it in this plan` : ''}</span>;
    const left = o.stock.qty - used;
    return left < 0 ? <span>Stock {fmt.int(o.stock.qty)} · <span class="bad strong">{fmt.int(-left)} short in this plan</span></span> : <span>Stock {fmt.int(o.stock.qty)} · {fmt.int(left)} left after this plan</span>;
  };
  const mainLooms = (row.parts.find((p) => p.count === main) || { looms: 0 }).looms;
  const othersSum = cur.others.reduce((a, x) => a + Math.max(0, num(x.looms) ?? 0), 0);
  const hint = !ticked.length ? null
    : !split ? `Tick another reed or type one below; it takes looms from ${main}.`
      : cur.old && (row.missing > 0 || row.over > 0) ? `Saved with a figure for each reed. After your next change here, ${main} takes the rest (${reedPlural(Math.max(0, looms - othersSum))}).`
        : `Reed ${main} takes the rest. Type the looms of the other reeds.`;
  return (
    <Sheet open={open} onClose={onClose} title="Reed" footer={<div class="actions"><Button onClick={onClose}>Done</Button></div>}>
      <section class="section">
        <div class="reed-sheet-head">
          <div class="pline-name">{q.label}</div>
          <div class="pline-meta">{groupLabel(group)} · {reedPlural(looms)} in this plan{split && row.missing > 0 ? ` · ${reedPlural(row.missing)} without a reed` : ''}{row.over > 0 ? ` · ${reedPlural(row.over)} too many` : ''}</div>
          {hint ? <div class="reed-hint">{hint}</div> : null}
        </div>
        <div class="group">
          {options.map((o) => {
            const on = ticked.includes(o.count);
            const isMain = split && on && o.count === main;
            return (
              <div class={`reed-opt ${on ? 'on' : ''} ${isMain ? 'main' : ''}`}>
                <button type="button" class={`tick ${on ? 'on' : ''}`} role="checkbox" aria-checked={on ? 'true' : 'false'} aria-label={`Reed ${o.count}`} onClick={() => tick(o.count)} />
                <button type="button" class="reed-opt-name" onClick={() => tick(o.count)}>
                  <b>{o.count}</b>
                  {o.isDefault ? <span class="tag">Default</span> : null}
                  {!o.onFabric ? <span class="tag amb">Not on this fabric</span> : null}
                  <span class="reed-opt-sub">{sub(o)}</span>
                </button>
                {isMain ? (
                  <div class="reed-looms reed-rest" aria-label={`Reed ${o.count} takes the rest`}>
                    {cur.old ? null : <span class="reed-rest-k">takes the rest:</span>}
                    <span><b>{fmt.int(mainLooms)}</b> {mainLooms === 1 ? 'loom' : 'looms'}</span>
                  </div>
                ) : split && on ? (
                  <div class="reed-looms">
                    <NumBox value={lines[o.count] === 'all' ? '' : lines[o.count] ?? ''} label={`Looms on reed ${o.count}`} onChange={(v) => setLooms(o.count, v)} />
                    {!(num(lines[o.count]) > 0) ? <span class="reed-looms-hint">Enter looms</span> : null}
                  </div>
                ) : <span />}
              </div>
            );
          })}
          <div class="reed-opt other">
            <span />
            <label class="reed-opt-name"><b>Other reed…</b><span class="reed-opt-sub">Type a reed count</span></label>
            <div class="reed-other">
              <input class={`pbox ${typed && typedCount === null ? 'need' : ''}`} type="text" inputmode="numeric" aria-label="Other reed count" placeholder="84" value={typed} onInput={(e) => setTyped(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') addTyped(); }} />
              <button type="button" class="link-btn" disabled={typedCount === null} onClick={addTyped}>Add</button>
            </div>
          </div>
        </div>
        <p class="section-footer">The main reed takes the looms the other reeds leave. Changing the row's looms moves only the main reed. Untick a reed to give its looms back. A reed that is not on the fabric can be saved to master from the row.</p>
      </section>
    </Sheet>
  );
}

// Save to master for a reed that is not on the quality's fabrics (7.4): add it as another reed, or make it the default.
// A quality with no reed gets it as the default after a plain confirm. One save, for everyone.
function ReedMasterSheet({ target, onClose, plan, setPlan }) {
  const [busy, setBusy] = useState(false);
  const open = !!target;
  const row = target ? target.row : null;
  const q = row ? row.q : null;
  const qr = row ? row.qr : null;
  const count = target ? target.count : null;
  const names = q ? q.members.map((m) => m.name).join(', ') : '';
  useEffect(() => {
    if (!open || !qr || qr.def !== null) return;
    (async () => {
      const ok = await askConfirm({ title: `Save reed ${count} to master?`, text: `${names} ${q.members.length === 1 ? 'gets' : 'get'} reed ${count} as the default reed, for everyone. Ends per dent stays blank; fill it on the fabric page.`, yes: `Save reed ${count}` });
      onClose();
      if (ok) await run(true);
    })();
  }, [open]);
  // a new default: the plan's rows of the quality are handled before the save (7.4), and put back if the save fails
  async function run(asDefault) {
    setBusy(true);
    const before = plan.reeds || {};
    if (asDefault) setPlan((p) => afterNewDefault(p, q.id, qr.def, count));
    try {
      await saveReedsToMaster([{ fabricIds: q.members.map((m) => m.id), count, asDefault }]);
      onClose();
    } catch (e) {
      if (asDefault) setPlan((p) => ({ ...p, reeds: before }));
      toast(e.message || 'Could not save the reed', 'error');
    }
    setBusy(false);
  }
  return (
    <Sheet open={open && !!qr && qr.def !== null} onClose={onClose} title={count ? `Save reed ${count} to master?` : 'Save to master'}>
      {q ? (
        <section class="section">
          <p class="confirm-text">{names} {q.members.length === 1 ? 'gets' : 'get'} reed {count}, for everyone. The default now is {qr.def}{qr.others.length ? `; other reeds ${qr.others.join(', ')}` : ''}. Ends per dent stays blank; fill it on the fabric page.</p>
          <p class="confirm-text">As the default, no loom in this plan changes reed. Other saved plans keep their reeds; their rows with no reed follow the new default.</p>
          <div class="confirm-btns">
            <Button busy={busy} onClick={() => run(false)}>Add as another reed</Button>
            <Button kind="secondary" disabled={busy} onClick={() => run(true)}>Make it the default</Button>
          </div>
        </section>
      ) : null}
    </Sheet>
  );
}

// ---------- TFO ----------
function TfoPart({ model, idx, unitId, openRow, setOpenRow, pendingFocus, setSetting, unitName, onAdd, onSides, onRemove, onRpmToMaster, onAddReceipt, onReceipt, onRemoveReceipt }) {
  if (!model.hasTfo) return <Empty title="No TFO in this unit" text={`TPM yarn for ${unitName} comes from outside, so it is not balanced here.`} />;
  const list = tpmYarns(idx);
  const choices = (exclude) => list.filter((y) => !exclude.includes(y.yarn.id)).map((y) => ({ value: y.yarn.id, label: y.yarn.name }));
  const mx = Math.max(1, ...model.balance.map((b) => Math.abs(b.balance)));
  return (
    <>
      <section class="section" id={domId('balance')}>
        <h2>TPM yarn, kg a day</h2>
        <div class="card pad">
          {model.balance.map((b) => {
            const short = b.balance < -0.05, spare = b.balance > 0.05;
            return (
              <div class="bal">
                <div><b>{b.yarn.name}</b><span class={short ? 'dn b' : spare ? 'up b' : 'b'}>{short ? `${kg(-b.balance)} short` : spare ? `${kg(b.balance)} spare` : 'balanced'}{b.pct !== null ? ` (${signedPct(b.pct)})` : ', nothing used'}</span></div>
                <div class="dv" aria-hidden="true"><i class={b.balance < 0 ? 'minus' : 'plus'} style={{ width: `${(Math.abs(b.balance) / mx) * 48}%` }} /></div>
                <small>looms use {kg(b.consumption)}, TFO makes {kg(b.output)}{b.received ? `, received ${kg(b.received)}` : ''}</small>
              </div>
            );
          })}
          {!model.balance.length ? <p class="mut">Add looms that use TPM yarn, or TFO sides, to see the balance.</p> : null}
        </div>
        <p class="note">Balance is what the TFO makes plus what is received, less what the looms use, shortage included. The % is of the yarn used.</p>
      </section>
      <div class="pgrid">
        {model.types.map((b) => {
          const typeKey = `type:${b.type.id}`, typeOpen = openRow === typeKey || b.eff.missing || b.avail.missing;
          return (
            <section class="section" id={domId(`type-${b.type.id}`)}>
              <div class="sec-h"><h2>{b.type.name}</h2><span class={b.over ? 'dn' : 'mut'}>{fmt.int(b.used)} of {b.avail.value === null ? '—' : fmt.int(b.avail.value)} sides</span></div>
              <div class="card">
                <Cap used={b.used} total={b.avail.value} over={b.over} />
                {b.rows.map((r) => {
                  const key = `tfo:${r.yarn.id}:${b.type.id}`, open = openRow === key || r.rpm.missing;
                  return (
                    <div class={`lr ${open ? 'open' : ''}`}>
                      <div class="l1">
                        <button type="button" class="ln-b" aria-expanded={open ? 'true' : 'false'} onClick={() => setOpenRow(openRow === key ? '' : key)}>
                          <b>{r.yarn.name}</b>
                          <small>{r.output === null ? <span class="dn">{r.rpm.missing ? 'needs a TFO RPM' : num(r.yarn.tpm) ? 'no count' : 'no TPM'}</span> : `${kg(r.perSideKg)} a side, ${kg(r.output)} a day`}</small>
                        </button>
                        <PlanCount label={`Sides ${r.yarn.name} ${b.type.name}`} value={r.sidesRaw} onChange={(v) => onSides(r.yarn.id, b.type.id, v)} focusKey={`sides:${r.yarn.id}:${b.type.id}`} pendingFocus={pendingFocus} />
                      </div>
                      {open ? (
                        <div class="l2">
                          <SetBox id={domId(`tfo-${r.yarn.id}-${b.type.id}`)} s={r.rpm} name="TFO RPM" label={`TFO RPM ${r.yarn.name} ${b.type.name}`} onEdit={() => setOpenRow(key)} onChange={setSetting(r.rpm)} onSave={() => onRpmToMaster(r.yarn, b.type, r.rpm)} />
                          <p class="note">Already multiplied by 2. {r.denier ? `${fmt.n(r.denier, 0)} D` : 'No count'}, {num(r.yarn.tpm) ? `${num(r.yarn.tpm)} TPM` : 'no TPM'}.</p>
                          <div class="lx"><Link label={`Open ${r.yarn.name}`} onClick={() => go(`/yarn/${r.yarn.id}`)}>Open yarn</Link><Link red label={`Remove ${r.yarn.name}`} onClick={() => onRemove(r.yarn.id, b.type.id)}>Remove</Link></div>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
                {typeOpen ? (
                  <div class="lr">
                    <SetBox s={b.eff} name="Efficiency" label={`TFO efficiency ${b.type.name}`} post="%" onEdit={() => setOpenRow(typeKey)} onChange={setSetting(b.eff)} />
                    <SetBox s={b.avail} name="Sides available" label={`Sides available ${b.type.name}`} onEdit={() => setOpenRow(typeKey)} onChange={setSetting(b.avail)} />
                    <p class="note">{fmt.int(b.perSide)} spindles a side.</p>
                  </div>
                ) : null}
                <div class="lr"><Link label={`${typeOpen ? 'Hide' : 'Change'} efficiency or sides, ${b.type.name}`} onClick={() => setOpenRow(openRow === typeKey ? '' : typeKey)}>{typeOpen ? 'Hide' : 'Change'} efficiency or sides</Link></div>
                <SearchPicker add value="" label={`Add a TPM yarn to ${b.type.name}`} title={`Add to ${b.type.name}`} placeholder="+ Add a TPM yarn" searchHint="Search TPM yarns" options={choices(b.rows.map((r) => r.yarn.id))} onChange={(v) => onAdd(b.type.id, v)} />
              </div>
            </section>
          );
        })}
        {!model.types.length ? <Empty title="No TFO types" text="Add them on the unit page." action={<Button onClick={() => go(`/unit/${unitId}/edit`)}>Edit the unit</Button>} /> : null}
        <section class="section">
          <h2>Received from outside</h2>
          <div class="card">
            {model.receipts.map((r) => (
              <div class="lr">
                <div class="l1">
                  <div class="ln-b"><b>{r.yarn.name}</b><small>average a day</small></div>
                  <ReceiptBox label={`kg per day ${r.yarn.name}`} value={r.kgRaw} onChange={(v) => onReceipt(r.yarn.id, v)} focusKey={`rec:${r.yarn.id}`} pendingFocus={pendingFocus} />
                  <IconButton label={`Remove ${r.yarn.name}`} onClick={() => onRemoveReceipt(r.yarn.id)}><Icon.x size={18} /></IconButton>
                </div>
              </div>
            ))}
            <SearchPicker add value="" label="Add yarn received from outside" title="Received from outside" placeholder="+ Add yarn received" searchHint="Search TPM yarns" options={choices(model.receipts.map((r) => r.yarn.id))} onChange={onAddReceipt} />
          </div>
        </section>
      </div>
    </>
  );
}
function ReceiptBox({ label, value, onChange, focusKey, pendingFocus }) {
  const ref = useRef(null);
  useEffect(() => {
    if (pendingFocus.current !== focusKey) return;
    pendingFocus.current = null;
    setTimeout(() => { if (ref.current) ref.current.focus(); }, 80);
  }, []);
  return <Box inputRef={ref} label={label} post="kg" ph="0" value={value} onInput={onChange} />;
}

// ---------- Yarn: what the plan uses and what it makes ----------
// Kind filter (1.39.0): Both, Base or TPM yarns; screen only, totals follow the filter. Shared files are not changed.
const KIND_OPTIONS = [{ value: 'both', label: 'Both' }, { value: 'base', label: 'Base' }, { value: 'tpm', label: 'TPM' }];
const byKind = (rows, kind) => (kind === 'base' ? rows.filter((r) => !r.tpm) : kind === 'tpm' ? rows.filter((r) => r.tpm) : rows);
function UseList({ rows: all, title, note, tag, detail, empty }) {
  const [kind, setKind] = useState('both');
  const rows = byKind(all, kind), mx = Math.max(1, ...rows.map((r) => r.total)), tot = (k) => rows.reduce((a, r) => a + r[k], 0);
  return (
    <section class="section">
      <h2>{title}</h2>
      {all.length ? <Segmented small label="Show yarn kind" options={KIND_OPTIONS} value={kind} onChange={setKind} /> : null}
      <div class="card pad mt8">
        {rows.map((r) => (
          <div class="use">
            <div><b>{r.yarn.name}{r.tpm ? <Badge>{tag || 'TPM'}</Badge> : null}</b><b>{kg(r.total)}</b></div>
            <span class="rt" aria-hidden="true"><i style={{ width: `${(r.total / mx) * 100}%` }} /></span>
            <small>{detail(r)}</small>
          </div>
        ))}
        {rows.length ? <div class="use"><div><b>Total{kind === 'tpm' ? ', TPM' : kind === 'base' ? ', base' : ''}</b><b>{kg(tot('total'))}</b></div>{rows[0].warp !== undefined ? <small>warp {kg(tot('warp'))}, weft {kg(tot('weft'))}</small> : null}</div>
          : <p class="mut">{!all.length ? empty : kind === 'tpm' ? 'No TPM yarn in this plan.' : 'No base yarn in this plan.'}</p>}
      </div>
      {note ? <p class="note">{note}</p> : null}
    </section>
  );
}
const warpWeft = (r) => [r.warp > 0 ? `warp ${kg(r.warp)}` : '', r.weft > 0 ? `weft ${kg(r.weft)}` : ''].filter(Boolean).join(', ');

function YarnPart({ model }) {
  const noTfo = !model.hasTfo, total = model.totals.metresPerDay, rows = model.production;
  const where = (r) => r.byGroup.map((x) => `${groupLabel(x.group)} ${fmt.int(x.looms)}`).join(', ');
  return (
    <div class="pgrid">
      <UseList rows={model.consumption} title="Yarn used, kg a day" tag={noTfo ? 'TPM, no TFO here' : 'TPM'} empty="Enter looms to see what they use."
        detail={(r) => [warpWeft(r), r.used.length ? `for ${r.used.join(', ')}` : ''].filter(Boolean).join(', ')}
        note={`Shortage included. Looms with no RPM are left out.${noTfo && model.consumption.some((c) => c.tpm) ? ' This unit has no TFO, so its TPM yarn comes from outside.' : ''}`} />
      <section class="section">
        <h2>Production by quality</h2>
        <div class="card pad">
          {rows.map((r) => (
            <div class="use">
              <div><b>{r.q.label}</b><b>{mtr(r.metres)}</b></div>
              <small>{plural(r.looms, 'loom')}{total ? `, ${fmt.n((r.metres / total) * 100, 1)}% of the metres` : ''}. {where(r)}{r.loomsNoRate ? <span class="warnt"> {fmt.int(r.loomsNoRate)} without RPM or efficiency</span> : null}</small>
            </div>
          ))}
          {rows.length ? <div class="use"><div><b>Total</b><b>{mtr(total)}</b></div><small>{plural(rows.reduce((a, r) => a + r.looms, 0), 'loom')}</small></div> : <p class="mut">Enter looms to see production.</p>}
        </div>
        <p class="note">Greige metres a day, before shortage.</p>
      </section>
    </div>
  );
}

// Balance as a % of the yarn's consumption (1.39.0): +12.5% surplus, −8.0% short; none used → no %.
export const signedPct = (v) => (v === null || v === undefined ? '—' : `${v > 0.05 ? '+' : v < -0.05 ? '−' : ''}${fmt.n(Math.abs(v), 1)}%`);

// ---------- save ----------
function SaveSheet({ open, onClose, draft, planRow, unitId, model, onSaved }) {
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const [nameEdited, setNameEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    const d = (planRow && String(planRow.plan_date || '').slice(0, 10)) || todayIst();
    setDate(d);
    setName(planRow ? planRow.name || defaultPlanName(d) : defaultPlanName(d));
    setNameEdited(!!planRow);
  }, [open]);
  const onDate = (v) => {
    setDate(v);
    if (!nameEdited) setName(defaultPlanName(v));
  };
  async function run(asNew) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      toast('Pick a plan date', 'error');
      return;
    }
    const n = name.trim() || defaultPlanName(date);
    setBusy(true);
    try {
      const id = await savePlan({ id: asNew ? null : planRow.id, unitId, date, name: n, lines: planToLines(draft.plan), summary: planSummary(model) });
      onSaved({ ...draft, planId: id, name: n, date, savedSig: planSig(draft.plan) });
      onClose();
    } catch (e) {
      toast(e.message, 'error');
    }
    setBusy(false);
  }
  return (
    <Sheet open={open} onClose={onClose} title={planRow ? 'Save plan' : 'Save as a plan'}>
      <section class="section">
        <div class="group">
          <label class="row field">
            <span class="row-label">Plan date</span>
            <span class="field-input"><input type="date" value={date} aria-label="Plan date" onInput={(e) => onDate(e.currentTarget.value)} /></span>
          </label>
          <label class="row field">
            <span class="row-label">Name</span>
            <span class="field-input"><input type="text" value={name} aria-label="Plan name" onInput={(e) => { setName(e.currentTarget.value); setNameEdited(true); }} /></span>
          </label>
        </div>
        <p class="section-footer">Saved to the Sheet for everyone with access. Only looms, sides, receipts and settings that differ from master are stored.</p>
      </section>
      <div class="actions">
        {planRow ? (
          <>
            <Button busy={busy} onClick={() => run(false)}>Update this plan</Button>
            <Button kind="secondary" disabled={busy} onClick={() => run(true)}>Save as new</Button>
          </>
        ) : (
          <Button busy={busy} onClick={() => run(true)}>Save plan</Button>
        )}
      </div>
    </Sheet>
  );
}

// ---------- saved plans ----------
function PlansSheet({ open, onClose, idx, unitId, hasTfo, plans, currentId, unsaved, showMoney, onOpen, onDeleted }) {
  const [ask, setAsk] = useState(null); // { kind: 'open' | 'delete' | 'share', row }
  const [shareMoney, setShareMoney] = useState(!!showMoney);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!open) setAsk(null); }, [open]);
  useEffect(() => { setShareMoney(!!showMoney); }, [showMoney]);
  const sorted = plans.slice().sort((a, b) => String(b.plan_date || '').localeCompare(String(a.plan_date || '')) || String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
  const tryOpen = (row) => (unsaved && row.id !== currentId ? setAsk({ kind: 'open', row }) : onOpen(row));
  async function act(fn) {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast(e.message, 'error');
    }
    setBusy(false);
    setAsk(null);
  }
  // Share a saved plan straight from the list, without opening it.
  async function share(row, kind) {
    setBusy(true);
    try {
      const lines = (idx.tables.TfoBalanceLines || []).filter((l) => l.plan_id === row.id);
      const saved = cleanPlan(linesToPlan(unitId, lines), idx);
      const meta = { name: row.name || 'Plan', date: String(row.plan_date || '').slice(0, 10) || todayIst(), unsaved: false };
      await sharePlanFile(kind, shareMoney, computePlan(saved, idx), meta, reedUse(saved, idx));
      setAsk(null);
    } catch (e) {
      toast(e.message || 'Share failed', 'error');
    }
    setBusy(false);
  }
  return (
    <Sheet open={open} onClose={onClose} title="Saved plans">
      {!sorted.length ? <Empty title="No saved plans" text="Save the working plan to keep it by date." /> : null}
      {sorted.length ? (
        <section class="section">
          <div class="group">
            {sorted.map((p) => {
              const s = parseSummary(p.summary);
              const asking = ask && ask.row.id === p.id;
              return (
                <div class="plan-item">
                  <div class="plan-item-top">
                    <div class="min0">
                      <div class="pline-name">{p.name || 'Plan'}{p.id === currentId ? <span class="pcard-make"> · open</span> : null}</div>
                      <div class="pline-meta">{fmt.date(p.plan_date)}{p.updated_by ? ` · ${p.updated_by}` : ''}</div>
                    </div>
                    <div class="plan-item-figs">
                      {hasTfo ? <div class={num(s.net) !== null && num(s.net) < 0 ? 'bad' : 'good'}>{num(s.net) === null ? '—' : signedKg(num(s.net))}</div> : <div>{num(s.yarnKg) === null ? `${fmt.int(num(s.looms) ?? 0)} looms` : `${kg(num(s.yarnKg), 0)}/day`}</div>}
                      {showMoney ? <div class="pline-meta">{num(s.plantRealisation) === null ? '₹ —' : `${rs0(num(s.plantRealisation))}/day`}</div> : null}
                    </div>
                  </div>
                  {asking && ask.kind === 'share' ? (
                    <div class="plan-ask">
                      <Segmented small label="Revenue" options={[{ value: 'with', label: 'With ₹' }, { value: 'without', label: 'No ₹' }]} value={shareMoney ? 'with' : 'without'} onChange={(v) => setShareMoney(v === 'with')} />
                      <button type="button" class="link-btn" disabled={busy} onClick={() => share(p, 'pdf')}>PDF</button>
                      <button type="button" class="link-btn" disabled={busy} onClick={() => share(p, 'xlsx')}>Excel</button>
                      <button type="button" class="link-btn" disabled={busy} onClick={() => setAsk(null)}>Cancel</button>
                    </div>
                  ) : asking ? (
                    <div class="plan-ask">
                      <span>{ask.kind === 'delete' ? `Delete ${p.name || 'this plan'}?` : 'Discard unsaved changes and open this plan?'}</span>
                      <button type="button" class="link-btn danger" disabled={busy} onClick={() => (ask.kind === 'delete' ? act(async () => { await deletePlan(p.id); onDeleted(p.id); }) : (setAsk(null), onOpen(p)))}>{ask.kind === 'delete' ? 'Delete' : 'Discard and open'}</button>
                      <button type="button" class="link-btn" onClick={() => setAsk(null)}>Cancel</button>
                    </div>
                  ) : (
                    <div class="plan-item-btns">
                      <button type="button" class="link-btn" onClick={() => tryOpen(p)}>Open</button>
                      <button type="button" class="link-btn" disabled={busy} onClick={() => act(() => duplicatePlan(p.id))}>Duplicate</button>
                      <button type="button" class="link-btn" onClick={() => setAsk({ kind: 'share', row: p })}>Share</button>
                      <button type="button" class="link-btn danger" onClick={() => setAsk({ kind: 'delete', row: p })}>Delete</button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <p class="section-footer">{`${hasTfo ? 'Net TPM balance' : 'Yarn used per day'}${showMoney ? ' and plant realisation' : ''} as saved with each plan.`}</p>
        </section>
      ) : null}
    </Sheet>
  );
}

// ---------- export ----------
// One place builds and shares the file, for the working plan and for any saved plan.
// money = false leaves out every rupee figure. Edited-setting markers never appear in a shared file.
// reeds (1.43.0): reedUse of the same plan; a Reed column and a Reeds block, in both versions, with no markers.
async function sharePlanFile(kind, money, model, meta, reeds) {
  const mod = await import('../export/planExport.js');
  if (kind === 'pdf') await mod.exportPlanPdf(model, meta, { money, reeds });
  else await mod.exportPlanXlsx(model, meta, { money, reeds });
}

function ExportSheet({ open, onClose, model, reeds, planRow, unsaved, showMoney }) {
  const [busy, setBusy] = useState('');
  const [money, setMoney] = useState(!!showMoney);
  useEffect(() => { if (open) setMoney(!!showMoney); }, [open, showMoney]);
  const meta = planRow
    ? { name: planRow.name || 'Plan', date: String(planRow.plan_date || '').slice(0, 10) || todayIst(), unsaved: !!unsaved }
    : { name: 'Unsaved plan', date: todayIst(), unsaved: false };
  async function run(kind) {
    setBusy(kind);
    try {
      await sharePlanFile(kind, money, model, meta, reeds);
      onClose();
    } catch (e) {
      toast(e.message || 'Export failed', 'error');
    }
    setBusy('');
  }
  return (
    <Sheet open={open} onClose={onClose} title="Share plan">
      <section class="section">
        <div class="group">
          <Toggle label="Include revenue (₹)" value={money} onChange={setMoney} />
          <button type="button" class="row" disabled={!!busy} onClick={() => run('pdf')}>
            <span class="row-chevron accent-icon"><Icon.pdf /></span>
            <div class="row-main"><div class="row-label">PDF</div><div class="row-sub">{model.hasTfo ? (money ? 'Tiles, looms, reeds, TFO, yarn consumption and TPM balance' : 'Looms, reeds, TFO, yarn consumption and TPM balance, with no rupee figures') : money ? 'Tiles, looms, reeds, production and yarn consumption' : 'Looms, reeds, production and yarn consumption, with no rupee figures'}</div></div>
            {busy === 'pdf' ? <span class="spinner" aria-hidden="true" /> : null}
          </button>
          <button type="button" class="row" disabled={!!busy} onClick={() => run('xlsx')}>
            <span class="row-chevron accent-icon"><Icon.grid /></span>
            <div class="row-main"><div class="row-label">Excel</div><div class="row-sub">{money ? (model.hasTfo ? 'One sheet each: Summary, Looms, Reeds, Production, TFO, Received, Yarn consumption, TPM balance' : 'One sheet each: Summary, Looms, Reeds, Production, Yarn consumption') : 'The same sheets, with no rupee figures'}</div></div>
            {busy === 'xlsx' ? <span class="spinner" aria-hidden="true" /> : null}
          </button>
        </div>
        <p class="section-footer">{planRow ? `${meta.name} · ${fmt.date(meta.date)}${unsaved ? ' · with the unsaved changes on screen' : ''}` : 'The working plan is not saved: it shares as “Unsaved plan” with today’s date.'}</p>
      </section>
    </Sheet>
  );
}

// ---------- All units (read-only) ----------
function AllUnits({ idx, showMoney, chips, onOpenUnit }) {
  const r = useMemo(() => allUnitsRollup(idx), [idx]);
  const t = r.totals;
  const head = [
    showMoney ? { t: 'Realisation a day', v: rs0(t.plantRealisation) } : null,
    showMoney ? { t: 'Profit a day', v: rs0(t.plantProfit), neg: t.plantProfit < 0 } : null,
    { t: 'Looms planned', v: `${fmt.int(t.looms ?? 0)} of ${fmt.int(t.capacity)}` },
    { t: 'Yarn used a day', v: kg(t.yarnKg, 0) },
    { t: 'Metres a day', v: mtr(t.metresPerDay) },
  ].filter(Boolean);
  return (
    <Page cls="planner">
      <NavBar large title="Planner" sub="All units, from the latest saved plan of each" right={<HelpButton screen="planner" />}>{chips}</NavBar>
      <Figures head={head} rest={[]} />
      <section class="section">
        <h2>Latest saved plan of each unit</h2>
        <List>
          {r.units.map((u) => {
            const ut = u.model ? u.model.totals : null;
            return (
              <Row strong label={u.unit.name} sub={<>{u.row ? `${u.row.name || 'Plan'}, ${fmt.date(u.row.plan_date)}` : 'No saved plan yet'}{ut && showMoney ? <><br />{rs0(ut.plantRealisation)}, profit {rs0(ut.plantProfit)}</> : null}</>}
                value={ut ? `${fmt.int(ut.looms)} looms` : 'Make a plan'} valueSub={ut ? kg(ut.yarnKg, 0) : undefined} chevron onClick={() => { onOpenUnit(u.unit.id); scrollTo(0); }} />
            );
          })}
        </List>
        <p class="note">Only saved plans count here. To change a figure, open the unit and save its plan again. Profit uses each unit's own cost per pick.</p>
      </section>
      <UseList rows={r.consumption} title="Yarn used, all units" empty="No saved plans with looms yet." detail={(x) => [warpWeft(x), x.byUnit.map((z) => `${z.unit.name} ${fmt.n(z.kg, 1)}`).join(', ')].filter(Boolean).join('. ')} />
    </Page>
  );
}
