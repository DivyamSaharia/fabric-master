import { createPortal } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { backendMode, canChat, getIndex, getPhoto, refresh, useStore, reviewInfo } from './store.js';
import { back, go, tab } from './router.js';
import { answerConfirm, confirmState, onConfirm } from './confirm.js';
import { local } from './storage.js';
import { touch } from './keyboard.js';
import { setTopOther, sheetClosed, sheetOpened } from './sheetHistory.js';

// Laptop layout from this width up; phones and narrow windows keep the iPhone layout.
export const WIDE_QUERY = '(min-width: 1024px)';
const wideMq = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(WIDE_QUERY) : null);

const wideNow = () => {
  const mq = wideMq();
  return mq ? mq.matches : false;
};

export function useWide() {
  const [wide, setWide] = useState(() => {
    const mq = wideMq();
    return mq ? mq.matches : false;
  });
  useEffect(() => {
    const mq = wideMq();
    if (!mq) return undefined;
    const f = () => setWide(mq.matches);
    f();
    if (mq.addEventListener) mq.addEventListener('change', f);
    else mq.addListener(f);
    return () => (mq.removeEventListener ? mq.removeEventListener('change', f) : mq.removeListener(f));
  }, []);
  return wide;
}

// ---------- icons (inline stroke SVG) ----------
const S = (props) => <svg width={props.size || 22} height={props.size || 22} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={props.w || 1.8} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{props.children}</svg>;
const P = (d, w) => (p) => <S w={w} {...p}><path d={d} /></S>;
const PATHS = {
  back: ['M15 5l-7 7 7 7', 2], next: ['M9 5l7 7-7 7'], down: ['M6 9l6 6 6-6'], plus: ['M12 5v14M5 12h14', 2], minus: ['M5 12h14', 2], x: ['M6 6l12 12M18 6L6 18'], check: ['M5 12.5l4.5 4.5L19 7.5', 2.4],
  chevron: ['M9 5l7 7-7 7', 2.4], close: ['M6 6l12 12M18 6L6 18', 2.4],
  search: ['M10.5 17a6.5 6.5 0 100-13 6.5 6.5 0 000 13zM15.5 15.5L20 20'], help: ['M12 21a9 9 0 100-18 9 9 0 000 18zM9.6 9.4a2.5 2.5 0 114 2c-.9.6-1.6 1.1-1.6 2.2M12 16.8v.1'],
  chat: ['M4 5h16v11H9.5L5 19.5V16H4z'], share: ['M12 15V4M8 7.5L12 4l4 3.5M6 11H5v9h14v-9h-1'], dots: ['M6 12h.01M12 12h.01M18 12h.01', 3], filter: ['M4 7h16M7 12h10M10 17h4'],
  calc: ['M6 3h12v18H6zM9 7h6M9 12h.01M12 12h.01M15 12h.01M9 16h.01M12 16h.01M15 16h.01'], camera: ['M4 8h3.5L9 6h6l1.5 2H20v11H4zM12 16.5a3 3 0 100-6 3 3 0 000 6z'],
  fabrics: ['M4 7l8-3.5L20 7l-8 3.5zM4 12l8 3.5 8-3.5M4 16.5L12 20l8-3.5'], yarns: ['M8 4h8M8 20h8M9 4l-1.5 16M15 4l1.5 16M8.6 8.5l6.8 2M8.3 12.5l7.4 2'], units: ['M4 20V10l5 3v-3l5 3V5h6v15zM8 17h1M12 17h1M16 17h1'],
  ranking: ['M5 20v-7M12 20V4M19 20v-10'], planner: ['M4 6h16v14H4zM4 10h16M8 3.5v4M16 3.5v4M8 14h3M8 17h6'], compare: ['M7 4v16M17 4v16M4 8h6M14 13h6M4 15h6M14 7h6'],
  gear: ['M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 01-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z', 1.6],
  folder: ['M3.5 6h6l2 2.5h9V19h-17z'], trash: ['M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13'], copy: ['M9 9h11v11H9zM5 15H4V4h11v1'], paste: ['M8.5 5H5v15.5h14V5h-3.5M8.5 3.5h7v3.5h-7zM12 11v5.5M9.5 14l2.5 2.5 2.5-2.5'], edit: ['M4 20h4L19 9l-4-4L4 16z'], warn: ['M12 4l9 16H3zM12 10v4.5M12 17.2v.1'],
  pdf: ['M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M9 17h6'], grid: ['M4 5h16v14H4zM4 10h16M4 14.5h16M10 5v14'], refresh: ['M20 11a8 8 0 00-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0014.3 4.9L20 16M20 20v-4h-4'],
  phone: ['M8 3h8v18H8zM11 18h2'],
};
export const Icon = Object.fromEntries(Object.entries(PATHS).map(([k, [d, w]]) => [k, P(d, w)]));

