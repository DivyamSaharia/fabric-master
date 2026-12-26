// Units (1.49.0): a card for each unit, a page to read with the cost per pick first, and Edit for everything it is made of.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { fabricCalc, fmt, isTpm, num, spindlesForUnit, tfoEff, tfoOutput, truthy, unitProfit, yarnDenier } from '../calc.js';
import { deleteSpeed, deleteUnit, getIndex, saveSpeed, saveUnit, toast, useStore, takeDraft } from '../store.js';
import { back, go, replace, useLeaveGuard } from '../router.js';
import { askConfirm } from '../confirm.js';
import { DEFAULT_SPINDLES_PER_SIDE, typeCapacity } from '../machines.js';
import { scrollToEl } from '../scroller.js';
import { Button, Empty, Icon, IconButton, Link, NavBar, NumField, Page, Row, Section, Segmented, SelectField, Sheet, TextButton, Toggle, classBadge, History, useWide } from '../ui.jsx';
import { Box, Fd, Swatch, fp } from '../parts.jsx';
import { HelpButton } from './guide.jsx';
import { PanBlocks, coverOf, speedFix } from './fabrics.jsx';
import { openFix } from './fixSheets.jsx';
import { stockByWidth, stockLine, unitWidths } from '../reeds.js';

// Units deleted from their Edit screen: their own page is still one step back, and is passed over.
const deleted = new Set();
const sum = (rows, f) => rows.reduce((a, r) => a + (f(r) ?? 0), 0);

export function UnitList() {
  const st = useStore();
  const idx = getIndex();
  const wide = useWide();
  const units = (st.tables.Units || []).slice().sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return (
    <Page>
      <NavBar large title="Units" right={<><HelpButton screen="units" />{wide ? <button type="button" class="btn sm" onClick={() => go('/unit/new')}><Icon.plus size={18} />New unit</button> : <IconButton solid label="Add unit" onClick={() => go('/unit/new')}><Icon.plus /></IconButton>}</>} />
      {units.length ? (
        <div class="ucards">
          {units.map((u) => {
            const looms = sum(idx.loomGroupsByUnit[u.id] || [], (g) => num(g.looms)), types = idx.tfoTypesByUnit[u.id] || [];
            const machines = sum(types, (t) => typeCapacity(t).machines);
            return (
              <button type="button" class="ucard" onClick={() => go(`/unit/${u.id}`)}>
                <b>{u.name}</b><small>{u.notes || u.type || 'Unit'}</small>
                <dl>
                  <div><dt>Cost per pick</dt><dd>{fp(num(u.cost_per_pick))}</dd></div>
                  <div><dt>Looms</dt><dd>{looms ? fmt.int(looms) : '—'}</dd></div>
                  <div><dt>TFO machines</dt><dd>{!truthy(u.has_tfo) ? 'None' : machines ? fmt.int(machines) : '—'}</dd></div>
                  <div><dt>Fabrics</dt><dd>{(idx.assignmentsByUnit[u.id] || []).length}</dd></div>
                </dl>
              </button>
            );
          })}
        </div>
      ) : (
        <Empty title={st.status.loading ? 'Loading…' : 'No units yet'} text="Add each airjet or waterjet unit with its cost per pick." action={<Button onClick={() => go('/unit/new')}>Add unit</Button>} />
      )}
    </Page>
  );
}

