// The pieces of the 1.49.0 look: the cloth swatch, the figures in the green panel, one control for trying a figure, the
// amber "things to fix" list. Shared rows, buttons and pop-ups are in ui.jsx.
import { useEffect, useRef, useState } from 'preact/hooks';
import { fmt, num } from './calc.js';
import { rateParts } from './figures.js';
import { toast } from './store.js';
import { Icon, PhotoImg } from './ui.jsx';

// ₹ with the minus in front, and never a "−₹0.000"
const clean = (v, dp) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.abs(v) < 0.5 / 10 ** dp ? 0 : v);
export const fp = (v) => { const x = clean(v, 3); return x === null ? '—' : `${x < 0 ? '−' : ''}₹${Math.abs(x).toFixed(3)}`; };
export const fr = (v, dp = 2) => { const x = clean(v, dp); return x === null ? '—' : `${x < 0 ? '−' : ''}${fmt.rs(Math.abs(x), dp)}`; };
export const signedRs = (v, dp = 0) => (v === null || v === undefined ? '—' : `${v >= 0 ? '+' : '−'}₹${Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp })}`);

// ---------- cloth swatch: drawn from the fabric's own ends, pick and weave; the colour only tells fabrics apart ----------
const DYES = [['#c8a26a', '#efe3cc'], ['#8a2f52', '#d98aa6'], ['#24507a', '#9fc0da'], ['#b4552d', '#edc3a4'], ['#55603a', '#c4cda2'], ['#6a4a86', '#cdb8dd'], ['#1f6f6b', '#a5d3cc'], ['#a88414', '#efdc98'], ['#8d8a83', '#e9e6df'], ['#2e3440', '#8f9bb0'], ['#a63a3a', '#ecb6ab'], ['#466b92', '#e2d3b8'], ['#7b5a3c', '#dcc6a8'], ['#4c7a4a', '#cfe0b7']];
const tiles = {};
export function weave(f, ends) {
  if (!f) return {};
  const di = [...String(f.id)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % DYES.length, [A, B] = DYES[di];
  const epi = (num(ends) || 5600) / (num(f.reed_space_in) || 60), ppi = num(f.ppi) || 70;
  const key = `${di}|${f.weave}|${Math.round(epi / 4)}|${Math.round(ppi / 4)}`;
  if (!tiles[key]) {
    const w = Math.max(3.4, Math.min(8, 440 / epi)), t = Math.max(3.4, Math.min(8, 440 / ppi)), N = f.weave === 'Cam' ? 6 : 8;
    const up = (r, c) => (f.weave === 'Dobby' ? Math.floor(Math.abs(c - 3.5) + Math.abs(r - 3.5)) % 3 !== 1 : f.weave === 'Cam' ? (r + c) % 3 !== 0 : (r + c) % 2 === 0);
    let s = '';
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const u = up(r, c), x = (c * w).toFixed(2), y = (r * t).toFixed(2);
      s += `<rect x='${x}' y='${y}' width='${(w + 0.1).toFixed(2)}' height='${(t + 0.1).toFixed(2)}' fill='${u ? A : B}'/>`;
      s += u ? `<rect x='${(c * w + w * 0.3).toFixed(2)}' y='${y}' width='${(w * 0.3).toFixed(2)}' height='${t.toFixed(2)}' fill='#fff' opacity='.22'/><rect x='${(c * w + w * 0.86).toFixed(2)}' y='${y}' width='${(w * 0.14).toFixed(2)}' height='${t.toFixed(2)}' fill='#000' opacity='.28'/>`
        : `<rect x='${x}' y='${(r * t + t * 0.3).toFixed(2)}' width='${w.toFixed(2)}' height='${(t * 0.3).toFixed(2)}' fill='#fff' opacity='.4'/><rect x='${x}' y='${(r * t + t * 0.86).toFixed(2)}' width='${w.toFixed(2)}' height='${(t * 0.14).toFixed(2)}' fill='#000' opacity='.2'/>`;
    }
    const W = (N * w).toFixed(2), H = (N * t).toFixed(2);
    tiles[key] = { backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${W}' height='${H}'>${s}</svg>`)}")`, backgroundSize: `${W}px ${H}px` };
  }
  return tiles[key];
}
// pinking-shear edge
const pink = (z, t) => { const n = Math.round(z / t), a = z / n, q = []; for (let i = 0; i < n; i++) q.push([i * a, 0], [i * a + a / 2, 2.6]); for (let i = 0; i < n; i++) q.push([z, i * a], [z - 2.6, i * a + a / 2]); for (let i = n; i > 0; i--) q.push([i * a, z], [i * a - a / 2, z - 2.6]); for (let i = n; i > 0; i--) q.push([0, i * a], [2.6, i * a - a / 2]); return `polygon(${q.map(([x, y]) => `${x.toFixed(1)}px ${y.toFixed(1)}px`).join(',')})`; };
const PINK = { 44: pink(44, 5.5), 36: pink(36, 5.2) };
// A real photo takes the swatch's place.
export function Swatch({ fabric, ends, size = 44, photo }) {
  const box = { width: `${size}px`, height: `${size}px` };
  if (photo) return <span class="thumb" style={box}><PhotoImg photo={photo} size="thumb" /></span>;
  return <span class="swatch" style={{ ...weave(fabric, ends), ...box, clipPath: PINK[size] }} aria-hidden="true" />;
}

// ---------- small pieces ----------
export const List = ({ children, cls = '' }) => <div class={`list ${cls}`}>{children}</div>;
// The words shown are drawn from data-v, over a see-through native select: a select on its own is as wide as its longest
// choice, which pushed the next buttons off a phone screen, and it cuts a long unit name.
const flat = (options) => options.flatMap((o) => (o.group ? o.options : [o]));
export const Pick = ({ label, value, options, onChange, lead, own, disabled }) => {
  const now = flat(options).find((o) => String(o.value) === String(value ?? '')) || flat(options)[0];
  return (
    <label class={`pick ${own ? 'own' : ''} ${disabled ? 'off' : ''}`}>
      <span class="sr">{label}</span>{lead ? <span class="lead" aria-hidden="true">{lead}</span> : null}
      <span class={`pick-v ${lead ? 'b' : ''}`} aria-hidden="true" data-v={now ? now.label : ''} />
      <select value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.currentTarget.value)} aria-label={label}>
        {options.map((o) => (o.group ? <optgroup label={o.group}>{o.options.map((x) => <option value={x.value}>{x.label}</option>)}</optgroup> : <option value={o.value}>{o.label}</option>))}
      </select>
      <Icon.down size={16} />
    </label>
  );
};
export function Box({ label, value, onInput, pre, post, ph, text, date, min, max, bad, live, id, autofocus, onBlur, whole, inputRef, onFocus }) {
  const own = useRef(null), ref = inputRef || own;
  // the autofocus attribute works once per page load, so the box is focused here (as Field in ui.jsx)
  useEffect(() => { if (autofocus && ref.current) ref.current.focus(); }, [autofocus]);
  return (
    <label class={`box ${bad ? 'bad' : ''} ${text ? 'text' : ''} ${live ? 'live' : ''}`}>
      {pre ? <span>{pre}</span> : null}
      <input ref={ref} id={id} type={date ? 'date' : 'text'} min={min} max={max} inputmode={text || date ? undefined : whole ? 'numeric' : 'decimal'} value={value ?? ''} placeholder={ph ?? ''} aria-label={label}
        onInput={(e) => onInput(e.currentTarget.value)} onBlur={onBlur} onFocus={onFocus} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
      {post ? <span>{post}</span> : null}
    </label>
  );
}
// A label with its control on the right (or below it, col).
export const Fd = ({ label, hint, col, children }) => <div class={`fd ${col ? 'col' : ''}`}><span>{label}{hint ? <small>{hint}</small> : null}</span>{children}</div>;
export const Delta = ({ v, f = fmt.signedPick }) => (v === null || v === undefined || Math.abs(v) < 1e-9 ? null : <span class={`delta ${v > 0 ? 'up' : 'dn'}`}>{f(v)}</span>);