// ---------- layout ----------
// Strips shown under every top bar (Not saved, Temporary rates, Saving…), set once by app.jsx. They stay in view (B14).
let NavStrip = null;
export const setNavStrip = (C) => {
  NavStrip = C;
};

// The top bar. backLabel: shows the Back arrow (the label says where it goes, for screen readers). large: a tab's own
// title. children: this screen's own rows under the title (search, chips, part tabs).
export function NavBar({ title, sub, backLabel, backTo, onBack, left, right, large, children }) {
  return (
    <header class="navbar">
      <div class="nav-row">
        {left ? <div class="nav-left">{left}</div> : backLabel ? (
          <button type="button" class="nav-back" aria-label={`Back to ${backLabel === 'Back' ? 'the last screen' : backLabel}`} title="Back" onClick={onBack || (() => back(backTo || '/fabrics'))}><Icon.back /></button>
        ) : null}
        <div class={`nav-t ${large ? 'large' : ''}`}><h1>{title}</h1>{sub ? <p>{sub}</p> : null}</div>
        <div class="acts">{right}</div>
      </div>
      <div class="nav-strips">{NavStrip ? <NavStrip /> : null}</div>
      {children}
    </header>
  );
}

// The green result bar at the bottom of a screen; while a box is typed in on a phone it moves up under the title.
export function Dock({ children }) {
  return <div class="dock" aria-live="polite">{children}</div>;
}

// The Chatbot's writing box: stays under the scrolling part, above the keyboard.
export const Compose = ({ children }) => <div class="chat-compose">{children}</div>;

// A screen: its top bar, the part that scrolls, then its result bar. Anything that is not a NavBar, Dock or Compose scrolls.
// Every part keeps its own place in the list, also while the one above it is empty (null): Preact matches parts by place, so
// closing the gaps would hand a box's contents (and the cursor in it) to its neighbour when a part appears or goes (1.49.2).
export function Page({ children, cls = '', form }) {
  const kids = Array.isArray(children) ? children : [children];
  const is = (T) => (k) => !!k && k.type === T;
  const bar = is(NavBar), foot = (k) => is(Dock)(k) || is(Compose)(k);
  return (
    <main class={`main ${cls} ${form ? 'k-form' : ''}`}>
      {kids.find(bar) || null}
      <div class={`body ${form ? 'form' : ''}`}>{kids.map((k) => (bar(k) || foot(k) ? null : k))}</div>
      {kids.find(foot) || null}
    </main>
  );
}

export const IconButton = ({ label, onClick, children, disabled, solid }) => (
  <button type="button" class={`icon-btn ${solid ? 'solid' : ''}`} aria-label={label} title={label} onClick={onClick} disabled={disabled}>
    {children}
  </button>
);

export const TextButton = ({ onClick, children, bold, disabled, danger, title }) => (
  <button type="button" class={`text-btn ${bold ? 'bold' : ''} ${danger ? 'danger' : ''}`} onClick={onClick} disabled={disabled} title={title}>
    {children}
  </button>
);
export const Link = ({ onClick, children, red, label, disabled }) => <button type="button" class={`link ${red ? 'red' : ''}`} aria-label={label} disabled={disabled} onClick={onClick}>{children}</button>;

