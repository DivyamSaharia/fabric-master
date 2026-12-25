// The phone keyboard. An iPhone lays it over the page, inside another page its height is never told, and on some iOS 26
// versions the height that is told stays wrong after it closes. So the answer never waits for that figure: while a box
// is being typed in, the green bar sits at the top, under the title, and the box right below it. The bottom tabs and
// the part tabs hide until typing ends. A pop-up ends above the keyboard, with its answer in view.
const root = typeof document !== 'undefined' ? document.documentElement : null;
const inside = typeof window !== 'undefined' && window.self !== window.top;
const touch = () => !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
const typed = (e) => !!(e && e.matches && e.matches('textarea, input') && !/^(checkbox|radio|range|date|file|button)$/.test(e.type));
const boxOf = (t) => (typed(t) ? t : t && t.closest ? [...(t.closest('label')?.querySelectorAll('input') || [])].find(typed) || null : null);
const on = () => root.classList.contains('typing');
const number = (e) => /^(decimal|numeric)$/.test(e.inputMode);
let H0 = 0, out = 0, late = 0, seen = false, none = false, tap = null;

// How much of the page the keyboard covers: measured where the phone tells us, else a careful guess (iPhone sizes).
function covered(el) {
  const vv = window.visualViewport, gap = vv && vv.scale < 1.05 ? window.innerHeight - vv.height : 0;
  if (H0 - window.innerHeight > 120) { seen = true; return 0; } // Android made the page itself shorter
  if (gap > 120) { seen = true; return Math.round(gap); }
  return none ? 0 : Math.min(number(el) ? 345 : 390, Math.round(window.innerHeight * 0.56));
}
function place(el) {
  const box = el.closest('.sheet-body, .gs-results, .body');
  if (!box) return;
  const r = el.getBoundingClientRect(), top = box.getBoundingClientRect().top, pop = box.classList.contains('sheet-body');
  const low = window.innerHeight - covered(el) - 14;
  if (pop || r.top < top + 8 || r.bottom > low) box.scrollTop += r.top - top - (pop ? 14 : 44); // 44: its label stays in view
}
function start(el) {
  clearTimeout(out);
  if (!on()) { H0 = window.innerHeight; seen = none = false; root.classList.add('typing'); }
  root.style.setProperty('--kb', `${covered(el)}px`);
  root.classList.toggle('tight', window.innerHeight - covered(el) < 345); // small phone: a pop-up's button waits until Done
  place(el);
  clearTimeout(late);
  if (!inside) late = setTimeout(() => { if (on() && !seen) { none = true; root.style.setProperty('--kb', '0px'); } }, 900); // a real keyboard is connected
}
function end() {
  if (!on()) return;
  clearTimeout(late);
  root.classList.remove('typing', 'tight');
  root.style.removeProperty('--kb');
  root.style.removeProperty('--pan');
  if (!inside) window.scrollTo(0, 0);
}
export function watchKeyboard() {
  // before the box gets the focus, so the phone finds it already in view and does not slide the page
  document.addEventListener('mousedown', (e) => { const el = touch() ? boxOf(e.target) : null; tap = el && { el, at: Date.now() }; if (el && el === e.target) start(el); }, true);
  document.addEventListener('focusin', (e) => { if (touch() && typed(e.target) && (on() || (tap && tap.el === e.target && Date.now() - tap.at < 1500))) start(e.target); });
  document.addEventListener('focusout', () => { clearTimeout(out); out = setTimeout(() => { if (!typed(document.activeElement)) end(); }, 250); });
  const vv = window.visualViewport;
  if (!vv) return;
  const moved = () => {
    const el = document.activeElement;
    if (!touch() || !typed(el)) return;
    const open = window.innerHeight - vv.height > 120 && vv.scale < 1.05;
    if (!on() && open) start(el);
    if (!on()) return;
    if (seen && !open && H0 - window.innerHeight < 60) { end(); return; } // closed without leaving the box
    root.style.setProperty('--kb', `${covered(el)}px`);
    root.style.setProperty('--pan', `${Math.round(vv.offsetTop)}px`); // the phone slid the page up: bring the top back
    place(el);
  };
  vv.addEventListener('resize', moved);
  vv.addEventListener('scroll', moved);
}
