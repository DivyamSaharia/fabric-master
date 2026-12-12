// Compare (1.41.0): several fabrics side by side for one unit × loom width × TFO type. Spindles per loom per day for warp
// and weft (from spindleRequirement, as on the fabric page), realisation per pick with VATAV and per side realisation.
// The address carries everything: #/fabrics/compare?f=<id>,<id>&unit=<id>&width=<cm or cm-make>&type=<id>[&looms=N].
// 1.44.0: each fabric can use its own TFO type for warp and for weft (&wt=<fid>:<type>,…&ft=<fid>:<type>,…; only the
// choices that were set apart from the screen's type, which stays the default for the rest), and two totals: Total spindles
// and Total per side realisation (spindleCompareSides). Changing the screen's type keeps every fabric's own choice.
// Master figures only: temporary rates are cleared when the fabric page is left (app.jsx), and none can be set here.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { compareWidths, fabricCalc, fabricLabel, fmt, num, spindleCompareSides, totalSpindlesShown, truthy } from '../calc.js';
import { getIndex, useStore } from '../store.js';
import { back, go, replace } from '../router.js';
import { Chip, Empty, Icon, NavBar, NumField, SearchPicker, Section, SelectField } from '../ui.jsx';
import { HelpButton } from './guide.jsx';
import { FixLink, comparePath, rpmPath, speedPath } from './fabrics.jsx';

const tfoUnits = (idx) =>
  Object.values(idx.unitsById)
    .filter((u) => truthy(u.has_tfo) && (idx.tfoTypesByUnit[u.id] || []).length)
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));

// The screen's settings from the address, each checked against the master (a stale id falls back, never breaks).
export function compareState(query, idx) {
  const units = tfoUnits(idx);
  const unit = units.find((u) => u.id === query.unit) || units[0] || null;
  const widths = unit ? compareWidths(unit, idx) : [];
  const width = widths.find((w) => w.key === String(query.width || '')) || widths[0] || null;
  const types = unit ? idx.tfoTypesByUnit[unit.id] || [] : [];
  const type = types.find((t) => t.id === query.type) || types[0] || null;
  const ids = [];
  for (const id of String(query.f || '').split(',').map((s) => s.trim()).filter(Boolean)) if (idx.fabricsById[id] && !ids.includes(id)) ids.push(id);
  const n = Math.floor(num(query.looms) ?? 1);
  // a fabric's own warp / weft type: only for a fabric on screen and a type of this unit (a stale one is dropped)
  const own = (text) => {
    const out = {};
    for (const part of String(text || '').split(',')) {
      const k = part.indexOf(':');
      const fid = part.slice(0, k).trim(), tid = part.slice(k + 1).trim();
      if (k > 0 && ids.includes(fid) && types.some((t) => t.id === tid)) out[fid] = tid;
    }
    return out;
  };
  return { units, unit, widths, width, types, type, ids, looms: n >= 1 ? n : 1, warpTypes: own(query.wt), weftTypes: own(query.ft) };
}

// The TFO type a fabric's warp or weft uses: its own choice, else the screen's type.
export const sideTypeId = (s, fid, sideName) => (sideName === 'warp' ? s.warpTypes : s.weftTypes)[fid] || (s.type ? s.type.id : '');

const sideCell = (c, unit, looms) => {
  if (!c) return <span class="sr-none">—</span>;
  if (c.state === 'value') return <span class="tnum strong">{fmt.int(Math.round(c.value * looms))}</span>;
  if (c.state === 'speed') return <FixLink to={speedPath(unit.id, c.speedYarn, c.typeId)}>Set speed</FixLink>;
  return <span class="sr-none">—</span>;
};