// The small note under a section. guide: opens the Guide topic that says how the figures are worked out.
function Footer({ footer, guide }) {
  if (!footer && !guide) return null;
  return (
    <p class="section-footer">
      {footer}
      {guide ? <>{footer ? ' ' : null}<button type="button" class="link-btn guide-link" onClick={() => go(`/guide/${guide}`)}>How this is worked out</button></> : null}
    </p>
  );
}

export function Section({ header, side, footer, children, flush, id, guide }) {
  return (
    <section class="section" id={id}>
      {header && side ? <div class="sec-h"><h2 class="section-header">{header}</h2>{side}</div> : header ? <h2 class="section-header">{header}</h2> : null}
      <div class={`group ${flush ? 'flush' : ''}`}>{children}</div>
      <Footer footer={footer} guide={guide} />
    </section>
  );
}

// Folded sections (B1 b): shut until tapped; the choice is remembered on this device.
const FOLD_KEY = 'fm.fold.v1';
export const openSection = (id) => window.dispatchEvent(new CustomEvent('fm-open-section', { detail: id }));
export function FoldSection({ fold, id, header, summary, footer, guide, children }) {
  const [open, setOpen] = useState(() => !!(local.get(FOLD_KEY, {}) || {})[fold]);
  const set = (v) => {
    setOpen(v);
    local.set(FOLD_KEY, { ...(local.get(FOLD_KEY, {}) || {}), [fold]: v });
  };
  useEffect(() => {
    const f = (e) => { if (e.detail === id) set(true); };
    window.addEventListener('fm-open-section', f);
    return () => window.removeEventListener('fm-open-section', f);
  }, [id]);
  return (
    <section class="section" id={id}>
      <button type="button" class="sec-h fold-head" aria-expanded={open ? 'true' : 'false'} onClick={() => set(!open)}>
        <h2 class="section-header">{header}</h2>
        <span class="link fold-mark">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open ? <div class="group">{children}</div> : (
        <div class="group"><button type="button" class="row fold-sum" onClick={() => set(true)} aria-label={`Show ${header}`}>
          <span class="row-main">{summary}</span>
          <span class="row-chevron"><Icon.next size={16} /></span>
        </button></div>
      )}
      {open ? <Footer footer={footer} guide={guide} /> : null}
    </section>
  );
}

export function Row({ label, sub, value, valueSub, onClick, chevron, strong, accent, danger, lead, children, tone }) {
  const inner = (
    <>
      {lead || null}
      <div class="row-main">
        <div class={`row-label ${strong ? 'strong' : ''} ${danger ? 'danger' : ''} ${accent ? 'accent-text' : ''}`}>{label}</div>
        {sub ? <div class="row-sub">{sub}</div> : null}
        {children}
      </div>
      {value !== undefined || valueSub ? (
        <div class="row-value">
          <div class={`${strong ? 'strong' : ''} ${tone || ''}`}>{value}</div>
          {valueSub ? <div class="row-sub">{valueSub}</div> : null}
        </div>
      ) : null}
      {chevron ? <span class="row-chevron"><Icon.next size={16} /></span> : null}
    </>
  );
  return onClick ? (
    <button type="button" class="row" onClick={onClick}>{inner}</button>
  ) : (
    <div class="row">{inner}</div>
  );
}

