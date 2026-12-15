import { useEffect, useRef, useState } from 'preact/hooks';
import { backendMode, canChat, getIndex, getPhoto, refresh, useStore , reviewInfo } from './store.js';
import { back, go, tab } from './router.js';
import { answerConfirm, confirmState, onConfirm } from './confirm.js';
import { local } from './storage.js';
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
const S = (props) => <svg width={props.size || 24} height={props.size || 24} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={props.w || 1.8} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{props.children}</svg>;
export const Icon = {
  back: (p) => <S {...p} w={2.2}><path d="M15 5l-7 7 7 7" /></S>,
  plus: (p) => <S {...p} w={2}><path d="M12 5v14M5 12h14" /></S>,
  gear: (p) => <S {...p}><circle cx="12" cy="12" r="3.2" /><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" /></S>,
  filter: (p) => <S {...p}><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></S>,
  share: (p) => <S {...p}><path d="M12 3v12M7.5 7.5L12 3l4.5 4.5" /><path d="M6 11H5v10h14V11h-1" /></S>,
  search: (p) => <S {...p} w={2.4}><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></S>,
  chevron: (p) => <S {...p} w={3}><path d="M9 5l7 7-7 7" /></S>,
  close: (p) => <S {...p} w={3}><path d="M6 6l12 12M18 6L6 18" /></S>,
  check: (p) => <S {...p} w={2.6}><path d="M5 12.5l4.5 4.5L19 7.5" /></S>,
  camera: (p) => <S {...p}><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></S>,
  trash: (p) => <S {...p}><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" /></S>,
  copy: (p) => <S {...p}><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V4H4v12h4" /></S>,
  pdf: (p) => <S {...p}><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4M9 13h6M9 17h6" /></S>,
  chat: (p) => <S {...p}><path d="M4 20l1.5-4.2A8 8 0 1 1 8.4 18.6z" /></S>,
  grid: (p) => <S {...p}><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M4 10h16M4 15h16M10 4v16" /></S>,
  fabrics: (p) => <S {...p}><rect x="4" y="9" width="16" height="11" rx="2" /><path d="M6.5 6h11M9 3h6" /></S>,
  yarns: (p) => <S {...p}><path d="M9 3h6l3.5 18h-13z" /><path d="M7.8 9h8.4M6.8 14.5h10.4" /></S>,
  units: (p) => <S {...p}><path d="M3 21V11l5 3v-3l5 3v-3l5 3V4h3v17z" /></S>,
  ranking: (p) => <S {...p} w={2.2}><path d="M5 20v-8M12 20V5M19 20v-5" /></S>,
  spindle: (p) => <S {...p}><path d="M12 2.5v19" /><path d="M8 6.5h8l-1.2 3H9.2zM7.5 9.5h9l-1 8h-7z" /><path d="M9 12.5h6M8.8 15h6.4" /></S>,
  help: (p) => <S {...p}><circle cx="12" cy="12" r="9" /><path d="M9.6 9.3a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.6" /><path d="M12 16.8v.2" /></S>,
  calc: (p) => <S {...p}><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M8 7h8M8 11.5h1.5M11.25 11.5h1.5M14.5 11.5h1.5M8 15h1.5M11.25 15h1.5M14.5 15h1.5M8 18.5h1.5M11.25 18.5h4.75" /></S>,
  refresh: (p) => <S {...p}><path d="M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16M20 20v-4h-4" /></S>,
};

// ---------- layout ----------
// The phone's home screen shows the Hanuman logo and app name in place of the large title.
export function BrandHero() {
  return (
    <div class="brand-hero">
      <img src="./logo.svg" alt="Hanuman logo" width="56" height="56" />
      <div>
        <div class="bh-top">Hanuman</div>
        <h1>Fabric Database</h1>
      </div>
    </div>
  );
}

// Strip shown under every top bar (the Temporary rates strip), set once by app.jsx. It stays in view (B14).
let NavStrip = null;
export const setNavStrip = (C) => {
  NavStrip = C;
};