const round2 = (v) => Math.round(v * 100) / 100;
// A box whose text is kept while you type, so a half-typed figure is not tidied away; the figure is used as you type.
// value: the tried figure or null. onSet(number) returns false when it is refused. An empty box clears the try.
function useTyped({ value, onSet, onClear, error, zero }) {
  const [draft, setDraft] = useState(null);
  const tried = value !== null && value !== undefined;
  const ok = (n) => n !== null && (zero ? n >= 0 : n > 0);
  return {
    tried, reset: () => setDraft(null),
    shown: draft !== null ? draft : tried ? String(value) : '',
    onInput: (t) => {
      setDraft(t);
      if (!t.trim()) { if (tried) onClear(); return; }
      const n = num(t);
      if (ok(n)) onSet(n);
    },
    onBlur: () => {
      const t = (draft ?? '').trim();
      setDraft(null);
      if (t && !ok(num(t))) toast(error, 'error');
    },
  };
}
// names: what a screen reader hears for the four steps, lowest first.
export function Stepper({ label, names, value, base, big, small, dp = 2, min, error, onSet, onClear }) {
  const t = useTyped({ value, onSet, onClear, error });
  const from = t.tried ? value : base;
  const off = from === null || from === undefined;
  const move = (d) => { t.reset(); onSet(Math.max(min, round2(from + d))); };
  const ph = off ? '—' : Number(base ?? from).toFixed(dp ? dp : base % 1 ? 2 : 0);
  // the box grows with the figure: ₹1,000.00 and more was cut (1.49.2)
  const chars = Math.max(String(t.shown || ph).length, 5);
  const btn = (d, i) => <button type="button" disabled={off} aria-label={names[i]} onClick={() => move(d)}>{d < 0 ? '−' : '+'}{Math.abs(d)}</button>;
  return (
    <div class={`stepper ${t.tried ? 'tried' : ''}`} role="group">
      {btn(-big, 0)}{btn(-small, 1)}
      <label><span>₹</span><input inputmode="decimal" aria-label={label} class={chars > 7 ? 'long' : undefined} style={chars > 5 ? { width: `${chars + 0.6}ch` } : undefined} value={t.shown} placeholder={ph} onInput={(e) => t.onInput(e.currentTarget.value)} onBlur={t.onBlur} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>
      {btn(small, 2)}{btn(big, 3)}
    </div>
  );
}
export function TryBox({ label, value, ph, pre, post, error, zero, live = true, onSet, onClear }) {
  const t = useTyped({ value, onSet, onClear, error, zero });
  return <Box label={label} value={t.shown} ph={ph} pre={pre} post={post} live={live} onInput={t.onInput} onBlur={t.onBlur} />;
}
export function Count({ label, value, onChange, inputRef }) {
  const n = num(value) ?? 0;
  return (
    <div class="count" role="group">
      <button type="button" aria-label={`${label}, one less`} onClick={() => onChange(String(Math.max(0, n - 1)))}>−</button>
      <input ref={inputRef} inputmode="numeric" aria-label={label} value={value ?? ''} onInput={(e) => onChange(e.currentTarget.value)} onFocus={(e) => e.currentTarget.select()} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
      <button type="button" aria-label={`${label}, one more`} onClick={() => onChange(String(n + 1))}>+</button>
    </div>
  );
}