export function Field({ label, hint, value, onInput, type = 'text', inputmode, prefix, suffix, placeholder, required, autofocus, max, min }) {
  const ref = useRef(null);
  useEffect(() => {
    if (autofocus && ref.current) ref.current.focus();
  }, [autofocus]);
  // numbers and dates get a compact box, so the label keeps its room (B12); text fields fill the row
  const compact = !!(prefix || suffix || inputmode || type === 'date');
  return (
    <label class={`row field${compact ? ' cmp' : ''}`}>
      <span class="row-label">
        {label}
        {required ? <span class="req"> *</span> : null}
        {hint ? <span class="hint"> {hint}</span> : null}
      </span>
      <span class={`field-input${compact ? ' compact' : ''}${type === 'date' ? ' date' : ''}`}>
        {prefix ? <span class="affix">{prefix}</span> : null}
        <input
          ref={ref}
          class={prefix || suffix ? 'num' : undefined}
          size={prefix || suffix ? Math.max(2, String(value ?? '').length, String(placeholder || '').length) : undefined}
          type={type}
          inputmode={inputmode}
          value={value ?? ''}
          placeholder={placeholder}
          max={max}
          min={min}
          onInput={(e) => onInput(e.currentTarget.value)}
          aria-label={label}
        />
        {suffix ? <span class="affix">{suffix}</span> : null}
      </span>
    </label>
  );
}

export const NumField = (props) => <Field {...props} inputmode="decimal" />;

export function SelectField({ label, value, onChange, options, placeholder = 'Choose', required }) {
  return (
    <label class="row field">
      <span class="row-label">
        {label}
        {required ? <span class="req"> *</span> : null}
      </span>
      <span class="field-input select">
        <select value={value ?? ''} onChange={(e) => onChange(e.currentTarget.value)} aria-label={label}>
          <option value="">{placeholder}</option>
          {options.map((o) =>
            o.group ? (
              <optgroup label={o.group}>{o.options.map((x) => <option value={x.value}>{x.label}</option>)}</optgroup>
            ) : (
              <option value={o.value}>{o.label}</option>
            ),
          )}
        </select>
        <Icon.chevron size={12} />
      </span>
    </label>
  );
}

// A yarn (or any long list) picker you can search: tap to open, type to filter, tap a result.
// options: [{ group, options: [{ value, label }] }] or a flat [{ value, label }]. extra: chips under the search box.
export function SearchPicker({ value, onChange, options, label, placeholder = 'Choose', title, searchHint = 'Search', add, extra }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const box = useRef(null);
  // ready to type in on a laptop, each time it opens (the autofocus attribute works once per page load); on a phone the
  // names stay in view until he taps the box
  useEffect(() => { if (open && box.current && !touch()) box.current.focus(); }, [open]);
  const groups = options.map((o) => (o.group ? o : { group: '', options: [o] }));
  const all = groups.flatMap((g) => g.options);
  const current = all.find((o) => o.value === value);
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (o) => terms.every((t) => String(o.label).toLowerCase().includes(t));
  const shown = groups.map((g) => ({ ...g, options: g.options.filter(hit) })).filter((g) => g.options.length);
  const count = shown.reduce((s, g) => s + g.options.length, 0);
  const close = () => {
    setOpen(false);
    setQ('');
  };
  const pick = (v) => {
    onChange(v);
    close();
  };
  return (
    <>
      <button type="button" class={`pick-btn ${current ? '' : 'empty'} ${add ? 'add' : ''}`} aria-label={label} onClick={() => setOpen(true)}>
        <span>{current ? current.label : placeholder}</span>
        <Icon.chevron size={12} />
      </button>
      <Sheet open={open} onClose={close} title={title || label}>
        <div class="pick-search">
          <label class="search">
            <Icon.search size={16} />
            <input ref={box} type="search" value={q} placeholder={searchHint} aria-label={`Search ${label}`} onInput={(e) => setQ(e.currentTarget.value)} />
          </label>
          {extra ? <div class="wrap">{extra}</div> : null}
        </div>
        <div class="pick-list">
          {shown.map((g) => (
            <div>
              {g.group ? <div class="pick-group">{g.group}</div> : null}
              {g.options.map((o) => (
                <button type="button" class={`pick-opt ${o.value === value ? 'on' : ''}`} onClick={() => pick(o.value)}>{o.label}</button>
              ))}
            </div>
          ))}
          {!count ? <div class="pick-none">No match for “{q}”</div> : null}
        </div>
      </Sheet>
    </>
  );
}