// query.speedYarn / query.speedType (1.39.0): a "Set TFO speed" link opens Add speed with that yarn and TFO type filled in.
export function UnitDetail({ id, query = {} }) {
  const st = useStore();
  const idx = getIndex();
  const unit = idx.unitsById[id];
  const [allFabrics, setAllFabrics] = useState(false);
  const [speed, setSpeed] = useState(() => {
    if (!query.speedYarn) return null;
    const have = (idx.speedsByUnit[id] || []).find((s) => s.yarn_id === query.speedYarn && s.tfo_type_id === query.speedType);
    return have ? { ...have } : { unit_id: id, yarn_id: query.speedYarn, tfo_type_id: query.speedType || '' };
  });
  const gone = !unit && deleted.has(id);
  useEffect(() => { if (gone) replace('/units'); }, [gone]);
  if (gone) return <Page><NavBar title="Unit" backLabel="Units" backTo="/units" /></Page>;
  if (!unit) {
    return (
      <Page>
        <NavBar title="Unit" backLabel="Units" backTo="/units" />
        <Empty title={st.status.loading ? 'Loading…' : 'Unit not found'} text={st.status.loading ? '' : 'It may have been deleted.'} />
      </Page>
    );
  }
  const types = idx.tfoTypesByUnit[id] || [];
  const speeds = idx.speedsByUnit[id] || [];
  const groups = idx.loomGroupsByUnit[id] || [];
  const hasTfo = truthy(unit.has_tfo);
  const eff = num(unit.loom_eff_pct);
  const fabrics = (idx.assignmentsByUnit[id] || []).map((a) => idx.fabricsById[a.fabric_id]).filter(Boolean).map((f) => { const c = fabricCalc(f, idx); return { f, c, p: unitProfit(c, unit).profitPerPick }; });
  const best = fabrics.slice().sort((a, b) => (b.p ?? -1e9) - (a.p ?? -1e9) || String(a.f.name).localeCompare(String(b.f.name)));
  const shown = allFabrics ? best : best.slice(0, 12);
  const tpmFabrics = fabrics.filter((x) => x.c.tpmLines.length).sort((a, b) => String(a.f.name).localeCompare(String(b.f.name)));

  // speed table grouped by TPM yarn
  const byYarn = {};
  for (const s of speeds) (byYarn[s.yarn_id] ||= []).push(s);
  const yarnIds = Object.keys(byYarn).sort((a, b) => String((idx.yarnsById[a] || {}).name).localeCompare(String((idx.yarnsById[b] || {}).name)));

  // TPM yarns used by this unit's fabrics that lack a speed on some TFO type
  const missing = [];
  const needYarns = new Map();
  for (const { c } of tpmFabrics) for (const x of c.tpmLines) needYarns.set(x.yarn.id, x.yarn);
  for (const y of needYarns.values()) for (const t of types) if (!speeds.some((s) => s.yarn_id === y.id && s.tfo_type_id === t.id)) missing.push({ y, t });
  const openEdit = (part) => go(`/unit/${id}/edit${part ? `?focus=${part}` : ''}`);

  return (
    <Page cls="k-narrow">
      <NavBar title={unit.name} sub={[unit.type, unit.notes].filter(Boolean).join(', ') || 'Unit'} backLabel="Units" backTo="/units" right={<><HelpButton screen="units" /><IconButton label="Edit" onClick={() => openEdit()}><Icon.edit /></IconButton></>} />
      <div class="answer flat">
        <p>Cost per pick</p>
        <div class="hero"><b>{fp(num(unit.cost_per_pick))}</b><span>{eff === null ? 'loom efficiency not set' : `looms run at ${fmt.n(eff, eff % 1 ? 1 : 0)}% efficiency`}</span></div>
      </div>

      <Section header="Looms" footer={groups.length ? null : 'Add loom groups from Edit to plan this unit in the Planner.'}>
        {groups.map((g) => <Row label={[num(g.reed_width_cm) ? `${fmt.int(num(g.reed_width_cm))} cm` : null, g.shedding].filter(Boolean).join(', ') || 'Loom group'} sub={g.make} value={num(g.looms) ? `${fmt.int(num(g.looms))} looms` : '—'} />)}
        {!groups.length ? <Row label="No loom groups yet" /> : null}
      </Section>

      {hasTfo ? (
        <>
          <Section header="TFO machines" footer={types.length ? null : 'Add a TFO type from Edit for each set of machines that runs at its own speed, e.g. M/C 1–12 and M/C 13–16.'}>
            {types.map((t) => {
              const cap = typeCapacity(t);
              return <Row label={t.name} sub={cap.machines === null ? 'number of machines not set' : `${fmt.int(cap.machines)} machines, ${fmt.int(cap.sides)} sides, ${fmt.int(cap.spindles)} spindles`} value={tfoEff(null, t, unit) === null ? '—' : `${tfoEff(null, t, unit)}%`} valueSub={tfoEff(null, t, unit) === null ? 'efficiency not set' : num(t.efficiency) === null ? 'unit default' : 'efficiency'} />;
            })}
            {!types.length ? <Row label="No TFO types yet" /> : null}
          </Section>

          <Section header="TFO speeds" side={types.length ? <Link onClick={() => setSpeed({ unit_id: id })}>Add speed</Link> : null} footer="RPM is entered already multiplied by 2. The app does not double it.">
            {yarnIds.map((yid) =>
              byYarn[yid]
                .slice()
                .sort((a, b) => String((types.find((t) => t.id === a.tfo_type_id) || {}).name).localeCompare(String((types.find((t) => t.id === b.tfo_type_id) || {}).name)))
                .map((s) => {
                  const y = idx.yarnsById[yid];
                  const t = types.find((x) => x.id === s.tfo_type_id);
                  const e = tfoEff(s, t, unit);
                  const q = y ? tfoOutput(s.rpm, y.tpm, e, yarnDenier(y, idx)) : null;
                  return (
                    <Row
                      label={y ? y.name : 'Yarn deleted'}
                      sub={`${t ? t.name : 'Type deleted'}, ${fmt.int(num(s.rpm))} RPM, ${e === null ? 'efficiency not set' : `${e}%`}`}
                      value={q === null ? '—' : `${fmt.n(q, 3)} kg`}
                      valueSub="a spindle, a day"
                      onClick={() => setSpeed(s)}
                    />
                  );
                }),
            )}
            {!speeds.length ? <Row label="No speeds yet" sub="Each TPM yarn needs one on each TFO type." /> : null}
          </Section>
          {missing.length ? (
            <details class="fixes" open={missing.length < 4}>
              <summary><h2>{missing.length} TFO {missing.length === 1 ? 'speed' : 'speeds'} to add</h2><Icon.down size={18} /></summary>
              {missing.map((m) => <div><span>{m.y.name} on {m.t.name}</span><button type="button" onClick={() => openFix(speedFix(id, m.y.id, m.t.id))}>Set speed</button></div>)}
            </details>
          ) : null}
        </>
      ) : null}

      {groups.length ? (
        <Section id="sec-reed-stock" header="Reeds in stock" side={<Link label="Change reed stock" onClick={() => openEdit('reeds')}>Change</Link>} footer="Every usable reed the unit owns, on a loom or in the store.">
          {unitWidths(groups).map((w) => {
            const rows = stockByWidth(id, idx)[w] || [];
            return <Row label={`${fmt.int(w)} cm`} sub={rows.length ? `${fmt.int(sum(rows, (r) => r.qty))} reeds` : 'The Planner can then warn you when reeds run short.'} value={rows.length ? stockLine(rows) : 'None entered'} />;
          })}
        </Section>
      ) : null}

      <Section header="Fabrics here, best profit first" side={fabrics.length ? <Link onClick={() => go(`/fabrics?unit=${id}`)}>Open in Fabrics</Link> : null} footer={fabrics.length ? 'Profit per pick, on master rates.' : null}>
        {shown.map(({ f, c, p }) => (
          <button type="button" class="row frow" onClick={() => go(`/fabric/${f.id}`)}>
            <Swatch fabric={f} ends={c.totalEnds} size={36} photo={coverOf(f.id, idx)} />
            <span class="row-main"><span class="row-label f-name">{f.name}</span><span class="row-sub">{fp(c.realisationNetPerPick)} a pick</span></span>
            <span class={`row-value f-val ${p === null ? '' : p >= 0 ? 'up' : 'dn'}`}>{fmt.signedPick(p)}</span>
          </button>
        ))}
        {best.length > shown.length ? <button type="button" class="add-row" onClick={() => setAllFabrics(true)}>Show all {best.length}</button> : null}
        {!fabrics.length ? <Row label="No fabric runs here yet" sub="Choose units on a fabric's Edit page." /> : null}
      </Section>

      {hasTfo && tpmFabrics.length ? (
        <details class="moref out">
          <summary><span>Spindles for one loom, by fabric</span><small>{tpmFabrics.length} TPM {tpmFabrics.length === 1 ? 'fabric' : 'fabrics'}</small><Icon.down size={16} /></summary>
          <Section footer="For each TFO type, single and double panna.">
            {tpmFabrics.map(({ f, c }) => <SpindleCard fabric={f} calc={c} unit={unit} idx={idx} />)}
          </Section>
        </details>
      ) : null}
      {!hasTfo ? <p class="note">This unit has no TFO division. Turn it on from Edit to add TFO types and speeds.</p> : null}
      <History row={unit} what="unit" />

      <SpeedSheet speed={speed} unit={unit} idx={idx} onClose={() => setSpeed(null)} />
    </Page>
  );
}

