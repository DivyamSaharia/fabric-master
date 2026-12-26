// Compare (1.41.0): several fabrics side by side for one unit × loom width × TFO type. Spindles per loom per day for warp
// and weft (from spindleRequirement, as on the fabric page), realisation per pick with VATAV and Total per side realisation
// (1.44.1: the warp and weft per side realisation rows were removed, his ask).
// The address carries everything: #/fabrics/compare?f=<id>,<id>&unit=<id>&width=<cm or cm-make>&type=<id>[&looms=N].
// 1.44.0: each fabric can use its own TFO type for warp and for weft (&wt=<fid>:<type>,…&ft=<fid>:<type>,…; only the
// choices that were set apart from the screen's type, which stays the default for the rest), and two totals: Total spindles
// and Total per side realisation (spindleCompareSides). Changing the screen's type keeps every fabric's own choice.
// Master figures only: temporary rates are cleared when the fabric page is left (app.jsx), and none can be set here.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { compareWidths, fabricCalc, fabricLabel, fmt, num, spindleCompareSides, totalSpindlesShown, truthy } from '../calc.js';
import { getIndex, useStore } from '../store.js';
import { back, go, replace } from '../router.js';
import { Empty, Icon, IconButton, Link, NavBar, Page, SearchPicker, useWide } from '../ui.jsx';
import { Box, Pick, Swatch, fp, fr } from '../parts.jsx';
import { HelpButton } from './guide.jsx';
import { FixLink, comparePath, coverOf, rpmFix, speedFix } from './fabrics.jsx';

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

const Dash = () => <span class="mut">—</span>;
const speedLink = (unit, yarnId, typeId) => <FixLink fix={speedFix(unit.id, yarnId, typeId)}>Set speed</FixLink>;
const sideCell = (c, unit, looms) => {
  if (!c) return <Dash />;
  if (c.state === 'value') return fmt.int(Math.round(c.value * looms));
  if (c.state === 'speed') return speedLink(unit, c.speedYarn, c.typeId);
  return <Dash />;
};