export function Segmented({ options, value, onChange, small, label }) {
  return (
    <div class={`segmented ${small ? 'small' : ''}`} role="group" aria-label={label}>
      {options.map((o) => {
        const v = typeof o === 'string' ? o : o.value;
        const l = typeof o === 'string' ? o : o.label;
        return (
          <button type="button" aria-pressed={value === v ? 'true' : 'false'} class={value === v ? 'on' : ''} onClick={() => onChange(v)}>
            {l}
          </button>
        );
      })}
    </div>
  );
}

export function Toggle({ label, sub, value, onChange }) {
  return (
    <div class="row">
      <div class="row-main"><div class="row-label">{label}</div>{sub ? <div class="row-sub">{sub}</div> : null}</div>
      <button type="button" class={`switch ${value ? 'on' : ''}`} aria-pressed={value ? 'true' : 'false'} aria-label={label} onClick={() => onChange(!value)}>
        <span />
      </button>
    </div>
  );
}

export const Badge = ({ kind = 'gray', children }) => <span class={`badge ${kind}`}>{children}</span>;

// TPM badges are neutral grey and bold; amber means a warning or a temporary rate (C5).
export function classBadge(tfoClass) {
  return <Badge kind={tfoClass === 'Non-TPM' ? 'gray' : 'gray tpm'}>{tfoClass}</Badge>;
}

export function Chip({ on, onClick, children }) {
  return (
    <button type="button" class={`chip ${on ? 'on' : ''}`} aria-pressed={on ? 'true' : 'false'} onClick={onClick}>
      {children}
    </button>
  );
}

// Open sheets, newest last: Escape closes only the one on top (a confirm sheet can open over another sheet).
const openSheets = [];
// A sheet with history={false} (the unsaved-changes question) on top of the stack: back answers it instead of closing what is under it.
setTopOther(() => {
  const t = openSheets[openSheets.length - 1];
  return t && !t.hist && t.close() ? () => { const c = t.close(); if (c) c(); } : null;
});

// Pull-down distance (px) or speed (px per ms, past 40 px) that closes a sheet.
const PULL_CLOSE = 110;
const PULL_FAST = 0.5;