function SpindleCard({ fabric, calc, unit, idx }) {
  const spins = spindlesForUnit(calc, fabric, unit, idx);
  return (
    <button type="button" class="unit-card row-btn" onClick={() => go(`/fabric/${fabric.id}/production`)}>
      <div class="unit-head">
        <div class="min0">
          <div class="row-label strong">{fabric.name}</div>
          <div class="row-sub">{calc.tpmLines.map((x) => `${x.line.side} ${x.yarn.name}`).join(', ')}</div>
        </div>
        {classBadge(calc.tfoClass)}
      </div>
      {spins.length ? <PanBlocks calc={calc} fabric={fabric} unit={unit} idx={idx} plain /> : <div class="row-sub">Add TFO types to this unit to see spindles.</div>}
    </button>
  );
}

// Add, change or remove one TFO speed. Also opened by the "Set speed" fixes on other screens (fixSheets.jsx).
export function SpeedSheet({ speed, unit, idx, onClose }) {
  const [s, setS] = useState(speed || {});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setS(speed ? { ...speed } : {});
  }, [speed]);
  if (!speed) return null;
  const types = idx.tfoTypesByUnit[unit.id] || [];
  const tpmYarns = Object.values(idx.yarnsById).filter(isTpm).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const y = idx.yarnsById[s.yarn_id];
  const type = types.find((t) => t.id === s.tfo_type_id) || null;
  const eff = tfoEff(s, type, unit);
  const typeEff = tfoEff(null, type, unit);
  const q = y ? tfoOutput(s.rpm, y.tpm, eff, yarnDenier(y, idx)) : null;
  const up = (k) => (v) => setS((x) => ({ ...x, [k]: v }));
  return (
    <Sheet
      open={!!speed}
      onClose={onClose}
      title={speed.id ? 'Edit speed' : 'Add speed'}
      footer={
        <div class="btn-pair">
          {speed.id ? <Button kind="danger" busy={busy} onClick={async () => {
            const was = idx.yarnsById[speed.yarn_id], on = types.find((t) => t.id === speed.tfo_type_id);
            if (!(await askConfirm({ title: 'Remove this speed?', text: `${was ? was.name : 'This yarn'}${on ? ` on ${on.name}` : ''}, ${fmt.int(num(speed.rpm))} RPM. Its output and spindles there stop showing, for everyone, until a speed is added again.`, yes: 'Remove speed', danger: true }))) return;
            setBusy(true);
            try { await deleteSpeed(speed.id); onClose(); } catch (e) { toast(e.message, 'error'); }
            setBusy(false);
          }}>Remove</Button> : null}
          <Button busy={busy} onClick={async () => {
            if (!s.yarn_id || !s.tfo_type_id || !num(s.rpm)) {
              toast('Choose the TPM yarn and TFO type, and enter the RPM', 'error');
              return;
            }
            if (!(num(s.rpm) > 0)) {
              toast('RPM must be a number above zero', 'error');
              return;
            }
            if (String(s.efficiency ?? '').trim() !== '' && num(s.efficiency) === null) {
              toast('Efficiency must be a number', 'error');
              return;
            }
            // one speed for a yarn on a TFO type: adding or moving another onto it would replace the one there without a word
            // (a speed whose yarn and type stay the same may be changed also where the master already holds the pair twice)
            if (!(speed.id && s.yarn_id === speed.yarn_id && s.tfo_type_id === speed.tfo_type_id) && (idx.speedsByUnit[unit.id] || []).some((x) => x.id !== speed.id && x.yarn_id === s.yarn_id && x.tfo_type_id === s.tfo_type_id)) {
              toast(`This yarn already has a speed on ${type ? type.name : 'that TFO type'}. Change that one instead.`, 'error');
              return;
            }
            setBusy(true);
            try {
              await saveSpeed({ id: s.id, unit_id: unit.id, yarn_id: s.yarn_id, tfo_type_id: s.tfo_type_id, rpm: num(s.rpm), efficiency: s.efficiency === '' || s.efficiency === undefined ? '' : num(s.efficiency) });
              onClose();
            } catch (e) {
              toast(e.message, 'error');
            }
            setBusy(false);
          }}>Save</Button>
        </div>
      }
    >
      <Section header={unit.name} footer={<><strong class="note-strong">Enter RPM already multiplied by 2. The app does not double it.</strong>{y && !num(y.tpm) ? ' This TPM yarn has no TPM value yet. Add it in Yarns.' : ''}</>}>
        <div class="sel-full"><SelectField label="TPM yarn" required value={s.yarn_id} onChange={up('yarn_id')} options={tpmYarns.map((t) => ({ value: t.id, label: t.name }))} /></div>
        <SelectField label="TFO type" required value={s.tfo_type_id} onChange={up('tfo_type_id')} options={types.map((t) => ({ value: t.id, label: t.name }))} />
        <NumField label="RPM" hint="already × 2" required value={s.rpm} onInput={up('rpm')} />
        <NumField label="Efficiency" value={s.efficiency} onInput={up('efficiency')} suffix="%" placeholder={typeEff !== null ? String(typeEff) : ''} hint={type ? `blank = ${type.name}'s` : undefined} />
      </Section>
      <Section>
        <Row label="Output" strong value={<span class="strong">{q === null ? '—' : `${fmt.n(q, 3)} kg`}</span>} valueSub="per spindle per day" />
      </Section>
    </Sheet>
  );
}