// The one amber list of what is missing, each with the button that fixes it: [{ t, a, run, bad, more: [[label, run]] }].
// fold: it can be folded, and starts folded from 3 up. Once he opens or folds it by hand it stays that way (1.49.2).
export function Fixes({ items, fold }) {
  const [chosen, setChosen] = useState(null);
  if (!items.length) return null;
  const head = `${items.length} ${items.length === 1 ? 'thing' : 'things'} to fix`;
  const rows = items.map((i) => (
    <div class={i.bad ? 'bad' : ''}><span>{i.t}</span>{i.a ? <button type="button" onClick={i.run}>{i.a}</button> : null}{(i.more || []).map(([l, run]) => <button type="button" onClick={run}>{l}</button>)}</div>
  ));
  const open = chosen === null ? items.length < 3 : chosen;
  return fold ? (
    <details class="fixes" open={open}><summary onClick={(e) => { e.preventDefault(); setChosen(!open); }}><h2>{head}</h2><Icon.down size={18} /></summary>{rows}</details>
  ) : <div class="fixes" role="status"><h2>{head}</h2>{rows}</div>;
}

// Where each rupee of the sale rate goes, as one bar. The parts add up to the sale rate.
export function Split({ calc }) {
  const p = rateParts(calc);
  if (!p) return null;
  const loss = calc.realisationNetPerM < 0, tot = p.reduce((s, [, v]) => s + Math.max(0, v), 0);
  return (
    <div class="split">
      <p>{loss ? `Costs are more than the ${fr(calc.price)} sale rate` : `Where ${fr(calc.price)} a metre goes`}</p>
      <div class="sbar" role="img" aria-label={p.map(([t, v]) => `${t} ${fr(v)}`).join(', ')}>{p.filter(([, v]) => v > 0).map(([, v, k]) => <span class={k} style={{ width: `${(v / tot) * 100}%` }} />)}</div>
      <ul>{p.map(([t, v, k]) => <li><i class={k} />{t}<b>{fr(v)}</b></li>)}</ul>
    </div>
  );
}

// Fields used now and then, folded inside the section they belong to. now: what they hold today, shown while folded.
export const More = ({ label = 'More details', now, open, children }) => (
  <details class="moref" open={open}><summary><span>{label}</span>{now ? <small>{now}</small> : null}<Icon.down size={16} /></summary>{children}</details>
);