// Every sheet closes the same five ways: ✕, a tap outside, Esc, the phone's back gesture (sheetHistory.js) and
// a pull down from its header, or from its content when that is scrolled to the top.
export function Sheet({ open, onClose, title, children, footer, history: useHistory = true }) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const sheetRef = useRef(null);
  const backRef = useRef(null);
  // Drawn beside the page, never inside it: on an iPhone what scrolls is a layer of its own, so a pop-up inside it went under
  // the title bar and the tabs. Its button sat behind the tabs, and the box being typed in behind the title (1.49.2).
  const host = useRef(null);
  if (!open) host.current = null;
  else if (!host.current) host.current = document.querySelector('.shell') || 'here';
  useEffect(() => {
    if (!open) return undefined;
    const me = { hist: useHistory, close: () => closeRef.current };
    openSheets.push(me);
    document.documentElement.classList.add('popup'); // a message moves to the top, clear of the pop-up's buttons
    const entry = useHistory ? sheetOpened(() => closeRef.current) : null;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => {
      if (e.key === 'Escape' && openSheets[openSheets.length - 1] === me && closeRef.current) closeRef.current();
    };
    window.addEventListener('keydown', onKey);

    // pull down to close
    const el = sheetRef.current;
    let drag = null; // { y, x, t, zone, on, dy }
    const settle = (out) => {
      if (!el) return;
      el.style.transition = 'transform 0.18s ease-out';
      el.style.transform = out ? 'translateY(100%)' : '';
      if (backRef.current) {
        backRef.current.style.transition = 'opacity 0.18s';
        backRef.current.style.opacity = out ? '0' : '';
      }
    };
    const clear = () => {
      if (el) { el.style.transition = ''; el.style.transform = ''; }
      if (backRef.current) { backRef.current.style.transition = ''; backRef.current.style.opacity = ''; }
    };
    let timer = null;
    const onStart = (e) => {
      // a new touch while the last pull is still settling: finish that one now
      if (timer) { clearTimeout(timer); timer = null; clear(); }
      drag = null;
      if (!closeRef.current || e.touches.length !== 1 || openSheets[openSheets.length - 1] !== me) return;
      const tg = e.target;
      if (tg.closest && tg.closest('input, textarea, select, [contenteditable]')) return;
      const body = el.querySelector('.sheet-body');
      const inBody = body && body.contains(tg);
      // from the header always; from the content only when it is at its top (also any scrolling box inside it)
      if (inBody) {
        for (let n = tg; n && n !== el; n = n.parentElement) if (n.scrollTop > 0) return;
      }
      drag = { y: e.touches[0].clientY, x: e.touches[0].clientX, t: Date.now(), zone: inBody ? 'body' : 'head', on: false, dy: 0 };
    };
    const onMove = (e) => {
      if (!drag) return;
      if (e.touches.length !== 1) { onCancel(); return; } // a second finger: not a pull
      const dy = e.touches[0].clientY - drag.y;
      const dx = e.touches[0].clientX - drag.x;
      if (!drag.on) {
        if (dy < -6 || Math.abs(dx) > 12 + Math.abs(dy)) { drag = null; return; } // scrolling the content, or a sideways move
        if (dy < 8) return;
        drag.on = true;
        el.style.transition = 'none';
        if (backRef.current) backRef.current.style.transition = 'none';
      }
      if (e.cancelable) e.preventDefault();
      drag.dy = Math.max(0, dy);
      el.style.transform = `translateY(${drag.dy}px)`;
      if (backRef.current) backRef.current.style.opacity = String(Math.max(0.25, 1 - drag.dy / 600));
    };
    const onEnd = () => {
      const d = drag;
      drag = null;
      if (!d || !d.on) return;
      const speed = d.dy / Math.max(1, Date.now() - d.t);
      const out = (d.dy > PULL_CLOSE || (d.dy > 40 && speed > PULL_FAST)) && !!closeRef.current;
      settle(out);
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (out && closeRef.current) closeRef.current();
        // still here (it asked before closing, or it sprang back): put it back in place
        timer = setTimeout(() => { timer = null; clear(); }, out ? 60 : 0);
      }, 180);
    };
    function onCancel() {
      if (drag && drag.on) settle(false);
      drag = null;
      clearTimeout(timer);
      timer = setTimeout(() => { timer = null; clear(); }, 200);
    }
    if (el) {
      el.addEventListener('touchstart', onStart, { passive: true });
      el.addEventListener('touchmove', onMove, { passive: false });
      el.addEventListener('touchend', onEnd);
      el.addEventListener('touchcancel', onCancel);
    }
    return () => {
      clearTimeout(timer);
      if (el) {
        el.removeEventListener('touchstart', onStart);
        el.removeEventListener('touchmove', onMove);
        el.removeEventListener('touchend', onEnd);
        el.removeEventListener('touchcancel', onCancel);
      }
      sheetClosed(entry);
      const i = openSheets.indexOf(me);
      if (i >= 0) openSheets.splice(i, 1);
      document.body.style.overflow = openSheets.length ? 'hidden' : prev;
      document.documentElement.classList.toggle('popup', openSheets.length > 0);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  if (!open) return null;
  const layer = (
    <div class="sheet-layer">
      <button type="button" class="sheet-backdrop" aria-label="Close" onClick={onClose} ref={backRef} />
      <div class="sheet" role="dialog" aria-modal="true" aria-label={title} ref={sheetRef}>
        <div class="grabber" aria-hidden="true" />
        <div class="sheet-head">
          <h2>{title}</h2>
          <button type="button" class="close-btn" aria-label="Close" title="Close" onClick={onClose}><Icon.x size={22} /></button>
        </div>
        <div class="sheet-body">{children}</div>
        {footer ? <div class="sheet-foot">{footer}</div> : null}
      </div>
    </div>
  );
  return host.current === 'here' ? layer : createPortal(layer, host.current);
}