export function Compare({ query }) {
  const st = useStore();
  const idx = getIndex();
  const wide = useWide();
  const s = useMemo(() => compareState(query, idx), [query, idx]);
  const [looms, setLooms] = useState(String(s.looms));
  useEffect(() => { setLooms((t) => (t.trim() === '' && s.looms === 1 ? t : String(s.looms))); }, [s.looms]); // an emptied box counts as one loom and stays empty to type in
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

  const bar = (children) => <NavBar title="Compare spindles" sub="Which fabric earns more per TFO side" backLabel="Fabrics" onBack={() => back('/fabrics')} right={<HelpButton screen="compare" />}>{children}</NavBar>;
  if (!s.unit) {
    return (
      <Page cls="k-compare">
        {bar(null)}
        <Empty title={st.status.loading ? 'Loading…' : 'No unit has a TFO division'} text={st.status.loading ? '' : 'Compare needs a unit with TFO types. Set them on the unit page.'} />
      </Page>
    );
  }
  const widthLabel = (w) => `${w.make ? `${w.make} ` : ''}${fmt.int(w.width)} cm looms${w.sheddings.length ? `, ${w.sheddings.join(' and ')}` : ''}`;
  const realCell = (c) => {
    if (c.realisationPerPick !== null) return fp(c.realisationPerPick);
    if (c.calc.price === null) return <Link onClick={() => go(`/fabric/${c.fabric.id}/edit`)}>Set sale rate</Link>;
    return <span class="mut">{c.calc.missing.length ? `No ${c.calc.missing[0]}` : '—'}</span>;
  };
  const totalSideCell = (c) => {
    const x = c.total && c.total.perSide;
    if (!x) return <span class="mut">{c.reason || '—'}</span>;
    if (x.state === 'value') return <b>{fr(x.value, 0)}</b>;
    if (x.state === 'speed') return speedLink(s.unit, x.speedYarn, x.typeId);
    if (x.state === 'norealisation') return realCell(c);
    return <Dash />;
  };
  const totalSpinCell = (c) => {
    const x = c.total && c.total.spindles;
    if (!x) return <Dash />;
    if (x.state === 'value') return <b>{fmt.int(totalSpindlesShown(x, nLooms))}</b>;
    if (x.state === 'speed') return speedLink(s.unit, x.speedYarn, x.typeId);
    return <Dash />;
  };
  // a fabric's own warp / weft type: a small picker under its column (no TPM: a side with no TPM yarn)
  const pickType = (fid, sideName, tid) => {
    const key = sideName === 'warp' ? 'wt' : 'ft';
    const m = { ...(sideName === 'warp' ? s.warpTypes : s.weftTypes) };
    if (tid === s.type.id) delete m[fid];
    else m[fid] = tid;
    set({ [key]: m });
  };
  const typeCell = (c, sideName) => {
    if (!(sideName === 'warp' ? c.warpYarns : c.weftYarns).length) return <span class="yn">no TPM</span>;
    const v = sideTypeId(s, c.fabric.id, sideName);
    return <Pick label={`${sideName === 'warp' ? 'Warp' : 'Weft'} TFO for ${fabricLabel(c.fabric)}`} value={v} own={v !== s.type.id} options={s.types.map((t) => ({ value: t.id, label: t.name }))} onChange={(t) => pickType(c.fabric.id, sideName, t)} />;
  };
  const spindleCells = (c) => {
    if (c.state === 'ok') return [sideCell(c.spindles.warp, s.unit, nLooms), sideCell(c.spindles.weft, s.unit, nLooms), totalSpinCell(c)];
    if (c.state === 'norpm') return <FixLink fix={rpmFix(c.fabric.id, c.rpmField)}>{`Set ${c.rpmField === 'loom_rpm_dp' ? '280' : '190'} cm RPM`}</FixLink>;
    return <span class="mut">{c.reason}</span>;
  };
  const drop = (m, id) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== id));
  const remove = (id) => set({ f: s.ids.filter((x) => x !== id).join(','), wt: drop(s.warpTypes, id), ft: drop(s.weftTypes, id) });
  const names = (a) => (a.length ? [...new Set(a)].join(', ') : '—');
  const how = (c) => {
    const r = c.row;
    return [c.state === 'ok' && r && r.panna ? `${r.panna === 2 ? 'double' : 'single'} panna` : null, c.state === 'ok' && r && r.loom && r.loom.rpm ? `${fmt.int(r.loom.rpm)} RPM` : null, c.assigned ? null : `not in ${s.unit.name}`].filter(Boolean).join(', ');
  };
  const values = cols.map((c) => (c.total && c.total.perSide && c.total.perSide.state === 'value' ? c.total.perSide.value : null));
  const best = Math.max(...values.filter((v) => v !== null));
  const line = (head, cell, { sub, cls } = {}) => <tr class={cls}><th scope="row" class="l">{head}{sub ? <small>{sub}</small> : null}</th>{cols.map((c, i) => cell(c, i))}</tr>;
  const spin = (k) => (c) => { const x = spindleCells(c); return Array.isArray(x) ? <td>{x[k]}</td> : k === 0 ? <td rowSpan={3}>{x}</td> : null; };

  return (
    <Page cls="k-compare">
      {bar(
        <div class="chips">
          <Pick label="Unit" value={s.unit.id} options={s.units.map((u) => ({ value: u.id, label: u.name }))} onChange={(v) => set({ unit: v, width: '', type: '', wt: '', ft: '' })} />
          <Pick label="Loom width" value={s.width ? s.width.key : ''} options={s.widths.length ? s.widths.map((w) => ({ value: w.key, label: widthLabel(w) })) : [{ value: '', label: 'No loom groups' }]} onChange={(v) => v && set({ width: v })} />
          <Pick label="TFO type" lead="TFO" value={s.type ? s.type.id : ''} options={s.types.map((t) => ({ value: t.id, label: t.name }))} onChange={(v) => set({ type: v })} />
          <Box label="Looms" whole post="looms" value={looms} ph="1" bad={String(looms).trim() !== '' && !(Math.floor(num(looms) ?? 0) >= 1)} onInput={(v) => { setLooms(v); const n = String(v).trim() === '' ? 1 : Math.floor(num(v) ?? 0); if (n >= 1) set({ looms: n }); }} />
        </div>,
      )}
      <div class="cmp-add">
        <SearchPicker label="Add fabric" title="Add a fabric to compare" placeholder="Add a fabric with TPM yarn" searchHint="Search TPM fabrics" value="" options={options} onChange={(v) => v && set({ f: [...s.ids, v].join(',') })} />
      </div>
      {!s.width ? (
        <Empty title="No loom groups" text={`Add loom groups on the ${s.unit.name} page first.`} />
      ) : !cols.length ? (
        <Empty title="Add fabrics to compare" text="Add two or more fabrics that use a TPM yarn. Each one gets a column." />
      ) : (
        <>
          <div class="tw">
            <table class="cmp">
              <thead>
                <tr>
                  <th class="l">For {nLooms === 1 ? 'one loom' : `${fmt.int(nLooms)} looms`} a day</th>
                  {cols.map((c) => (
                    <th scope="col">
                      <div class="ch"><Swatch fabric={c.fabric} ends={c.calc.totalEnds} size={36} photo={coverOf(c.fabric.id, idx)} /><IconButton label={`Remove ${fabricLabel(c.fabric)}`} onClick={() => remove(c.fabric.id)}><Icon.x size={16} /></IconButton></div>
                      <button type="button" class="cmp-name" onClick={() => go(`/fabric/${c.fabric.id}`)}>{fabricLabel(c.fabric)}</button>
                      {how(c) ? <small class="yn">{how(c)}</small> : null}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {line('Earned per TFO side', (c, i) => <td class={values[i] !== null && values[i] === best && cols.length > 1 ? 'best' : ''}>{totalSideCell(c)}</td>, { sub: 'loom realisation ÷ sides', cls: 'hl' })}
                {line('Warp spindles', spin(0))}
                {line('Weft spindles', spin(1))}
                {line('Total spindles', spin(2))}
                {s.types.length > 1 ? line('Warp runs on', (c) => <td>{typeCell(c, 'warp')}</td>) : null}
                {s.types.length > 1 ? line('Weft runs on', (c) => <td>{typeCell(c, 'weft')}</td>) : null}
                {line('₹ per pick', (c) => <td>{realCell(c)}</td>, { sub: 'with VATAV' })}
                {line('Warp TPM yarn', (c) => <td class="yn">{names(c.warpYarns)}</td>)}
                {line('Weft TPM yarn', (c) => <td class="yn">{names(c.weftYarns)}</td>)}
              </tbody>
            </table>
          </div>
          {cols.length > 2 && !wide ? <p class="note">Swipe the table sideways to see all {cols.length} fabrics.</p> : null}
          {s.width.looms > 1 && s.width.looms !== nLooms ? <p class="note"><Link onClick={() => set({ looms: s.width.looms })}>Work it out for all {fmt.int(s.width.looms)} looms of this width</Link></p> : null}
          {nLooms !== 1 ? <p class="note"><Link onClick={() => set({ looms: 1 })}>Back to one loom</Link></p> : null}
          <p class="note">Earned per TFO side is what a loom earns in a day, divided by the TFO sides it needs for warp and weft together. It is realisation before any cost, not profit, and does not change with the number of looms. Master rates and speeds only.</p>
        </>
      )}
    </Page>
  );
}