// strip: this screen's own row that stays under the top bar (fabric jump buttons, Planner figures).
export function NavBar({ title, backLabel, backTo, onBack, left, right, large, hero, strip }) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const f = () => setScrolled(window.scrollY > (large ? 44 : 2));
    f();
    window.addEventListener('scroll', f, { passive: true });
    return () => window.removeEventListener('scroll', f);
  }, [large]);
  const backBtn = backLabel ? (
    <button type="button" class="nav-back" onClick={onBack || (() => back(backTo || '/fabrics'))}>
      <Icon.back />
      <span>{backLabel}</span>
    </button>
  ) : null;
  return (
    <>
      <header class={`navbar ${scrolled ? 'scrolled' : ''}`}>
        <div class="nav-row">
          <div class="nav-side">{left || backBtn}</div>
          <div class={`nav-title ${large && !scrolled ? 'hidden' : ''}`}>{title}</div>
          <div class="nav-side right">
            {large && !backLabel && !wideNow() ? (
              <IconButton label="Search" onClick={() => window.dispatchEvent(new CustomEvent('fm-open-search', { detail: '' }))}><Icon.search size={22} /></IconButton>
            ) : null}
            {right}
          </div>
        </div>
        <div class="nav-strips">{NavStrip ? <NavStrip /> : null}{strip || null}</div>
      </header>
      {large ? hero || <h1 class="large-title">{title}</h1> : null}
    </>
  );
}

export const IconButton = ({ label, onClick, children, disabled }) => (
  <button type="button" class="icon-btn" aria-label={label} title={label} onClick={onClick} disabled={disabled}>
    {children}
  </button>
);

// The way into the Chatbot (1.37.0, section 15): a top-bar button on Fabrics and Yarns; a dot while a draft is open.
export function ChatButton() {
  useStore();
  if (!canChat()) return null;
  const open = !!local.get('fm.chat.draft.v1', false);
  return (
    <IconButton label="Chatbot" onClick={() => go('/chat')}>
      <span class="chat-btn-wrap"><Icon.chat size={24} />{open ? <span class="chat-dot" aria-label="A draft is open" /> : null}</span>
    </IconButton>
  );
}

export const TextButton = ({ onClick, children, bold, disabled, danger, title }) => (
  <button type="button" class={`text-btn ${bold ? 'bold' : ''} ${danger ? 'danger' : ''}`} onClick={onClick} disabled={disabled} title={title}>
    {children}
  </button>
);

// The grey note under a section: one line, and "How this is worked out" opens the Guide topic (B4).
function Footer({ footer, guide }) {
  if (!footer && !guide) return null;
  return (
    <p class="section-footer">
      {footer}
      {guide ? <>{footer ? ' ' : null}<button type="button" class="link-btn guide-link" onClick={() => go(`/guide/${guide}`)}>How this is worked out</button></> : null}
    </p>
  );
}

export function Section({ header, footer, children, flush, id, guide }) {
  return (
    <section class="section" id={id}>
      {header ? <h2 class="section-header">{header}</h2> : null}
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
      <button type="button" class="fold-head" aria-expanded={open ? 'true' : 'false'} onClick={() => set(!open)}>
        <span>{header}</span>
        <span class="fold-mark">{open ? 'Hide' : 'Show'}<Icon.chevron size={11} /></span>
      </button>
      {open ? <div class="group">{children}</div> : (
        <button type="button" class="fold-sum" onClick={() => set(true)} aria-label={`Show ${header}`}>
          <span class="min0">{summary}</span>
          <span class="row-chevron"><Icon.chevron size={13} /></span>
        </button>
      )}
      {open ? <Footer footer={footer} guide={guide} /> : null}
    </section>
  );
}