const blankUnit = () => ({ name: '', type: 'Airjet', cost_per_pick: '', loom_eff_pct: '', has_tfo: false, tfo_default_eff: '', notes: '' });

export function UnitEdit({ id, focus }) {
  const st = useStore();
  const existing = id ? getIndex().unitsById[id] : null;
  if (id && !existing) {
    return (
      <Page cls="k-narrow">
        <NavBar title="Unit" backLabel="Units" backTo="/units" />
        <Empty title={st.status.loading ? 'Loading…' : 'Unit not found'} />
      </Page>
    );
  }
  return <UnitEditForm key={id || 'new'} id={id} focus={focus} />;
}

function UnitEditForm({ id, focus }) {
  useStore();
  const idx = getIndex();
  const existing = id ? idx.unitsById[id] : null;
  // 1.47.0: "Open" on a "Not saved" banner: the edits the Sheet refused, read once
  const draft = useMemo(() => (existing ? takeDraft('unit', id) : null), []);
  const [u, setU] = useState(() => (draft ? { ...draft.u } : { ...blankUnit(), ...(existing || {}), has_tfo: existing ? truthy(existing.has_tfo) : false }));
  const [groups, setGroups] = useState(() => (draft ? draft.groups.map((g) => ({ ...g })) : existing ? (idx.loomGroupsByUnit[id] || []).map((g) => ({ ...g })) : []));
  const [types, setTypes] = useState(() => (draft ? draft.types.map((t) => ({ ...t })) : existing ? (idx.tfoTypesByUnit[id] || []).map((t) => ({ ...t })) : []));
  // Reed stock (1.43.0): one list per loom width of the unit
  const [stock, setStock] = useState(() => (draft ? draft.stock.map((r) => ({ ...r })) : existing ? ((idx.reedStockByUnit || {})[id] || []).map((r) => ({ id: r.id, width_cm: num(r.width_cm), reed_count: String(r.reed_count ?? ''), qty: String(r.qty ?? '') })).sort((a, b) => a.width_cm - b.width_cm || Number(a.reed_count) - Number(b.reed_count)) : []));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (focus !== 'reeds') return;
    setTimeout(() => { const el = document.getElementById('sec-reed-stock-edit'); scrollToEl(el); }, 120);
  }, []);
  // Cancel, Back or the back gesture asks before throwing away changes
  const startSnap = useRef(null);
  const snap = JSON.stringify([u, groups, types, stock]);
  if (startSnap.current === null) startSnap.current = draft ? '' : snap;
  const allowLeave = useLeaveGuard(snap !== startSnap.current, busy);
  const up = (k) => (v) => setU((x) => ({ ...x, [k]: v }));
  if (id && !existing) {
    return (
      <Page cls="k-narrow">
        <NavBar title="Unit" backLabel="Units" backTo="/units" />
        <Empty title="Unit not found" />
      </Page>
    );
  }
  const setGroup = (i, patch) => setGroups((gs) => gs.map((g, j) => (j === i ? { ...g, ...patch } : g)));
  const setType = (i, patch) => setTypes((ts) => ts.map((t, j) => (j === i ? { ...t, ...patch } : t)));

  async function save() {
    if (!String(u.name || '').trim()) {
      toast('Add a unit name first', 'error');
      return;
    }
    if (u.cost_per_pick !== '' && num(u.cost_per_pick) === null) {
      toast('Cost per pick must be a number', 'error');
      return;
    }
    // a figure that is not a number would be saved as blank, and the profit, metres and spindles that use it would go
    const bad = [[u.loom_eff_pct, 'Loom efficiency'], ...groups.flatMap((g) => [[g.reed_width_cm, 'Reed width'], [g.looms, 'The number of looms']]),
      ...(u.has_tfo ? [[u.tfo_default_eff, 'Default TFO efficiency'], ...types.flatMap((t) => [[t.machines, `Machines of ${t.name || 'a TFO type'}`], [t.spindles_per_side, `Spindles a side of ${t.name || 'a TFO type'}`], [t.efficiency, `Efficiency of ${t.name || 'a TFO type'}`]])] : [])]
      .find(([v]) => String(v ?? '').trim() !== '' && num(v) === null);
    if (bad) {
      toast(`${bad[1]} must be a number`, 'error');
      return;
    }
    // a type with no name is not saved, and one already in the master would go with its speeds without a word
    if (u.has_tfo && types.some((t) => !String(t.name || '').trim() && (t.id || [t.machines, t.spindles_per_side, t.efficiency].some((v) => String(v ?? '').trim() !== '')))) {
      toast('Name every TFO type, or remove it with ✕', 'error');
      return;
    }
    const keptTypes = u.has_tfo ? types : [];
    const dropping = (idx.tfoTypesByUnit[id] || []).filter((t) => !keptTypes.some((x) => x.id === t.id));
    if (dropping.length && !(await askConfirm({ title: `Remove ${dropping.map((t) => t.name).join(', ')}?`, text: 'Its TFO speeds are removed too.', yes: 'Remove and save', danger: true }))) return;
    // reed stock of a loom width the unit no longer has goes too (1.43.0)
    const widthsNow = unitWidths(groups);
    const lostWidths = [...new Set(stock.filter((r) => !widthsNow.includes(r.width_cm)).map((r) => r.width_cm))];
    if (lostWidths.length && !(await askConfirm({ title: `Remove the ${lostWidths.map((w) => `${fmt.int(w)} cm`).join(' and ')} reed stock?`, text: `The unit has no loom group of ${lostWidths.length === 1 ? 'that width' : 'those widths'} now, so its reed stock is removed when you save.`, yes: 'Remove and save', danger: true }))) return;
    setBusy(true);
    try {
      const uid = await saveUnit(
        { ...u, name: u.name.trim(), cost_per_pick: num(u.cost_per_pick) ?? '', tfo_default_eff: num(u.tfo_default_eff) ?? '', loom_eff_pct: num(u.loom_eff_pct) ?? '' },
        groups.map((g) => ({ ...g, reed_width_cm: num(g.reed_width_cm) ?? '', looms: num(g.looms) ?? '' })),
        u.has_tfo ? types.map((t) => ({ ...t, machines: num(t.machines) ?? '', spindles_per_side: num(t.spindles_per_side) ?? '', efficiency: num(t.efficiency) ?? '' })) : [],
        stock.filter((r) => String(r.reed_count).trim() !== '' || String(r.qty).trim() !== ''),
        { draft: { u, groups, types, stock } },
      );
      if (!allowLeave()) return;
      if (existing) back(`/unit/${uid}`);
      else replace(`/unit/${uid}`);
    } catch (e) {
      toast(e.message, 'error');
    }
    setBusy(false);
  }

  const drop = (set, i) => () => set((xs) => xs.filter((_, j) => j !== i));
  return (
    <Page form cls="k-edit">
      <NavBar
        title={existing ? `Edit ${existing.name}` : 'New unit'}
        left={<TextButton onClick={() => back(existing ? `/unit/${id}` : '/units')}>Cancel</TextButton>}
        right={<><HelpButton screen="edit-unit" /><button type="button" class="btn sm" onClick={save} disabled={busy} title="Save (Ctrl+S)">{busy ? 'Saving…' : 'Save'}</button></>}
      />
      <section class="section">
        <h2>Unit</h2>
        <div class="card pad">
          <Fd col label="Name"><Box text label="Name" value={u.name} ph="e.g. Unit 2" autofocus={!existing} onInput={up('name')} /></Fd>
          <Fd col label="Loom type"><Segmented label="Loom type" options={['Airjet', 'Waterjet']} value={u.type || 'Airjet'} onChange={up('type')} /></Fd>
          <Fd label="Cost per pick" hint="₹ a metre, for each pick"><Box label="Cost per pick" pre="₹" value={u.cost_per_pick} ph="e.g. 0.2" onInput={up('cost_per_pick')} /></Fd>
          <Fd label="Loom efficiency" hint="for every fabric in the unit"><Box label="Loom efficiency" post="%" value={u.loom_eff_pct} ph="e.g. 93" onInput={up('loom_eff_pct')} /></Fd>
          <Fd col label="Notes" hint="shown under the name"><Box text label="Notes" value={u.notes} ph="e.g. Toyota airjet" onInput={up('notes')} /></Fd>
        </div>
      </section>

      <section class="section">
        <h2>Loom groups</h2>
        <div class="list">
          {groups.map((g, i) => (
            <div class="gline">
              <div class="yline top0">
                <Box label="Reed width in cm" whole value={g.reed_width_cm} post="cm" ph="e.g. 190" onInput={(v) => setGroup(i, { reed_width_cm: v })} />
                <Box label="Number of looms" whole value={g.looms} post="looms" ph="0" onInput={(v) => setGroup(i, { looms: v })} />
                <IconButton label="Remove loom group" onClick={drop(setGroups, i)}><Icon.x size={18} /></IconButton>
              </div>
              <div class="yline">
                <Segmented label="Shedding" options={['Plain', 'Cam', 'Dobby']} value={g.shedding || 'Plain'} onChange={(v) => setGroup(i, { shedding: v })} />
                <Box text label="Make" value={g.make} ph="Make" onInput={(v) => setGroup(i, { make: v })} />
              </div>
            </div>
          ))}
          <button type="button" class="add-row" onClick={() => setGroups((gs) => [...gs, { make: '', reed_width_cm: '', shedding: 'Plain', looms: '' }])}><Icon.plus size={18} />Add loom group</button>
        </div>
        <p class="note">One group for each loom width and shedding. The Planner uses these loom counts.</p>
      </section>

      <ReedStockEdit groups={groups} stock={stock} setStock={setStock} />

      <section class="section">
        <h2>TFO</h2>
        <div class="list">
          <Toggle label="TFO division" value={!!u.has_tfo} onChange={up('has_tfo')} />
          {u.has_tfo ? <div class="gline"><Fd label="Default TFO efficiency" hint="for types without their own"><Box label="Default TFO efficiency" value={u.tfo_default_eff} post="%" ph="e.g. 90" onInput={up('tfo_default_eff')} /></Fd></div> : null}
          {u.has_tfo ? types.map((t, i) => (
            <div class="gline">
              <div class="yline top0">
                <Box text label="TFO type name" value={t.name} ph="e.g. M/C 1–12" onInput={(v) => setType(i, { name: v })} />
                <IconButton label="Remove TFO type" onClick={drop(setTypes, i)}><Icon.x size={18} /></IconButton>
              </div>
              <Fd label="Machines"><Box label="Number of machines" whole value={t.machines} ph="e.g. 12" onInput={(v) => setType(i, { machines: v })} /></Fd>
              <Fd label="Spindles a side"><Box label="Spindles per side" whole value={t.spindles_per_side} ph={String(DEFAULT_SPINDLES_PER_SIDE)} onInput={(v) => setType(i, { spindles_per_side: v })} /></Fd>
              <Fd label="Efficiency"><Box label="TFO type efficiency" value={t.efficiency} post="%" ph={u.tfo_default_eff !== '' && u.tfo_default_eff !== undefined ? String(u.tfo_default_eff) : 'e.g. 85'} onInput={(v) => setType(i, { efficiency: v })} /></Fd>
            </div>
          )) : null}
          {u.has_tfo ? <button type="button" class="add-row" onClick={() => setTypes((ts) => [...ts, { name: '' }])}><Icon.plus size={18} />Add TFO type</button> : null}
        </div>
        {u.has_tfo ? <p class="note">Speeds are added on the unit page.</p> : null}
      </section>

      {existing ? (
        <div class="actions">
          <Button kind="danger" onClick={async () => {
            if (!(await askConfirm({ title: `Delete ${existing.name}?`, text: 'Its fabric links, loom groups, reed stock, TFO types and speeds go too, for everyone. Fabrics stay.', yes: `Delete ${existing.name}`, danger: true }))) return;
            try {
              await deleteUnit(existing.id);
              deleted.add(existing.id);
              if (allowLeave()) back('/units');
            } catch (e) {
              toast(e.message, 'error');
            }
          }}><Icon.trash size={20} /> Delete unit</Button>
        </div>
      ) : null}
    </Page>
  );
}