export function Compare({ query }) {
  const st = useStore();
  const idx = getIndex();
  const s = useMemo(() => compareState(query, idx), [query, idx]);
  const [looms, setLooms] = useState(String(s.looms));
  useEffect(() => { setLooms(String(s.looms)); }, [s.looms]);
  const set = (patch) => {
    const next = { f: s.ids.join(','), unit: s.unit ? s.unit.id : '', width: s.width ? s.width.key : '', type: s.type ? s.type.id : '', looms: s.looms, wt: s.warpTypes, ft: s.weftTypes, ...patch };
    replace(comparePath(next));
  };
  const nLooms = s.looms;
  const cols = useMemo(() => {
    if (!s.unit || !s.width || !s.type) return [];
    return s.ids.map((id) => {
      const fabric = idx.fabricsById[id];
      const calc = fabricCalc(fabric, idx);
      const r = spindleCompareSides(calc, fabric, s.unit, idx, { width: s.width.width, make: s.width.make, warpTypeId: sideTypeId(s, id, 'warp'), weftTypeId: sideTypeId(s, id, 'weft') });
      r.assigned = (idx.assignmentsByFabric[id] || []).some((a) => a.unit_id === s.unit.id);
      return r;
    });
  }, [idx, s]);
  // fabrics with a TPM yarn, those assigned to the unit first; the ones already on screen are left out
  const options = useMemo(() => {
    if (!s.unit) return [];
    const mine = [], other = [];
    for (const f of Object.values(idx.fabricsById)) {
      if (s.ids.includes(f.id)) continue;
      const c = fabricCalc(f, idx);
      if (!c.tpmLines.length) continue;
      const o = { value: f.id, label: fabricLabel(f) };
      ((idx.assignmentsByFabric[f.id] || []).some((a) => a.unit_id === s.unit.id) ? mine : other).push(o);
    }
    const by = (a, b) => a.label.localeCompare(b.label);
    return [mine.length ? { group: `Assigned to ${s.unit.name}`, options: mine.sort(by) } : null, other.length ? { group: 'Other TPM fabrics', options: other.sort(by) } : null].filter(Boolean);
  }, [idx, s.unit, s.ids]);

  const nav = <NavBar title="Compare" backLabel="Back" onBack={() => back('/fabrics')} right={<HelpButton screen="compare" />} />;
  if (!s.unit) {
    return (
      <div>
        {nav}
        <Empty title={st.status.loading ? 'Loading…' : 'No unit has a TFO division'} text={st.status.loading ? '' : 'Compare needs a unit with TFO types. Set them on the unit page.'} />
      </div>
    );
  }
  const widthLabel = (w) => `${w.make ? `${w.make} ` : ''}${fmt.int(w.width)} cm${w.sheddings.length ? ` · ${w.sheddings.join(', ')}` : ''}`;
  const perLoom = nLooms === 1 ? 'per loom per day' : `for ${fmt.int(nLooms)} looms per day`;
  const rowHead = (label, sub) => <th scope="row" class="cmp-first"><div class="sr-name">{label}</div>{sub ? <div class="sr-sub">{sub}</div> : null}</th>;
  const realCell = (c) => {
    if (c.realisationPerPick !== null) return <span class="tnum strong">{fmt.pick(c.realisationPerPick)}</span>;
    if (c.calc.price === null) return <FixLink to={`/fabric/${c.fabric.id}/edit`}>Set sale rate</FixLink>;
    return <span class="sr-none">{c.calc.missing.length ? `No ${c.calc.missing[0]}` : '—'}</span>;
  };
  const perSideCell = (c, side) => {
    const x = c.sideReal && c.sideReal[side];
    if (!x) return <span class="sr-none">{c.reason || '—'}</span>;
    if (x.state === 'value') return <span class="tnum strong">{fmt.rs(x.value, 0)}</span>;
    if (x.state === 'speed') return <FixLink to={speedPath(s.unit.id, x.speedYarn, x.typeId)}>Set speed</FixLink>;
    if (x.state === 'norealisation') return realCell(c);
    return <span class="sr-none">—</span>;
  };
  const totalSideCell = (c) => {
    const x = c.total && c.total.perSide;
    if (!x) return <span class="sr-none">{c.reason || '—'}</span>;
    if (x.state === 'value') return <><span class="tnum strong">{fmt.rs(x.value, 0)}</span><span class="cmp-unit">/ side / day</span></>;
    if (x.state === 'speed') return <FixLink to={speedPath(s.unit.id, x.speedYarn, x.typeId)}>Set speed</FixLink>;
    if (x.state === 'norealisation') return realCell(c);
    return <span class="sr-none">—</span>;
  };
  const totalSpinCell = (c) => {
    const x = c.total && c.total.spindles;
    if (!x) return <span class="sr-none">—</span>;
    if (x.state === 'value') return <span class="tnum strong">{fmt.int(totalSpindlesShown(x, nLooms))}</span>;
    if (x.state === 'speed') return <FixLink to={speedPath(s.unit.id, x.speedYarn, x.typeId)}>Set speed</FixLink>;
    return <span class="sr-none">—</span>;
  };
  // a fabric's own warp / weft type: a small picker under its column (— for a side with no TPM yarn)
  const pickType = (fid, sideName, tid) => {
    const key = sideName === 'warp' ? 'wt' : 'ft';
    const m = { ...(sideName === 'warp' ? s.warpTypes : s.weftTypes) };
    if (tid === s.type.id) delete m[fid];
    else m[fid] = tid;
    set({ [key]: m });
  };
  const typeCell = (c, sideName) => {
    if (!(sideName === 'warp' ? c.warpYarns : c.weftYarns).length) return <span class="sr-none">—</span>;
    const v = sideTypeId(s, c.fabric.id, sideName);
    const word = sideName === 'warp' ? 'Warp' : 'Weft';
    return (
      <span class={`cmp-type${v !== s.type.id ? ' own' : ''}`}>
        <select value={v} aria-label={`${word} TFO for ${fabricLabel(c.fabric)}`} onChange={(e) => pickType(c.fabric.id, sideName, e.currentTarget.value)}>
          {s.types.map((t) => <option value={t.id}>{t.name}</option>)}
        </select>
        <Icon.chevron size={10} />
      </span>
    );
  };
  const loomSub = (c) => {
    if (c.state !== 'ok' && c.state !== 'norpm') return '';
    const r = c.row;
    return [r.panna ? `${r.panna === 2 ? 'double' : 'single'} panna` : null, r.loom && r.loom.rpm ? `${fmt.int(r.loom.rpm)} RPM` : null].filter(Boolean).join(' · ');
  };
  const spindleCells = (c) => {
    if (c.state === 'ok') return [sideCell(c.spindles.warp, s.unit, nLooms), sideCell(c.spindles.weft, s.unit, nLooms), totalSpinCell(c)];
    if (c.state === 'norpm') return <FixLink to={rpmPath(c.fabric.id, c.rpmField)}>{`Set ${c.rpmField === 'loom_rpm_dp' ? 'double' : 'single'} panna RPM`}</FixLink>;
    return <span class="sr-none">{c.reason}</span>;
  };
  const drop = (m, id) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== id));
  const remove = (id) => set({ f: s.ids.filter((x) => x !== id).join(','), wt: drop(s.warpTypes, id), ft: drop(s.weftTypes, id) });
  const names = (a) => (a.length ? [...new Set(a)].join(', ') : '—');
  const foot = 'A side is one side of a TFO machine. Spindles = kg of that side’s TPM yarn a loom uses per day (shortage included) ÷ kg one spindle twists per day on that side’s TFO type. '
    + 'Per side realisation = realisation per kg of the fabric’s TPM yarn (warp and weft together, with VATAV) × kg one side twists per day on that type. '
    + 'Total per side realisation = loom realisation per day ÷ the TFO sides the loom needs for warp and weft together. It does not change with Looms. '
    + 'It is realisation before any cost, not profit. Master rates and speeds only.';

  return (
    <div>
      {nav}
      <Section header="Compare spindle requirement">
        <SelectField label="Unit" value={s.unit.id} onChange={(v) => v && set({ unit: v, width: '', type: '', wt: '', ft: '' })} options={s.units.map((u) => ({ value: u.id, label: u.name }))} />
        <SelectField label="Loom width" value={s.width ? s.width.key : ''} onChange={(v) => v && set({ width: v })} options={s.widths.map((w) => ({ value: w.key, label: widthLabel(w) }))} placeholder="No loom groups" />
        <SelectField label="TFO type" value={s.type ? s.type.id : ''} onChange={(v) => v && set({ type: v })} options={s.types.map((t) => ({ value: t.id, label: t.name }))} />
        {s.types.length > 1 ? <div class="row cmp-note">Each fabric can use its own type for warp and weft below.</div> : null}
        <NumField label="Looms" hint="multiplies the spindles" value={looms} placeholder="1" onInput={(v) => { setLooms(v); const n = Math.floor(num(v) ?? 0); if (n >= 1) set({ looms: n }); }} />
        {s.width && s.width.looms && s.width.looms !== nLooms ? (
          <div class="row cmp-chips"><Chip onClick={() => set({ looms: s.width.looms })}>{`All ${fmt.int(s.width.looms)} looms of this width`}</Chip>{nLooms !== 1 ? <Chip onClick={() => set({ looms: 1 })}>One loom</Chip> : null}</div>
        ) : nLooms !== 1 ? <div class="row cmp-chips"><Chip onClick={() => set({ looms: 1 })}>One loom</Chip></div> : null}
      </Section>
      <div class="cmp-add">
        <SearchPicker label="Add fabric" title="Add a fabric to compare" placeholder="Add fabric" searchHint="Search TPM fabrics" value="" options={options} onChange={(v) => v && set({ f: [...s.ids, v].join(',') })} />
      </div>
      {!s.width ? (
        <Empty title="No loom groups" text={`Add loom groups on the ${s.unit.name} page first.`} />
      ) : !cols.length ? (
        <Empty title="Add fabrics to compare" text="Pick two or more TPM fabrics. Each one gets a column." />
      ) : (
        <Section header={`${s.unit.name} · ${widthLabel(s.width)} · ${s.type.name}`} footer={foot}>
          <div class="cmp-scroll">
            <table class="cmp-table">
              <thead>
                <tr>
                  <th class="cmp-first cmp-corner"><div class="sr-sub">{s.width.looms ? `${fmt.int(s.width.looms)} looms of this width` : ''}</div></th>
                  {cols.map((c) => (
                    <th class="cmp-fab" scope="col">
                      <div class="cmp-fab-head">
                        <button type="button" class="link-btn cmp-name" onClick={() => go(`/fabric/${c.fabric.id}`)}>{fabricLabel(c.fabric)}</button>
                        <button type="button" class="cmp-x" aria-label={`Remove ${fabricLabel(c.fabric)}`} onClick={() => remove(c.fabric.id)}><Icon.close size={14} /></button>
                      </div>
                      <div class="sr-sub">{[c.calc.tfoClass, loomSub(c), c.assigned ? null : `not assigned to ${s.unit.name}`].filter(Boolean).join(' · ')}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {s.types.length > 1 ? (
                  <>
                    <tr class="cmp-types">
                      {rowHead('Warp TFO')}
                      {cols.map((c) => <td>{typeCell(c, 'warp')}</td>)}
                    </tr>
                    <tr class="cmp-types">
                      {rowHead('Weft TFO')}
                      {cols.map((c) => <td>{typeCell(c, 'weft')}</td>)}
                    </tr>
                  </>
                ) : null}
                <tr>
                  {rowHead('Warp spindles', perLoom)}
                  {cols.map((c) => { const x = spindleCells(c); return Array.isArray(x) ? <td class="sr-cell">{x[0]}</td> : <td class="sr-cell cmp-span" rowSpan={3}>{x}</td>; })}
                </tr>
                <tr>
                  {rowHead('Weft spindles', perLoom)}
                  {cols.map((c) => { const x = spindleCells(c); return Array.isArray(x) ? <td class="sr-cell">{x[1]}</td> : null; })}
                </tr>
                <tr class="cmp-total">
                  {rowHead('Total spindles', perLoom)}
                  {cols.map((c) => { const x = spindleCells(c); return Array.isArray(x) ? <td class="sr-cell">{x[2]}</td> : null; })}
                </tr>
                <tr>
                  {rowHead('Realisation per pick', 'with VATAV')}
                  {cols.map((c) => <td class="sr-cell">{realCell(c)}</td>)}
                </tr>
                <tr>
                  {rowHead('Per side realisation · warp', '₹ per side per day, before costs')}
                  {cols.map((c) => <td class="sr-cell">{perSideCell(c, 'warp')}</td>)}
                </tr>
                <tr>
                  {rowHead('Per side realisation · weft', '₹ per side per day, before costs')}
                  {cols.map((c) => <td class="sr-cell">{perSideCell(c, 'weft')}</td>)}
                </tr>
                <tr class="cmp-total">
                  {rowHead('Total per side realisation', 'Loom realisation ÷ total sides')}
                  {cols.map((c) => <td class="sr-cell">{totalSideCell(c)}</td>)}
                </tr>
                <tr>
                  {rowHead('Warp TPM yarn')}
                  {cols.map((c) => <td class="cmp-yarn">{names(c.warpYarns)}</td>)}
                </tr>
                <tr>
                  {rowHead('Weft TPM yarn')}
                  {cols.map((c) => <td class="cmp-yarn">{names(c.weftYarns)}</td>)}
                </tr>
              </tbody>
            </table>
          </div>
          {cols.length > 2 ? <div class="cmp-swipe">Swipe the table sideways to see every fabric.</div> : null}
        </Section>
      )}
    </div>
  );
}