export const Button = ({ onClick, children, kind = 'primary', disabled, busy }) => (
  <button type="button" class={`btn ${kind}`} onClick={onClick} disabled={disabled || busy}>
    {busy ? <span class="spinner" aria-hidden="true" /> : null}
    {children}
  </button>
);

// The app's own confirm sheet (B10): a red button that names what will be deleted.
export function ConfirmHost() {
  const [c, setC] = useState(confirmState());
  useEffect(() => onConfirm(() => setC(confirmState())), []);
  return (
    <Sheet open={!!c} onClose={() => answerConfirm(false)} title={c ? c.title : ''} history={!(c && c.noHistory)}>
      {c && c.text ? <p class="confirm-text">{c.text}</p> : null}
      <div class="confirm-btns">
        <Button kind={c && c.danger ? 'danger-fill' : 'primary'} onClick={() => answerConfirm(true)}>{c ? c.yes : ''}</Button>
        <Button kind="secondary" onClick={() => answerConfirm(false)}>{c ? c.no : 'Cancel'}</Button>
      </div>
    </Sheet>
  );
}

// The five tabs. The Chatbot has the place Ranking left (1.49.0); Ranking is the Rank view inside Fabrics.
const TABS = [
  { id: 'fabrics', label: 'Fabrics', icon: Icon.fabrics },
  { id: 'yarns', label: 'Yarns', icon: Icon.yarns },
  { id: 'units', label: 'Units', icon: Icon.units },
  { id: 'planner', label: 'Planner', icon: Icon.planner },
  { id: 'chat', label: 'Chatbot', icon: Icon.chat },
];
const tabsNow = () => TABS.filter((t) => t.id !== 'chat' || canChat());
const draftOpen = () => !!local.get('fm.chat.draft.v1', false);

function syncText(st) {
  if (st.syncing) return 'Syncing…';
  const at = st.status.lastSync ? new Date(st.status.lastSync) : null;
  if (!at || Number.isNaN(at.getTime())) return st.status.loading ? 'Loading…' : 'Not synced yet';
  const sameDay = at.toDateString() === new Date().toDateString();
  const time = at.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  return `Synced ${sameDay ? time : `${at.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${time}`}`;
}

// Laptop navigation: replaces the bottom tab bar on wide screens. sub: the screen inside a tab that has its own line
// ('calc', 'compare', 'review'). search: the side-menu search (screens/search.jsx), passed in by app.jsx.
export function Sidebar({ active, settingsOpen, search, sub }) {
  const st = useStore();
  const demo = backendMode() === 'demo';
  const review = reviewInfo(getIndex()).list.count;
  const item = (id, label, { icon: I, to, on, badge, small } = {}) => (
    <button type="button" class={`sb-item ${small ? 'sb-sub' : ''} ${on ? 'on' : ''}`} aria-current={on ? 'page' : undefined} onClick={() => (small ? go(to) : tab(to))}>
      {I ? <I size={20} /> : null}<span class="sb-label">{label}</span>{badge || null}
    </button>
  );
  const at = (id) => active === id && !settingsOpen && !sub;
  const subs = {
    fabrics: [['calc', 'Quick calculator', '/calc'], ['compare', 'Compare spindles', '/fabrics/compare']],
    yarns: [['review', 'Rates to check', '/yarns/review']],
  };
  return (
    <aside class="sidebar" aria-label="Sections">
      <div class="sb-brand">
        <img class="sb-logo" src="./logo.svg" alt="Hanuman logo" width="42" height="42" />
        <div class="sb-name"><div class="sb-name-top">Hanuman</div><div class="sb-name-main">Fabric Database</div></div>
      </div>
      {search || null}
      {tabsNow().map((t) => (
        <>
          {item(t.id, t.label, { icon: t.icon, to: `/${t.id}`, on: at(t.id), badge: t.id === 'chat' && draftOpen() ? <span class="count-pill" aria-label="A draft is open">1</span> : null })}
          {(subs[t.id] || []).map(([id, label, to]) => item(id, label, { to, small: true, on: sub === id && !settingsOpen, badge: id === 'review' && review ? <span class="count-pill" aria-label={`${review} to check`}>{review}</span> : null }))}
        </>
      ))}
      <div class="sb-foot">
        {item('settings', 'Settings and guide', { icon: Icon.gear, to: '/settings', on: settingsOpen || active === 'guide' })}
        <div class={`sb-sync ${st.status.error ? 'error' : ''}`}>
          <div class="sb-sync-text">
            <div>{demo ? 'Demo data on this device' : 'Google Sheet'}</div>
            <div class="sb-sync-sub">{st.status.error ? 'Last sync failed' : demo ? 'Connect your Sheet in Settings' : syncText(st)}</div>
          </div>
          <button type="button" class="icon-btn" aria-label="Reload from the Sheet" title="Reload from the Sheet" onClick={() => refresh()} disabled={st.syncing}>
            {st.syncing ? <span class="spinner" aria-hidden="true" /> : <Icon.refresh size={20} />}
          </button>
        </div>
      </div>
    </aside>
  );
}

export function TabBar({ active }) {
  useStore();
  const review = reviewInfo().list.count;
  return (
    <nav class="tabbar" aria-label="Tabs">
      {tabsNow().map((t) => (
        <button type="button" class={active === t.id ? 'on' : ''} aria-current={active === t.id ? 'page' : undefined} onClick={() => tab(`/${t.id}`)}>
          <span class="ti">
            <t.icon />
            {t.id === 'yarns' && review ? <i aria-label={`${review} yarn rates to check`}>{review}</i> : null}
            {t.id === 'chat' && draftOpen() ? <i class="dot" aria-label="A draft is open" /> : null}
          </span>
          <span>{t.label}</span>
        </button>
      ))}
    </nav>
  );
}

export function PhotoImg({ photo, size = 'thumb', alt, class: cls }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let live = true;
    setSrc(null);
    if (photo) getPhoto(photo, size).then((s) => live && setSrc(s)).catch(() => {});
    return () => {
      live = false;
    };
  }, [photo && photo.id, size]);
  if (!src) return <span class="photo-wait" aria-hidden="true" />;
  return <img class={cls} src={src} alt={alt || ''} />;
}