export function Row({ label, sub, value, valueSub, onClick, chevron, strong, accent, danger, children }) {
  const inner = (
    <>
      <div class="row-main">
        <div class={`row-label ${strong ? 'strong' : ''} ${danger ? 'danger' : ''}`}>{label}</div>
        {sub ? <div class="row-sub">{sub}</div> : null}
        {children}
      </div>
      {value !== undefined || valueSub ? (
        <div class="row-value">
          <div class={`${strong ? 'strong' : ''} ${accent ? 'accent-text' : ''}`}>{value}</div>
          {valueSub ? <div class="row-sub">{valueSub}</div> : null}
        </div>
      ) : null}
      {chevron ? <span class="row-chevron"><Icon.chevron size={13} /></span> : null}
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
// options: [{ group, options: [{ value, label }] }] or a flat [{ value, label }].
export function SearchPicker({ value, onChange, options, label, placeholder = 'Choose', title, searchHint = 'Search' }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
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
      <button type="button" class={`pick-btn ${current ? '' : 'empty'}`} aria-label={label} onClick={() => setOpen(true)}>
        <span>{current ? current.label : placeholder}</span>
        <Icon.chevron size={12} />
      </button>
      <Sheet open={open} onClose={close} title={title || label}>
        <div class="pick-search">
          <label class="search">
            <Icon.search size={16} />
            <input type="search" value={q} autofocus placeholder={searchHint} aria-label={`Search ${label}`} onInput={(e) => setQ(e.currentTarget.value)} />
          </label>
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
  useEffect(() => {
    if (!open) return undefined;
    const me = { hist: useHistory, close: () => closeRef.current };
    openSheets.push(me);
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
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  if (!open) return null;
  return (
    <div class="sheet-layer">
      <button type="button" class="sheet-backdrop" aria-label="Close" onClick={onClose} ref={backRef} />
      <div class="sheet" role="dialog" aria-modal="true" aria-label={title} ref={sheetRef}>
        <div class="grabber" aria-hidden="true" />
        <div class="sheet-head">
          <h2>{title}</h2>
          <button type="button" class="close-btn" aria-label="Close" onClick={onClose}>
            <span><Icon.close size={13} /></span>
          </button>
        </div>
        <div class="sheet-body">{children}</div>
        {footer ? <div class="sheet-foot">{footer}</div> : null}
      </div>
    </div>
  );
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

const TABS = [
  { id: 'fabrics', label: 'Fabrics', icon: Icon.fabrics },
  { id: 'yarns', label: 'Yarns', icon: Icon.yarns },
  { id: 'units', label: 'Units', icon: Icon.units },
  { id: 'ranking', label: 'Ranking', icon: Icon.ranking },
  { id: 'planner', label: 'Planner', icon: Icon.spindle },
];


function syncText(st) {
  if (st.syncing) return 'Syncing…';
  const at = st.status.lastSync ? new Date(st.status.lastSync) : null;
  if (!at || Number.isNaN(at.getTime())) return st.status.loading ? 'Loading…' : 'Not synced yet';
  const sameDay = at.toDateString() === new Date().toDateString();
  const time = at.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  return `Synced ${sameDay ? time : `${at.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${time}`}`;
}

// Laptop navigation: replaces the bottom tab bar on wide screens.
// search: the side-menu search (screens/search.jsx), passed in by app.jsx.
export function Sidebar({ active, settingsOpen, search, sub }) {
  const st = useStore();
  const idx = getIndex();
  const counts = {
    fabrics: Object.keys(idx.fabricsById).length,
    yarns: Object.keys(idx.yarnsById).length,
    units: Object.keys(idx.unitsById).length,
  };
  const demo = backendMode() === 'demo';
  const review = reviewInfo(idx).list.count;
  return (
    <aside class="sidebar" aria-label="Sections">
      <div class="sb-brand">
        <img class="sb-logo" src="./logo.svg" alt="Hanuman logo" width="46" height="46" />
        <div class="sb-name">
          <div class="sb-name-top">Hanuman</div>
          <div class="sb-name-main">Fabric Database</div>
        </div>
      </div>
      {search || null}
      <nav class="sb-nav">
        {TABS.map((t) => (
          <button type="button" class={`sb-item ${active === t.id && !settingsOpen && !(sub && t.id === 'yarns') ? 'on' : ''}`} aria-current={active === t.id && !settingsOpen && !(sub && t.id === 'yarns') ? 'page' : undefined} onClick={() => tab(`/${t.id}`)}>
            <t.icon size={20} />
            <span class="sb-label">{t.label}</span>
            {counts[t.id] !== undefined ? <span class="sb-count">{counts[t.id]}</span> : null}
          </button>
        )).flatMap((el, i) => (TABS[i].id === 'yarns' ? [el, (
          <button type="button" class={`sb-item sb-sub ${sub === 'review' && !settingsOpen ? 'on' : ''}`} aria-current={sub === 'review' && !settingsOpen ? 'page' : undefined} onClick={() => tab('/yarns/review')}>
            <span class="sb-label">Rates to review</span>
            {review ? <span class="count-pill" aria-label={`${review} to review`}>{review}</span> : null}
          </button>
        )] : [el]))}
      </nav>
      <div class="sb-foot">
        {canChat() ? (
          <button type="button" class={`sb-item ${active === 'chat' ? 'on' : ''}`} aria-current={active === 'chat' ? 'page' : undefined} onClick={() => go('/chat')}>
            <Icon.chat size={20} />
            <span class="sb-label">Chatbot</span>
            {local.get('fm.chat.draft.v1', false) ? <span class="count-pill" aria-label="A draft is open">1</span> : null}
          </button>
        ) : null}
        <button type="button" class={`sb-item ${active === 'guide' && !settingsOpen ? 'on' : ''}`} aria-current={active === 'guide' && !settingsOpen ? 'page' : undefined} onClick={() => tab('/guide')}>
          <Icon.help size={20} />
          <span class="sb-label">Guide</span>
        </button>
        <button type="button" class={`sb-item ${settingsOpen ? 'on' : ''}`} onClick={() => go('/settings')}>
          <Icon.gear size={20} />
          <span class="sb-label">Settings</span>
        </button>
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
      {TABS.map((t) => (
        <button type="button" class={active === t.id ? 'on' : ''} aria-current={active === t.id ? 'page' : undefined} onClick={() => tab(`/${t.id}`)}>
          <t.icon size={26} />
          <span>{t.label}</span>
          {t.id === 'yarns' && review ? <span class="tab-count" aria-label={`${review} yarn rates to review`}>{review}</span> : null}
        </button>
      ))}
    </nav>
  );
}

// Woven swatch placeholder, colour picked from the id so each fabric keeps its own.
const SWATCH = ['#D8CDBE', '#E3C6C9', '#9AA6B2', '#A8AE8C', '#8FB3AE', '#C9B79C', '#B4A7C6', '#C7D3DD'];
export function Swatch({ seed = '', size = 56, radius = 10 }) {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return <div class="swatch" aria-hidden="true" style={{ width: size === '100%' ? '100%' : `${size}px`, height: size === '100%' ? '100%' : `${size}px`, borderRadius: `${radius}px`, backgroundColor: SWATCH[h % SWATCH.length] }} />;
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
  if (!src) return <Swatch seed={photo ? photo.fabric_id : ''} size="100%" radius={0} />;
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
      <Icon.search size={16} />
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
export function History({ row, added, what, fold }) {
  if (!row || !row.id) return null;
  const sheet = backendMode() === 'sheet';
  const line = (label, by, at) => <Row label={label} value={by || whenText(at) || '—'} valueSub={by ? whenText(at) : undefined} />;
  const rows = [];
  if (row.updated_at || row.updated_by) rows.push(line('Last edited', row.updated_by, row.updated_at));
  if (added && (row.created_at || row.created_by)) rows.push(line('Added', row.created_by, row.created_at));
  if (sheet) rows.push(<Row label={`All changes to this ${what}`} onClick={() => go(`/changes?ref=${encodeURIComponent(row.id)}`)} chevron />);
  if (!rows.length) return null;
  if (fold) {
    const last = row.updated_at || row.updated_by ? ['Last edited', row.updated_by, whenText(row.updated_at)] : ['Added', row.created_by, whenText(row.created_at)];
    return <FoldSection fold="history" id="sec-history" header="History" summary={last.filter(Boolean).join(' · ')}>{rows}</FoldSection>;
  }
  return <Section header="History">{rows}</Section>;
}