// Reed stock on the unit's edit screen (1.43.0): one list per loom width of the unit (from the loom groups above),
// each row a reed count and how many reeds. The same reed twice in one width is refused on save.
function ReedStockEdit({ groups, stock, setStock }) {
  const widths = unitWidths(groups);
  const loomsAt = (w) => groups.filter((g) => num(g.reed_width_cm) === w).reduce((a, g) => a + (num(g.looms) ?? 0), 0);
  const set = (row, patch) => setStock((rs) => rs.map((r) => (r === row ? { ...r, ...patch } : r)));
  return (
    <section class="section" id="sec-reed-stock-edit">
      <h2>Reed stock</h2>
      {widths.map((w) => (
        <div class="card pad reed-width">
          <h3>{fmt.int(w)} cm, {fmt.int(loomsAt(w))} looms</h3>
          {stock.filter((r) => r.width_cm === w).map((r) => (
            <div class="yline">
              <Box label={`Reed count ${w} cm`} whole pre="Reed" value={r.reed_count} ph="e.g. 88" onInput={(v) => set(r, { reed_count: v })} />
              <Box label={`Reeds of ${r.reed_count || 'this count'} at ${w} cm`} whole value={r.qty} post="reeds" ph="0" onInput={(v) => set(r, { qty: v })} />
              <IconButton label="Remove reed" onClick={() => setStock((rs) => rs.filter((x) => x !== r))}><Icon.x size={18} /></IconButton>
            </div>
          ))}
          <div class="fd"><Link label={`Add a reed, ${fmt.int(w)} cm`} onClick={() => setStock((rs) => [...rs, { id: null, width_cm: w, reed_count: '', qty: '' }])}>Add a reed</Link></div>
        </div>
      ))}
      <p class="note">{widths.length ? 'Count every usable reed the unit owns, on a loom or in the store.' : 'Add loom groups with a width first.'}</p>
    </section>
  );
}