export function Empty({ title, text, action }) {
  return (
    <div class="empty">
      <div class="empty-title">{title}</div>
      {text ? <div class="empty-text">{text}</div> : null}
      {action || null}
    </div>
  );
}

export function SearchBox({ value, onInput, placeholder }) {
  return (
    <label class="search">
      <Icon.search size={18} />
      <input type="search" data-search value={value} placeholder={placeholder} aria-label={placeholder} title="Press / or Ctrl K to search the whole app" onInput={(e) => onInput(e.currentTarget.value)} />
    </label>
  );
}

// ---------- who edited what ----------
// Times come as ISO (rows) or "yyyy-MM-dd HH:mm:ss" in India time (change log).
export function parseWhen(v) {
  if (!v) return null;
  const s = String(v);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) : new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function dayText(d) {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export const timeText = (d) => d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

export function whenText(v) {
  const d = parseWhen(v);
  return d ? `${dayText(d)}, ${timeText(d)}` : '';
}

// "Last edited" and "Added" rows for a fabric, yarn or unit, with a link to its full history.
export function History({ row, added, what }) {
  if (!row || !row.id) return null;
  const line = (label, by, at) => <Row label={label} value={by || whenText(at) || '—'} valueSub={by ? whenText(at) : undefined} />;
  const rows = [];
  if (row.updated_at || row.updated_by) rows.push(line('Last edited', row.updated_by, row.updated_at));
  if (added && (row.created_at || row.created_by)) rows.push(line('Added', row.created_by, row.created_at));
  if (backendMode() === 'sheet') rows.push(<Row label={`All changes to this ${what}`} onClick={() => go(`/changes?ref=${encodeURIComponent(row.id)}`)} chevron />);
  return rows.length ? <Section header="History" id="sec-history">{rows}</Section> : null;
}
