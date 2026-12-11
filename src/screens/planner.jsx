// Planner: an average day at a unit. Looms per quality per loom group → consumption of every yarn, realisation and
// profit. At a unit with a TFO division also TFO sides per TPM yarn per TFO type and yarn bought in → balance per
// TPM yarn (kg). "All units" adds up the latest saved plan of each unit (read-only).
// The open plan is a working draft kept on this device; plans are saved by date to the Sheet (TfoBalancePlans/Lines).
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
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
import { Badge, Button, Chip, Empty, Icon, IconButton, NavBar, SearchPicker, Segmented, Sheet, TextButton, Toggle, useWide } from '../ui.jsx';
import { SheetImport } from './sheetImport.jsx';

const KEY = 'fm.planner.v1';
export const ALL = 'all';

// ---------- the working draft, per unit, on this device ----------
function readStore() {
  const s = local.get(KEY, null);
  return s && typeof s === 'object' ? { unitId: s.unitId || '', drafts: s.drafts && typeof s.drafts === 'object' ? s.drafts : {}, assignedOnly: !!s.assignedOnly, showMoney: s.showMoney !== false, allFigures: !!s.allFigures } : { unitId: '', drafts: {}, assignedOnly: false, showMoney: true, allFigures: false };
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
const rs0 = (v) => (v === null || v === undefined ? '—' : fmt.rs(v, 0));
const effText = (v) => (v === null || v === undefined ? '—' : fmt.n(v, v % 1 ? 1 : 0));

// ---------- inputs ----------
// A number box that keeps what you type while it has focus (so clearing it to type a new value does not snap back).
function NumBox({ value, onChange, label, placeholder, need, edited, focusKey, pendingFocus, wide }) {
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
      class={`pbox ${edited ? 'edited' : ''} ${need ? 'need' : ''} ${wide ? 'wide' : ''}`}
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

// A setting box: prefilled from master, lime with "edited" when changed, Reset back to master.
// onSave (1.39.0, loom and TFO RPM only): an edited value can also be saved to the master.
function SettingBox({ s, label, onChange, needText = 'Enter', onSave }) {
  return (
    <div class="sbox">
      <NumBox value={s.value} label={label} placeholder={s.missing ? needText : ''} need={s.missing} edited={s.edited} onChange={onChange} />
      {s.edited ? (
        <div class="sbox-note">
          <span class="ed-tag">edited</span>
          <span>{s.master === null ? 'no master' : `master ${fmt.n(s.master, s.master % 1 ? 1 : 0)}`}</span>
          <button type="button" class="link-btn" onClick={() => onChange('')}>Reset</button>
          {onSave && s.value !== null && s.value > 0 ? <button type="button" class="link-btn to-master" aria-label={`Save ${label} to master`} onClick={onSave}>Save to master</button> : null}
        </div>
      ) : null}
    </div>
  );
}

function Labeled({ label, children }) {
  return (
    <label class="lbox">
      <span class="lbox-label">{label}</span>
      {children}
    </label>
  );
}

// The four headline figures in a slim strip under the top bar, once their tiles have scrolled away (B3).
// Short labels, so all four fit on a small phone.
function PlanStrip({ items }) {
  return (
    <div class="pstrip" aria-label="Headline figures">
      {items.map((x) => (
        <div><div class="r-label">{x.label}</div><div class={`r-value ${x.tone || ''}`}>{x.value}</div></div>
      ))}
    </div>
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
  const [sheet, setSheet] = useState(null); // 'save' | 'plans' | 'export' | 'reset' | 'clear' | 'import'
  const pendingFocus = useRef(null);
  // the slim figures strip shows once the headline tiles have scrolled under the top bar (B3)
  const tilesRef = useRef(null);
  const [stripOn, setStripOn] = useState(false);
  useEffect(() => {
    const f = () => {
      const el = tilesRef.current;
      const bar = document.querySelector('.navbar .nav-row');
      if (!el || !bar) return;
      setStripOn(el.getBoundingClientRect().bottom < bar.getBoundingClientRect().bottom);
    };
    f();
    window.addEventListener('scroll', f, { passive: true });
    return () => window.removeEventListener('scroll', f);
  }, []);

  useEffect(() => local.set(KEY, store), [store]);

  const setDraft = (patch) => setStore((s) => {
    const cur = normalDraft(s.drafts[unitId], unitId);
    const next = typeof patch === 'function' ? patch(cur) : { ...cur, ...patch };
    return { ...s, unitId, drafts: { ...s.drafts, [unitId]: next } };
  });
  const setPlan = (fn) => setDraft((d) => ({ ...d, plan: fn(d.plan) }));

  if (!units.length) {
    return (
      <div>
        <NavBar large title="Planner" right={<HelpButton topic="planner" />} />
        <Empty title={st.status.loading ? 'Loading…' : 'No unit has loom groups yet'} text={st.status.loading ? '' : 'Open a unit on the Units tab, tap Edit and add its loom groups. The unit then shows here.'} />
      </div>
    );
  }

  const unitPicker = units.length > 1 ? (
    // chips, not a segmented control: full unit names (e.g. Hanuman Polyester) never get cut off on a phone
    <div class="chips" role="group" aria-label="Unit">
      {[...units.map((u) => ({ value: u.id, label: u.name })), { value: ALL, label: 'All units' }].map((o) => (
        <Chip on={(showAll ? ALL : unitId) === o.value} onClick={() => setStore((s) => ({ ...s, unitId: o.value }))}>{o.label}</Chip>
      ))}
    </div>
  ) : null;
  const showMoney = store.showMoney !== false;
  const moneyToggle = (
    <div class="group">
      <Toggle label="Show revenue and ₹ figures" value={showMoney} onChange={(v) => setStore((x) => ({ ...x, showMoney: v }))} />
    </div>
  );

  if (showAll) {
    return (
      <AllUnits
        idx={idx}
        wide={wide}
        showMoney={showMoney}
        top={<div class="stack flush">{unitPicker}{moneyToggle}</div>}
        onOpenUnit={(id) => setStore((s) => ({ ...s, unitId: id }))}
      />
    );
  }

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
  const n0 = (v) => fmt.n(v, v % 1 ? 1 : 0);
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
    window.scrollTo(0, 0);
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
  // 1.42.0: consumption and balance per TPM yarn beside each TFO row (whole plan, not per TFO type)
  const balOf = (id) => (model.balance || []).find((b) => b.yarn.id === id) || null;
  const useOf = (id) => { const b = balOf(id); return b ? b.consumption : 0; };
  const balText = (id) => { const b = balOf(id); if (!b) return '—'; const v = b.balance; return `${v > 0.005 ? '+' : v < -0.005 ? '−' : ''}${kg(Math.abs(v))}`; };
  const balClass = (id) => { const b = balOf(id); return b && b.balance < -0.005 ? 'bad strong' : b && b.balance > 0.005 ? 'good strong' : 'strong'; };
  const hasTfo = model.hasTfo;
  // display only: how many planned looms each kind of tile covers (no change to any figure)
  const plannedRows = model.groups.flatMap((g) => g.rows).filter((r) => r.looms > 0);
  const rateLooms = plannedRows.filter((r) => r.mPerDay !== null).reduce((a, r) => a + r.looms, 0);
  const moneyPart = partOf(t.realLooms, t.looms);
  const ratePart = partOf(rateLooms, t.looms);
  const tpmList = tpmYarns(idx);
  const yarnOptions = (exclude) => [
    { group: 'TPM yarns', options: tpmList.filter((y) => !exclude.includes(y.yarn.id)).map((y) => ({ value: y.yarn.id, label: y.yarn.name })) },
  ];

  // Four headline tiles; the rest open with All figures (B3). Yarns short is the Net TPM balance tile's second line (C7).
  const shortLine = hasTfo && model.balance.length ? `${fmt.int(t.short)} of ${fmt.int(model.balance.length)} TPM ${model.balance.length === 1 ? 'yarn' : 'yarns'} short` : '';
  const tiles = [
    showMoney ? { key: 'real', label: 'Realisation', value: rs0(t.plantRealisation), el: <Tile label="Plant realisation" value={rs0(t.plantRealisation)} sub={!t.realLooms ? 'enter looms with a price' : moneyPart ? 'per day' : `per day · ${fmt.int(t.realLooms)} looms`} part={moneyPart} accent /> } : null,
    showMoney ? { key: 'profit', label: 'Profit', value: rs0(t.plantProfit), tone: t.plantProfit !== null && t.plantProfit < 0 ? 'bad' : '', el: <Tile label="Plant profit" value={rs0(t.plantProfit)} sub={t.costPerPick === null ? 'set cost per pick on the unit' : `per day · at ${fmt.pick(t.costPerPick)} a pick`} part={moneyPart} tone={t.plantProfit !== null && t.plantProfit < 0 ? 'bad' : ''} accent /> } : null,
    hasTfo ? { key: 'net', label: 'TPM balance', value: signedKg(t.net), tone: t.net < -0.05 ? 'bad' : t.net > 0.05 ? 'good' : '', el: <Tile label="Net TPM balance" value={signedKg(t.net)} sub={t.net < -0.05 ? 'short across TPM yarns' : 'surplus across TPM yarns'} second={shortLine} secondTone={t.short ? 'bad' : ''} part={ratePart} tone={t.net < -0.05 ? 'bad' : t.net > 0.05 ? 'good' : ''} accent={!showMoney} /> } : null,
    { key: 'looms', label: 'Looms', value: `${fmt.int(t.looms)} of ${fmt.int(t.capacity)}`, tone: t.looms > t.capacity ? 'bad' : '', el: <Tile label="Looms planned" value={`${fmt.int(t.looms)} of ${fmt.int(t.capacity)}`} sub={t.looms > t.capacity ? 'more than the unit has' : 'looms in this unit'} tone={t.looms > t.capacity ? 'bad' : ''} /> },
    showMoney ? { key: 'avgloom', el: <Tile label="Average loom" value={rs0(t.avgLoomRealisation)} sub={t.avgLoomProfit !== null ? `per loom per day · profit ${rs0(t.avgLoomProfit)}` : 'per loom per day'} part={moneyPart} /> } : null,
    showMoney ? { key: 'avgpick', el: <Tile label="Average per pick" value={fmt.pick(t.avgPerPick)} sub="realisation with VATAV, weighted by output" part={moneyPart} /> } : null,
    showMoney ? { key: 'ppp', el: <Tile label="Profit per pick" value={fmt.pick(t.avgProfitPerPick)} sub="average, weighted by output" part={moneyPart} tone={t.avgProfitPerPick !== null && t.avgProfitPerPick < 0 ? 'bad' : ''} /> } : null,
    { key: 'yarn', label: 'Yarn used', value: kg(t.yarnKg, 0), el: <Tile label="Yarn used" value={kg(t.yarnKg, 0)} sub="per day, all yarns, shortage included" part={ratePart} accent={!showMoney && !hasTfo} /> },
    { key: 'prod', label: 'Production', value: mtr(t.metresPerDay), el: <Tile label="Production" value={mtr(t.metresPerDay)} sub="greige metres per day" part={ratePart} /> },
    hasTfo ? { key: 'tpmc', el: <Tile label="TPM consumption" value={kg(t.tpmConsumption, 0)} sub="per day, shortage included" part={ratePart} /> } : null,
    hasTfo ? { key: 'tfo', el: <Tile label="TFO output" value={kg(t.tfoOutput, 0)} sub="per day from the sides entered" /> } : null,
    hasTfo ? { key: 'out', el: <Tile label="From outside" value={kg(t.received, 0)} sub="average per day" /> } : null,
  ].filter(Boolean);
  const order = showMoney ? ['real', 'profit', 'net', 'looms', 'yarn', 'prod'] : ['yarn', 'net', 'looms', 'prod'];
  const headKeys = order.filter((k) => tiles.some((x) => x.key === k)).slice(0, 4);
  const headline = headKeys.map((k) => tiles.find((x) => x.key === k));
  const rest = tiles.filter((x) => !headKeys.includes(x.key));

  return (
    <div class="planner">
      <NavBar
        large
        title="Planner"
        right={
          <>
            <HelpButton topic="planner" />
            <IconButton label="Saved plans" onClick={() => setSheet('plans')}><Icon.grid /></IconButton>
            <IconButton label="Share plan" onClick={() => setSheet('export')}><Icon.share /></IconButton>
            <TextButton bold onClick={() => setSheet('save')}>Save</TextButton>
          </>
        }
        strip={stripOn ? <PlanStrip items={headline} /> : null}
      />
      <div class="stack flush">
        {unitPicker}
        <div class="plan-head">
          <div class="plan-title">
            <div class="plan-name">{planRow ? planRow.name || 'Plan' : 'Working plan'}</div>
            <div class="plan-sub">
              {model.unit ? model.unit.name : ''}
              {planRow ? ` · ${fmt.date(planRow.plan_date)}` : ' · not saved yet'}
              {unsaved && planRow ? <Badge kind="amber">Unsaved changes</Badge> : null}
              {!unsaved && planRow ? <Badge kind="teal">Saved</Badge> : null}
            </div>
          </div>
          <div class="plan-btns">
            <button type="button" class="chip" onClick={() => setSheet('import')}>Import sheet photo</button>
            <button type="button" class="chip" disabled={!nSettings} onClick={resetSettings}>Reset all{nSettings ? ` · ${nSettings}` : ''}</button>
            <button type="button" class="chip danger" disabled={!hasInputs && !planRow} onClick={clearPlan}>Clear plan</button>
          </div>
        </div>
        {moneyToggle}
      </div>

      {/* what the tiles leave out comes first, so a part-total is never read as the whole plan */}
      <ReviewLine model={model} showMoney={showMoney} />
      <Notes model={model} showMoney={showMoney} />
      <ReedSummary reeds={reeds} onSaveAll={saveAllReeds} />

      <div class="ptiles" ref={tilesRef}>
        {headline.map((x) => x.el)}
        {store.allFigures ? rest.map((x) => x.el) : null}
      </div>
      {rest.length ? (
        <div class="ptiles-more">
          <button type="button" class="chip" aria-expanded={store.allFigures ? 'true' : 'false'} onClick={() => setStore((x) => ({ ...x, allFigures: !x.allFigures }))}>
            {store.allFigures ? 'Fewer figures' : `All figures · ${rest.length} more`}
          </button>
        </div>
      ) : null}

      {hasTfo ? (
        <section class="section">
          <h2 class="section-header">Balance by TPM yarn</h2>
          <BalanceChart balance={model.balance} />
        </section>
      ) : null}

      {hasTfo ? <section class="section">
        <h2 class="section-header">TFO settings</h2>
        <div class="group">
          {model.types.map((b) => (
            <div class="pline">
              <div class="pline-top">
                <div class="pline-name">{b.type.name}</div>
                <div class="pline-meta">{fmt.int(b.perSide)} spindles per side</div>
              </div>
              <div class="pline-boxes">
                <Labeled label="Efficiency %"><SettingBox s={b.eff} label={`TFO efficiency ${b.type.name}`} onChange={setSetting(b.eff)} /></Labeled>
                <Labeled label="Sides available"><SettingBox s={b.avail} label={`Sides available ${b.type.name}`} onChange={setSetting(b.avail)} /></Labeled>
              </div>
            </div>
          ))}
          {!model.types.length ? <div class="pline"><div class="pline-meta">This unit has no TFO types. Add them on the Units tab.</div></div> : null}
        </div>
      </section> : null}

      <section class="section">
        <div class="psec-head">
          <h2 class="section-header">Looms</h2>
        </div>
        <div class="group">
          <Toggle label="Assigned to this unit only" value={store.assignedOnly} onChange={(v) => setStore((s) => ({ ...s, assignedOnly: v }))} />
        </div>
        {model.groups.map((b, i) => (
          <>
          {firstOfWidth(model.groups, i) && reeds.widths.some((w) => w.width === num(b.group.reed_width_cm)) ? <ReedCounter w={reeds.widths.find((w) => w.width === num(b.group.reed_width_cm))} unitId={unitId} /> : null}
          <LoomGroupCard
            block={b}
            reeds={reeds}
            onReeds={(key) => setReedSheet(key)}
            onReedMaster={(key, count) => setReedMaster({ key, count })}
            wide={wide}
            idx={idx}
            list={model.qualities}
            unitId={unitId}
            assignedOnly={store.assignedOnly}
            showMoney={showMoney}
            pendingFocus={pendingFocus}
            onAdd={(fid) => addLoom(b.group.id, fid)}
            onLooms={setLooms}
            onRemove={removeLoom}
            onSoldAs={setSoldAs}
            setSetting={setSetting}
            onRpmToMaster={loomRpmToMaster}
          />
          </>
        ))}
        {!model.groups.length ? <p class="section-footer">This unit has no loom groups. Add them on the Units tab.</p> : null}
      </section>

      {hasTfo ? <section class="section">
        <h2 class="section-header">TFO</h2>
        <p class="section-footer ptfo-note">Consumption = what all looms in the plan use of the yarn per day, shortage included. Balance = output on every TFO type + received − consumption.</p>
        {model.types.map((b) => (
          <div class="pcard">
            <div class="pcard-head">
              <div class="pcard-title">{b.type.name}</div>
              <div class={`pcard-cap ${b.over ? 'bad' : ''}`}>{fmt.int(b.used)} of {b.avail.value === null ? '—' : fmt.int(b.avail.value)} sides</div>
            </div>
            {b.rows.length ? (
              wide ? (
                <table class="ftable ptable">
                  <thead><tr><th class="txt"><span class="th">Yarn</span></th><th><span class="th">Sides</span></th><th><span class="th">TFO RPM</span></th><th><span class="th">kg / side / day</span></th><th><span class="th">Output kg/day</span></th><th><span class="th" title="What all looms in the plan use of this yarn per day, shortage included">Consumption kg/day</span></th><th><span class="th" title="Output on every TFO type + received − consumption">Balance kg/day</span></th><th><span class="th" /></th></tr></thead>
                  <tbody>
                    {b.rows.map((r) => {
                      const s = r.rpm;
                      return (
                        <tr>
                          <td class="txt"><div class="tname">{r.yarn.name}</div><div class="tmeta">{r.denier ? `${fmt.n(r.denier, 0)} D` : 'no count'} · {num(r.yarn.tpm) ? `${fmt.int(num(r.yarn.tpm))} TPM` : 'no TPM'}</div></td>
                          <td><NumBox value={r.sidesRaw} label={`Sides ${r.yarn.name} ${b.type.name}`} onChange={(v) => setSides(r.yarn.id, b.type.id, v)} focusKey={`sides:${r.yarn.id}:${b.type.id}`} pendingFocus={pendingFocus} /></td>
                          <td><SettingBox s={s} label={`TFO RPM ${r.yarn.name} ${b.type.name}`} needText="Enter RPM" onChange={setSetting(s)} onSave={() => tfoRpmToMaster(r.yarn, b.type, s)} /></td>
                          <td>{kg(r.perSideKg)}</td>
                          <td class="strong">{kg(r.output)}</td>
                          <td>{kg(useOf(r.yarn.id))}</td>
                          <td class={balClass(r.yarn.id)}>{balText(r.yarn.id)}</td>
                          <td><button type="button" class="link-btn danger" onClick={() => removeSide(r.yarn.id, b.type.id)}>Remove</button></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : (
                b.rows.map((r) => (
                  <div class="pline">
                    <div class="pline-top">
                      <div class="pline-name">{r.yarn.name}</div>
                      <button type="button" class="x-btn" aria-label={`Remove ${r.yarn.name}`} onClick={() => removeSide(r.yarn.id, b.type.id)}><Icon.close size={12} /></button>
                    </div>
                    <div class="pline-boxes">
                      <Labeled label="Sides"><NumBox value={r.sidesRaw} label={`Sides ${r.yarn.name} ${b.type.name}`} onChange={(v) => setSides(r.yarn.id, b.type.id, v)} focusKey={`sides:${r.yarn.id}:${b.type.id}`} pendingFocus={pendingFocus} /></Labeled>
                      <Labeled label="TFO RPM"><SettingBox s={r.rpm} label={`TFO RPM ${r.yarn.name} ${b.type.name}`} needText="Enter RPM" onChange={setSetting(r.rpm)} onSave={() => tfoRpmToMaster(r.yarn, b.type, r.rpm)} /></Labeled>
                    </div>
                    <div class="pline-out">{kg(r.perSideKg)} per side per day · <b>{kg(r.output)}</b> a day</div>
                    <div class="pline-out">Looms use {kg(useOf(r.yarn.id))} a day · balance <span class={balClass(r.yarn.id)}>{balText(r.yarn.id)}</span></div>
                  </div>
                ))
              )
            ) : null}
            <div class="padd">
              <SearchPicker value="" label={`Add a TPM yarn to ${b.type.name}`} title={`Add a yarn · ${b.type.name}`} placeholder="+ Add a TPM yarn" searchHint="Search TPM yarns" options={yarnOptions(b.rows.map((r) => r.yarn.id))} onChange={(v) => addSide(b.type.id, v)} />
            </div>
          </div>
        ))}
        <div class="pcard">
          <div class="pcard-head">
            <div class="pcard-title">Received from outside</div>
            <div class="pcard-cap">average kg per day</div>
          </div>
          {model.receipts.map((r) => (
            <div class="pline">
              <div class="pline-top rec">
                <div class="pline-name">{r.yarn.name}</div>
                <div class="pline-right">
                  <NumBox value={r.kgRaw} label={`kg per day ${r.yarn.name}`} onChange={(v) => setReceipt(r.yarn.id, v)} focusKey={`rec:${r.yarn.id}`} pendingFocus={pendingFocus} />
                  <span class="unit-txt">kg/day</span>
                  <button type="button" class="x-btn" aria-label={`Remove ${r.yarn.name}`} onClick={() => removeReceipt(r.yarn.id)}><Icon.close size={12} /></button>
                </div>
              </div>
            </div>
          ))}
          <div class="padd">
            <SearchPicker value="" label="Add yarn received from outside" title="Received from outside" placeholder="+ Add a TPM yarn" searchHint="Search TPM yarns" options={yarnOptions(model.receipts.map((r) => r.yarn.id))} onChange={addReceipt} />
          </div>
        </div>
      </section> : null}

      <section class="section">
        <h2 class="section-header">Production by quality</h2>
        <ProductionTable rows={model.production} total={t.metresPerDay} wide={wide} />
        <p class="section-footer">Greige metres per day, before shortage. <button type="button" class="link-btn guide-link" onClick={() => go('/guide/planner')}>How this is worked out</button></p>
      </section>

      <section class="section">
        <h2 class="section-header">Yarn consumption · all yarns</h2>
        <ConsumptionTable rows={model.consumption} wide={wide} noTfo={!hasTfo} />
        {!hasTfo && model.consumption.some((c) => c.tpm) ? <p class="section-footer">This unit has no TFO division, so its TPM yarn has to come from outside.</p> : null}
      </section>

      {hasTfo ? (
        <section class="section">
          <h2 class="section-header">TPM balance</h2>
          <BalanceTable rows={model.balance} wide={wide} />
          <p class="section-footer">Kg per day: TFO output plus received, minus consumption. The % is that balance as a share of the yarn's consumption. <button type="button" class="link-btn guide-link" onClick={() => go('/guide/planner')}>How this is worked out</button></p>
        </section>
      ) : null}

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
          window.scrollTo(0, 0);
          toast(`Imported ${n.qualities} ${n.qualities === 1 ? 'quality' : 'qualities'}, ${n.looms} looms${n.stopped ? ` · ${n.stopped} stopped` : ''}. Save to keep it.`);
        }}
      />
    </div>
  );
}

// part: "12 of 40 looms" when the figure covers only some of the planned looms (shown in amber)
function Tile({ label, value, sub, tone, accent, part, second, secondTone }) {
  return (
    <div class={`tile ${accent ? 'accent' : ''}`}>
      <div class="t-label">{label}</div>
      <div class={`t-value ${tone || ''}`}>{value}</div>
      <div class="t-sub">{sub}</div>
      {second ? <div class={`t-second ${secondTone || ''}`}>{second}</div> : null}
      {part ? <div class="t-part">{part}</div> : null}
    </div>
  );
}

// Looms planned vs looms a figure covers: money tiles need RPM, efficiency and a price; kg and metres need RPM and efficiency.
export function partOf(covered, total) {
  return total > 0 && covered < total ? `${fmt.int(covered)} of ${fmt.int(total)} looms` : '';
}

// One amber line when the plan's fabrics use yarn rates that need review (₹ view only; 1.36.0).
function ReviewLine({ model, showMoney }) {
  if (!showMoney) return null;
  const idx = getIndex();
  const info = reviewInfo(idx);
  const list = planReview(model, idx, info.now, info.days);
  if (!list.length) return null;
  return <button type="button" class="notice rv-note" onClick={() => go('/yarns/review')}>{planReviewText(list, info.days)} · Review ›</button>;
}

function Notes({ model, showMoney }) {
  const n = model.notes;
  const where = (r) => `${r.q.label} on ${groupLabel(r.group)}`;
  const items = [];
  if (n.needRpm.length) items.push(`Enter the loom RPM for ${n.needRpm.map(where).join(', ')}. Until then their consumption${showMoney ? ' and realisation' : ''} are left out.`);
  if (n.needEff.length) items.push(`Enter the loom efficiency for ${n.needEff.map(where).join(', ')}.`);
  if (n.needTfo.length) items.push(`Enter the TFO RPM for ${n.needTfo.map((r) => `${r.yarn.name} on ${r.type.name}`).join(', ')}. Until then that output is left out.`);
  if (showMoney && n.noReal.length) items.push(`No realisation for ${[...new Set(n.noReal.map((r) => r.q.label + (r.soldAs === 'rfd' && r.q.both ? ' (RFD)' : '')))].join(', ')} (no selling price or cost): left out of the realisation tiles.`);
  if (showMoney && n.noCost) items.push(`Set the cost per pick on ${model.unit ? model.unit.name : 'this unit'} (Units tab) to see profit.`);
  const tp = (getIndex().tempPrices) || {};
  const temps = [...new Set(model.groups.flatMap((g) => g.rows).filter((r) => r.looms > 0 && r.record && tp[r.record.id]).map((r) => `${r.record.name} ${fmt.rs(tp[r.record.id])}/m`))];
  if (showMoney && temps.length) items.push(`Temporary sale rate used (this device only, not the fabric master): ${temps.join(', ')}. Reset it from the strip at the top.`);
  if (n.noCount.length) items.push(`${n.noCount.map((y) => y.name).join(', ')} ${n.noCount.length === 1 ? 'has' : 'have'} no count, so ${n.noCount.length === 1 ? 'it is' : 'they are'} left out of the kg.`);
  if (!items.length) return null;
  return <div class="notice"><ul class="pnotes">{items.map((x) => <li>{x}</li>)}</ul></div>;
}

function BalanceChart({ balance }) {
  if (!balance.length) return <div class="group"><div class="pline"><div class="pline-meta">Add looms that use TPM yarn, or TFO sides, to see the balance.</div></div></div>;
  const max = Math.max(...balance.map((b) => Math.abs(b.balance)), 1);
  return (
    <div class="group bchart" role="img" aria-label="Balance by TPM yarn">
      <div class="bchart-axis"><span>Short</span><span>Surplus</span></div>
      {balance.map((b) => {
        const w = `${Math.min(50, (Math.abs(b.balance) / max) * 50)}%`;
        const short = b.balance < -0.05;
        return (
          <div class="brow" title={`${b.yarn.name}: consumption ${fmt.n(b.consumption, 1)} kg, TFO ${fmt.n(b.output, 1)} kg, outside ${fmt.n(b.received, 1)} kg`}>
            <div class="brow-name">{b.yarn.name}</div>
            <div class="brow-track">
              <div class="brow-mid" />
              <div class={`brow-bar ${short ? 'short' : 'surplus'}`} style={short ? { right: '50%', width: w } : { left: '50%', width: w }} />
            </div>
            <div class={`brow-val ${short ? 'bad' : b.balance > 0.05 ? 'good' : ''}`}>{signedKg(b.balance)}{b.pct !== null ? <span class="brow-pct"> · {signedPct(b.pct)}</span> : null}</div>
          </div>
        );
      })}
    </div>
  );
}

function LoomGroupCard({ block, wide, idx, list, unitId, assignedOnly, showMoney, pendingFocus, onAdd, onLooms, onRemove, onSoldAs, setSetting, onRpmToMaster, reeds, onReeds, onReedMaster }) {
  const rr = (r) => (reeds ? reeds.rows[reedKey(r.fabricId, g.id)] : null);
  const g = block.group;
  const opts = groupOptions(list, g, idx, { assignedOnly, unitId, exclude: block.rows.map((r) => r.fabricId) });
  const label = (q) => `${q.label} · ${q.fabric.weave || 'Plain'}${q.both ? ' · Greige + RFD' : ''}`;
  // a quality already in this group stays in the list (1.43.1): picking it opens its row's reed pop-up, so the same
  // quality can run on another reed. One row per quality and loom group stays the rule.
  const again = block.rows.map((r) => ({ value: `${AGAIN}${r.fabricId}`, label: `${label(r.q)} · add on another reed` }));
  const options = [
    ...(opts.tpm.length ? [{ group: 'Uses TPM yarn', options: opts.tpm.map((q) => ({ value: q.id, label: label(q) })) }] : []),
    ...(opts.other.length ? [{ group: 'Other qualities', options: opts.other.map((q) => ({ value: q.id, label: label(q) })) }] : []),
    ...(again.length ? [{ group: 'Already in this group: add on another reed', options: again }] : []),
  ];
  const pick = (v) => {
    if (v && v.startsWith(AGAIN)) onReeds(reedKey(v.slice(AGAIN.length), g.id));
    else onAdd(v);
  };
  const pannaText = (r) => (r.panna === 2 ? 'double panna' : 'single panna');
  const sold = (r) => (r.q.both ? (
    <Segmented small label={`Sold as ${r.q.label}`} options={[{ value: 'greige', label: 'Greige' }, { value: 'rfd', label: 'RFD' }]} value={r.soldAs} onChange={(v) => onSoldAs(r.soldKey, v)} />
  ) : null);
  return (
    <div class="pcard">
      <div class="pcard-head">
        <div class="pcard-title">{groupLabel(g)}{g.make ? <span class="pcard-make"> · {g.make}</span> : null}</div>
        <div class={`pcard-cap ${block.over ? 'bad' : ''}`}>{fmt.int(block.used)} of {block.capacity === null ? '—' : fmt.int(block.capacity)} looms</div>
      </div>
      {block.rows.length ? (
        wide ? (
          <table class="ftable ptable">
            <thead>
              <tr>
                <th class="txt"><span class="th">Quality</span></th>
                <th><span class="th">Looms</span></th>
                <th class="txt"><span class="th">Reed</span></th>
                <th><span class="th">RPM</span></th>
                <th><span class="th">Eff %</span></th>
                <th><span class="th">m / day / loom</span></th>
                <th><span class="th">m / day, all looms</span></th>
                <th><span class="th">TPM kg/day</span></th>
                {showMoney ? <th><span class="th">₹ / loom / day</span></th> : null}
                {showMoney ? <th><span class="th">Profit / loom / day</span></th> : null}
                <th><span class="th" /></th>
              </tr>
            </thead>
            <tbody>
              {block.rows.map((r) => (
                <tr>
                  <td class="txt">
                    <div class="tname">{r.q.label}</div>
                    <div class="tmeta">{r.q.fabric.weave || 'Plain'} · {pannaText(r)}{r.tpm ? ' · TPM' : ''}</div>
                    {sold(r) ? <div class="sold">{sold(r)}</div> : null}
                  </td>
                  <td><NumBox value={r.loomsRaw} label={`Looms ${r.q.label} ${groupLabel(g)}`} onChange={(v) => onLooms(r.fabricId, g.id, v)} focusKey={`looms:${r.fabricId}:${g.id}`} pendingFocus={pendingFocus} /></td>
                  <td class="txt reed-cell"><ReedChips rr={rr(r)} label={r.q.label} onChange={() => onReeds(reedKey(r.fabricId, g.id))} onMaster={(c) => onReedMaster(reedKey(r.fabricId, g.id), c)} /></td>
                  <td><SettingBox s={r.rpm} label={`RPM ${r.q.label} ${groupLabel(g)}`} needText="Enter RPM" onChange={setSetting(r.rpm)} onSave={onRpmToMaster ? () => onRpmToMaster(r.q, g, r.rpm) : undefined} /></td>
                  <td><SettingBox s={r.eff} label={`Efficiency ${r.q.label} ${groupLabel(g)}`} onChange={setSetting(r.eff)} /></td>
                  <td>{fmt.int(r.mPerDay)}</td>
                  <td class="strong">{fmt.int(r.mTotal)}</td>
                  <td>{r.tpm ? kg(r.tpmKg) : '—'}</td>
                  {showMoney ? <td class="strong" title={r.realPerLoom !== null ? `${fmt.pick(r.perPick)} per pick × ${fmt.int(r.mPerDay)} m × ${r.ppi} PPI` : undefined}>{rs0(r.realPerLoom)}</td> : null}
                  {showMoney ? <td class={r.profitPerLoom !== null && r.profitPerLoom < 0 ? 'bad' : ''} title={r.profitPerLoom !== null ? `${fmt.pick(r.profitPerPick)} profit per pick × ${fmt.int(r.mPerDay)} m × ${r.ppi} PPI` : undefined}>{rs0(r.profitPerLoom)}</td> : null}
                  <td><button type="button" class="link-btn danger" onClick={() => onRemove(r.fabricId, g.id)}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          block.rows.map((r) => (
            <div class="pline">
              <div class="pline-top">
                <div>
                  <div class="pline-name">{r.q.label}</div>
                  <div class="pline-meta">{r.q.fabric.weave || 'Plain'} · {pannaText(r)}{r.tpm ? ' · TPM' : ''}</div>
                </div>
                <button type="button" class="x-btn" aria-label={`Remove ${r.q.label}`} onClick={() => onRemove(r.fabricId, g.id)}><Icon.close size={12} /></button>
              </div>
              <div class="pline-boxes three">
                <Labeled label="Looms"><NumBox value={r.loomsRaw} label={`Looms ${r.q.label} ${groupLabel(g)}`} onChange={(v) => onLooms(r.fabricId, g.id, v)} focusKey={`looms:${r.fabricId}:${g.id}`} pendingFocus={pendingFocus} /></Labeled>
                <Labeled label="RPM"><SettingBox s={r.rpm} label={`RPM ${r.q.label} ${groupLabel(g)}`} needText="Enter RPM" onChange={setSetting(r.rpm)} onSave={onRpmToMaster ? () => onRpmToMaster(r.q, g, r.rpm) : undefined} /></Labeled>
                <Labeled label="Eff %"><SettingBox s={r.eff} label={`Efficiency ${r.q.label} ${groupLabel(g)}`} onChange={setSetting(r.eff)} /></Labeled>
              </div>
              <ReedChips rr={rr(r)} label={r.q.label} onChange={() => onReeds(reedKey(r.fabricId, g.id))} onMaster={(c) => onReedMaster(reedKey(r.fabricId, g.id), c)} />
              {sold(r) ? <div class="sold">{sold(r)}</div> : null}
              <div class="pline-out">
                {r.mPerDay === null ? 'm/day needs RPM and efficiency' : `${fmt.int(r.mPerDay)} m/day per loom · ${fmt.int(r.mTotal)} m/day for ${fmt.int(r.looms)} ${r.looms === 1 ? 'loom' : 'looms'}`}
                {r.tpm ? ` · TPM ${kg(r.tpmKg)}/day` : ''}
                {showMoney ? <>{' · '}<b>{r.realPerLoom === null ? '₹ —' : `${rs0(r.realPerLoom)}/loom/day`}</b>{r.profitPerLoom !== null ? ` · profit ${rs0(r.profitPerLoom)}` : ''}</> : null}
              </div>
            </div>
          ))
        )
      ) : null}
      <div class="padd">
        <SearchPicker value="" label={`Add a quality to ${groupLabel(g)}`} title={`Add a quality · ${groupLabel(g)}`} placeholder="+ Add a quality" searchHint="Search qualities" options={options} onChange={pick} />
      </div>
    </div>
  );
}

// ---------- reeds (1.43.0, design section 7) ----------
const AGAIN = 'again:'; // Add quality value for a quality already in the loom group (1.43.1)
const firstOfWidth = (blocks, i) => i === 0 || num(blocks[i - 1].group.reed_width_cm) !== num(blocks[i].group.reed_width_cm);
const reedPlural = (n) => `${fmt.int(n)} ${n === 1 ? 'loom' : 'looms'}`;

// One line at the top of the Planner when a reed is short, has no stock entered, or looms have no reed, so it is seen
// without scrolling. Also offers Save all for reeds the plan uses that are not in master.
function ReedSummary({ reeds, onSaveAll }) {
  // one line per problem, loom width first: shortages, then reeds with no stock, then looms with no reed
  const shorts = [], noStock = [], noReed = [];
  for (const w of reeds.widths) {
    const at = `${fmt.int(w.width)} cm`;
    for (const l of w.lines) {
      if (l.short) shorts.push({ t: `${at}: reed ${l.count} short by ${fmt.int(-l.left)}`, bad: true });
      else if (l.noStock) noStock.push({ t: `${at}: reed ${l.count} has no stock entered` });
    }
    if (w.noReed) noReed.push({ t: `${at}: ${reedPlural(w.noReed.looms)} with no reed` });
  }
  const bits = [...shorts, ...noStock, ...noReed];
  const bad = shorts.length > 0;
  const n = reeds.notInMaster.length;
  if (!bits.length && !n) return null;
  const jump = () => { const el = document.querySelector('.reedcard'); if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
  return (
    <div class={`notice reed-sum ${bad ? 'bad' : ''}`}>
      {bits.length ? (
        <button type="button" class="link-btn reed-sum-text" onClick={jump}>
          <span class="reed-sum-title">Reeds</span>
          {bits.map((x) => <span class={`reed-sum-line ${x.bad ? 'bad' : ''}`}>{x.t}</span>)}
        </button>
      ) : null}
      {n ? <div class="reed-sum-save">{n} {n === 1 ? 'reed' : 'reeds'} not in master · <button type="button" class="link-btn" onClick={onSaveAll}>Save all ›</button></div> : null}
    </div>
  );
}

// The reed counter of one loom width: every reed in stock plus any reed the plan uses, lowest first; "No reed set" last.
function ReedCounter({ w, unitId }) {
  const toStock = () => go(`/unit/${unitId}/edit?focus=reeds`);
  const head = w.worst
    ? <div class="pcard-cap bad">{w.worst.count} short by {fmt.int(-w.worst.left)}</div>
    : w.noStockAtAll
      ? <button type="button" class="link-btn pcard-cap amber-text" onClick={toStock}>Enter reed stock ›</button>
      : <div class="pcard-cap">{w.lines.some((l) => l.noStock) || w.noReed ? 'check the amber lines' : 'none short'}</div>;
  return (
    <div class="pcard reedcard" aria-label={`Reeds ${fmt.int(w.width)} cm`}>
      <div class="pcard-head">
        <div class="pcard-title">Reeds · {fmt.int(w.width)} cm</div>
        {head}
      </div>
      {w.lines.map((l) => (
        <div class={`rrow ${l.short ? 'bad' : l.noStock ? 'amb' : ''}`} title={l.qualities.join(', ')}>
          <div class="rno">{l.count}</div>
          <div class="rtrack" aria-hidden="true">{l.stock !== null ? <i class={l.short ? 'over' : ''} style={{ width: `${l.stock > 0 ? Math.min(100, (l.used / l.stock) * 100) : l.used > 0 ? 100 : 0}%` }} /> : null}</div>
          <div class="rtxt">
            {l.noStock
              ? <><b>{fmt.int(l.used)}</b> used · <button type="button" class="link-btn" onClick={toStock}>no stock entered ›</button></>
              : l.short
                ? <><b>{fmt.int(l.used)}</b> of {fmt.int(l.stock)} · {fmt.int(-l.left)} short</>
                : <><b>{fmt.int(l.used)}</b> of {fmt.int(l.stock)} · {fmt.int(l.left)} left</>}
          </div>
        </div>
      ))}
      {w.noReed ? (
        <div class="rrow amb none">
          <div class="rno">—</div>
          <div class="rtxt">No reed set · <b>{reedPlural(w.noReed.looms)}</b> <span class="rq">{w.noReed.qualities.join(', ')}</span></div>
        </div>
      ) : null}
      {!w.lines.length && !w.noReed ? <div class="rrow none"><div class="rtxt">No reeds used yet.</div></div> : null}
      <div class="rnote">One reed per running loom, Dobby and Plain looms of this width together. A warning only: the plan still saves.</div>
    </div>
  );
}

// The reed line of a row: one chip per reed (looms shown when split), amber "not in master" with Save to master,
// amber "Set reed" when the quality has no reed, Change › and "+ Another reed" (1.43.1; both open the reed pop-up).
function ReedChips({ rr, label, onChange, onMaster }) {
  if (!rr) return null;
  return (
    <div class="reedline">
      <span class="reed-k">Reed</span>
      {rr.mode === 'none' ? <button type="button" class="rchip amb" onClick={onChange} aria-label={`Set reed ${label}`}>Set reed</button> : null}
      {rr.parts.map((p) => (
        <span class={`rchip ${!p.inMaster ? 'amb' : p.short ? 'bad' : ''}`}>
          <b>{p.count}</b>{rr.mode === 'split' ? ` · ${reedPlural(p.looms)}` : ''}{!p.inMaster ? ' · not in master' : ''}
        </span>
      ))}
      <button type="button" class="link-btn" aria-label={`Change reed ${label}`} onClick={onChange}>Change ›</button>
      {rr.mode !== 'none' ? <button type="button" class="link-btn" aria-label={`Another reed ${label}`} onClick={onChange}>+ Another reed</button> : null}
      {rr.parts.filter((p) => !p.inMaster).map((p) => (
        <button type="button" class="link-btn to-master" aria-label={`Save reed ${p.count} of ${label} to master`} onClick={() => onMaster(p.count)}>{rr.parts.filter((x) => !x.inMaster).length > 1 ? `Save ${p.count} to master` : 'Save to master'}</button>
      ))}
      {rr.missing > 0 && rr.mode === 'split' ? <span class="reed-warn amb">{reedPlural(rr.missing)} without a reed</span> : null}
      {rr.over > 0 ? <span class="reed-warn bad">{reedPlural(rr.over)} too many for this row's {fmt.int(rr.looms)}</span> : null}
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
    if (!o.stock) return <span class="amber-text">No stock entered{used ? ` · ${reedPlural(used)} on it in this plan` : ''}</span>;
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

function ProductionTable({ rows, total, wide }) {
  if (!rows.length) return <div class="group"><div class="pline"><div class="pline-meta">Enter looms to see production per quality.</div></div></div>;
  const where = (r) => r.byGroup.map((x) => `${groupLabel(x.group)} ${fmt.int(x.looms)}`).join(' · ');
  const looms = rows.reduce((s, r) => s + r.looms, 0);
  const note = (r) => (r.loomsNoRate ? ` · ${fmt.int(r.loomsNoRate)} without RPM or efficiency` : '');
  if (!wide) {
    return (
      <div class="group">
        {rows.map((r) => (
          <div class="pline">
            <div class="pline-top">
              <div class="pline-name">{r.q.label}</div>
              <div class="pline-val">{mtr(r.metres)}</div>
            </div>
            <div class="pline-meta">{fmt.int(r.looms)} {r.looms === 1 ? 'loom' : 'looms'} · {where(r)}{note(r)}</div>
          </div>
        ))}
        <div class="pline"><div class="pline-top"><div class="pline-name">Total</div><div class="pline-val">{mtr(total)}</div></div><div class="pline-meta">{fmt.int(looms)} looms</div></div>
      </div>
    );
  }
  return (
    <div class="table-wrap">
      <table class="ftable">
        <thead><tr><th class="txt"><span class="th">Quality</span></th><th><span class="th">Looms</span></th><th><span class="th">Metres / day</span></th><th><span class="th">Share</span></th><th class="txt"><span class="th">Running on</span></th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr>
              <td class="txt strong">{r.q.label}</td>
              <td>{fmt.int(r.looms)}</td>
              <td class="strong">{fmt.int(r.metres)}</td>
              <td>{total ? `${fmt.n((r.metres / total) * 100, 1)}%` : '—'}</td>
              <td class="txt muted">{where(r)}{note(r)}</td>
            </tr>
          ))}
          <tr><td class="txt strong">Total</td><td class="strong">{fmt.int(looms)}</td><td class="strong">{fmt.int(total)}</td><td /><td /></tr>
        </tbody>
      </table>
    </div>
  );
}

// Kind filter (1.39.0): Both, Base or TPM yarns; screen only, totals follow the filter. Shared files are not changed.
const KIND_OPTIONS = [{ value: 'both', label: 'Both' }, { value: 'base', label: 'Base' }, { value: 'tpm', label: 'TPM' }];
const byKind = (rows, kind) => (kind === 'base' ? rows.filter((r) => !r.tpm) : kind === 'tpm' ? rows.filter((r) => r.tpm) : rows);
function KindFilter({ value, onChange }) {
  return (
    <div class="kind-filter">
      <span class="kind-label">Kind</span>
      <Segmented small label="Show yarn kind" options={KIND_OPTIONS} value={value} onChange={onChange} />
    </div>
  );
}
const kindEmpty = (kind) => <div class="group"><div class="pline"><div class="pline-meta">{kind === 'tpm' ? 'No TPM yarn in this plan.' : 'No base yarn in this plan.'}</div></div></div>;

function ConsumptionTable({ rows: allRows, wide, noTfo }) {
  const [kind, setKind] = useState('both');
  const tag = (r) => (r.tpm ? <Badge kind="amber">{noTfo ? 'TPM · no TFO here' : 'TPM'}</Badge> : null);
  if (!allRows.length) return <div class="group"><div class="pline"><div class="pline-meta">Enter looms to see what they consume.</div></div></div>;
  const rows = byKind(allRows, kind);
  const filter = <KindFilter value={kind} onChange={setKind} />;
  if (!rows.length) return <>{filter}{kindEmpty(kind)}</>;
  const tot = (k) => rows.reduce((s, r) => s + r[k], 0);
  if (!wide) {
    return (
      <>
      {filter}
      <div class="group">
        {rows.map((r) => (
          <div class="pline">
            <div class="pline-top">
              <div class="pline-name">{r.yarn.name} {tag(r)}</div>
              <div class="pline-val">{kg(r.total)}</div>
            </div>
            <div class="pline-meta">Warp {kg(r.warp)} · Weft {kg(r.weft)}{r.used.length ? ` · ${r.used.join(', ')}` : ''}</div>
          </div>
        ))}
        <div class="pline"><div class="pline-top"><div class="pline-name">Total{kind !== 'both' ? (kind === 'tpm' ? ' · TPM' : ' · base') : ''}</div><div class="pline-val">{kg(tot('total'))}</div></div></div>
      </div>
      </>
    );
  }
  return (
    <>
    {filter}
    <div class="table-wrap">
      <table class="ftable">
        <thead><tr><th class="txt"><span class="th">Yarn</span></th><th class="txt"><span class="th">Kind</span></th><th><span class="th">Warp kg/day</span></th><th><span class="th">Weft kg/day</span></th><th><span class="th">Total kg/day</span></th><th class="txt"><span class="th">Used in</span></th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr>
              <td class="txt strong">{r.yarn.name}</td>
              <td class="txt">{r.tpm ? tag(r) : <Badge>Base</Badge>}</td>
              <td>{fmt.n(r.warp, 1)}</td>
              <td>{fmt.n(r.weft, 1)}</td>
              <td class="strong">{fmt.n(r.total, 1)}</td>
              <td class="txt muted">{r.used.join(', ')}</td>
            </tr>
          ))}
          <tr><td class="txt strong">Total</td><td class="txt muted">{kind === 'both' ? '' : kind === 'tpm' ? 'TPM' : 'Base'}</td><td class="strong">{fmt.n(tot('warp'), 1)}</td><td class="strong">{fmt.n(tot('weft'), 1)}</td><td class="strong">{fmt.n(tot('total'), 1)}</td><td /></tr>
        </tbody>
      </table>
    </div>
    </>
  );
}

// Balance as a % of the yarn's consumption (1.39.0): +12.5% surplus, −8.0% short; none used → no %.
export const signedPct = (v) => (v === null || v === undefined ? '—' : `${v > 0.05 ? '+' : v < -0.05 ? '−' : ''}${fmt.n(Math.abs(v), 1)}%`);
const pctText = (r) => (r.pct === null ? 'nothing used' : `${signedPct(r.pct)} of use`);
function BalanceTable({ rows, wide }) {
  if (!rows.length) return <div class="group"><div class="pline"><div class="pline-meta">No TPM yarn in this plan yet.</div></div></div>;
  if (!wide) {
    return (
      <div class="group">
        {rows.map((r) => (
          <div class="pline">
            <div class="pline-top">
              <div class="pline-name">{r.yarn.name}</div>
              <div class={`pline-val ${r.balance < -0.05 ? 'bad' : r.balance > 0.05 ? 'good' : ''}`}>{signedKg(r.balance)}</div>
            </div>
            <div class="pline-meta">{pctText(r)} · use {kg(r.consumption)} · TFO {kg(r.output)} · outside {kg(r.received)}</div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div class="table-wrap">
      <table class="ftable">
        <thead><tr><th class="txt"><span class="th">TPM yarn</span></th><th><span class="th">Consumption</span></th><th><span class="th">TFO output</span></th><th><span class="th">From outside</span></th><th><span class="th">Balance kg/day</span></th><th><span class="th">% of consumption</span></th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr>
              <td class="txt strong">{r.yarn.name}</td>
              <td>{fmt.n(r.consumption, 1)}</td>
              <td>{fmt.n(r.output, 1)}</td>
              <td>{fmt.n(r.received, 1)}</td>
              <td class={`strong ${r.balance < -0.05 ? 'bad' : r.balance > 0.05 ? 'good' : ''}`}>{signedKg(r.balance)}</td>
              <td class={r.balance < -0.05 ? 'bad' : r.balance > 0.05 ? 'good' : ''}>{signedPct(r.pct)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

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
function AllUnits({ idx, wide, showMoney, top, onOpenUnit }) {
  const r = useMemo(() => allUnitsRollup(idx), [idx]);
  const t = r.totals;
  return (
    <div class="planner">
      <NavBar large title="Planner" right={<HelpButton topic="planner" />} />
      {top}
      <div class="ptiles">
        {showMoney ? <Tile label="Group realisation" value={rs0(t.plantRealisation)} sub="per day, all units" accent /> : null}
        {showMoney ? <Tile label="Group profit" value={rs0(t.plantProfit)} sub="per day, each unit at its own cost per pick" tone={t.plantProfit !== null && t.plantProfit < 0 ? 'bad' : ''} accent /> : null}
        <Tile label="Yarn used" value={kg(t.yarnKg, 0)} sub="per day, all units" accent={!showMoney} />
        <Tile label="Looms planned" value={`${fmt.int(t.looms ?? 0)} of ${fmt.int(t.capacity)}`} sub="all units" />
        <Tile label="Production" value={mtr(t.metresPerDay)} sub="greige metres per day" />
      </div>
      <section class="section">
        <h2 class="section-header">Latest saved plan of each unit</h2>
        <div class="group">
          {r.units.map((u) => {
            const ut = u.model ? u.model.totals : null;
            return (
              <div class="plan-item">
                <div class="plan-item-top">
                  <div class="min0">
                    <div class="pline-name">{u.unit.name}</div>
                    <div class="pline-meta">{u.row ? `${u.row.name || 'Plan'} · ${fmt.date(u.row.plan_date)}` : 'No saved plan yet'}</div>
                  </div>
                  {ut ? (
                    <div class="plan-item-figs">
                      <div>{fmt.int(ut.looms)} looms · {kg(ut.yarnKg, 0)}</div>
                      {showMoney ? <div class="pline-meta">{rs0(ut.plantRealisation)} · profit {rs0(ut.plantProfit)}</div> : null}
                    </div>
                  ) : null}
                </div>
                <div class="plan-item-btns">
                  <button type="button" class="link-btn" onClick={() => { onOpenUnit(u.unit.id); window.scrollTo(0, 0); }}>{u.row ? 'Go to unit' : 'Make a plan'}</button>
                </div>
              </div>
            );
          })}
        </div>
        <p class="section-footer">Only saved plans count here. Save a plan in each unit to see the group's totals. To change a figure, open the unit and save its plan again.</p>
      </section>
      <section class="section">
        <h2 class="section-header">Yarn consumption · all units</h2>
        <AllUnitsYarn rows={r.consumption} wide={wide} />
      </section>
    </div>
  );
}

function AllUnitsYarn({ rows: allRows, wide }) {
  const [kind, setKind] = useState('both');
  if (!allRows.length) return <div class="group"><div class="pline"><div class="pline-meta">No saved plans with looms yet.</div></div></div>;
  const rows = byKind(allRows, kind);
  const filter = <KindFilter value={kind} onChange={setKind} />;
  if (!rows.length) return <>{filter}{kindEmpty(kind)}</>;
  const by = (r) => r.byUnit.map((x) => `${x.unit.name} ${fmt.n(x.kg, 1)}`).join(' · ');
  const total = rows.reduce((s, r) => s + r.total, 0);
  if (!wide) {
    return (
      <>
      {filter}
      <div class="group">
        {rows.map((r) => (
          <div class="pline">
            <div class="pline-top">
              <div class="pline-name">{r.yarn.name} {r.tpm ? <Badge kind="amber">TPM</Badge> : null}</div>
              <div class="pline-val">{kg(r.total)}</div>
            </div>
            <div class="pline-meta">{by(r)}</div>
          </div>
        ))}
        <div class="pline"><div class="pline-top"><div class="pline-name">Total{kind !== 'both' ? (kind === 'tpm' ? ' · TPM' : ' · base') : ''}</div><div class="pline-val">{kg(total)}</div></div></div>
      </div>
      </>
    );
  }
  return (
    <>
    {filter}
    <div class="table-wrap">
      <table class="ftable">
        <thead><tr><th class="txt"><span class="th">Yarn</span></th><th class="txt"><span class="th">Kind</span></th><th><span class="th">Warp kg/day</span></th><th><span class="th">Weft kg/day</span></th><th><span class="th">Total kg/day</span></th><th class="txt"><span class="th">By unit, kg/day</span></th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr>
              <td class="txt strong">{r.yarn.name}</td>
              <td class="txt">{r.tpm ? <Badge kind="amber">TPM</Badge> : <Badge>Base</Badge>}</td>
              <td>{fmt.n(r.warp, 1)}</td>
              <td>{fmt.n(r.weft, 1)}</td>
              <td class="strong">{fmt.n(r.total, 1)}</td>
              <td class="txt muted">{by(r)}</td>
            </tr>
          ))}
          <tr><td class="txt strong">Total</td><td class="txt muted">{kind === 'both' ? '' : kind === 'tpm' ? 'TPM' : 'Base'}</td><td /><td /><td class="strong">{fmt.n(total, 1)}</td><td /></tr>
        </tbody>
      </table>
    </div>
    </>
  );
}
