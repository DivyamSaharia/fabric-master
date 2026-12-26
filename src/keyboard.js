// The phone keyboard. An iPhone lays it over the page, inside another page its height is never told, and on some iOS 26
// versions the height that is told stays wrong after it closes. So the answer never waits for that figure: while a box
// is being typed in, the green bar sits at the top, under the title, and the box right below it. The bottom tabs and
// the part tabs hide until typing ends. A pop-up ends above the keyboard, with its answer in view.
const root = typeof document !== 'undefined' ? document.documentElement : null;
const inside = typeof window !== 'undefined' && window.self !== window.top;
export const touch = () => !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
const typed = (e) => !!(e && e.matches && e.matches('textarea, input') && !/^(checkbox|radio|range|date|file|button)$/.test(e.type));
const boxOf = (t) => (typed(t) ? t : t && t.closest ? [...(t.closest('label')?.querySelectorAll('input') || [])].find(typed) || null : null);
const on = () => root.classList.contains('typing');
const number = (e) => /^(decimal|numeric)$/.test(e.inputMode);
let H0 = 0, out = 0, late = 0, gone = 0, seen = false, none = false, tap = null;
let full = 0, wide = 0, still = 0, soon = 0;

// The page's height with no keyboard. An iPhone makes the page itself shorter with the keyboard up, from the Home Screen icon
// and in newer Safari, so its height at that moment says nothing.
function tall() {
  if (window.innerWidth !== wide) { wide = window.innerWidth; full = 0; } // turned sideways
  return (full = Math.max(full, window.innerHeight));
}
// Is the keyboard over the page, or has it made the page shorter?
function up() {
  const vv = window.visualViewport, zoomed = vv && vv.scale >= 1.05;
  return tall() - (vv && !zoomed ? Math.min(vv.height, window.innerHeight) : window.innerHeight) > 120;
}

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
  // its name stays in view: a heading or a label right above the box, or the quality at the head of a Planner row
  // (End use in Filters was cut in half, 1.49.2), as long as the box itself keeps its place above the keyboard
  const own = el.closest('.lr') || el.closest('.fd') || el.closest('label') || el, head = own.previousElementSibling;
  const name = r.top - (head && head.tagName === 'H3' ? head : own).getBoundingClientRect().top + 8;
  const room = low - top - (r.bottom - r.top);
  const gap = name < 190 && name <= room ? Math.max(name, pop ? 14 : 44) : Math.min(pop ? 14 : 44, Math.max(8, room));
  if (pop || r.top < top + 8 || r.bottom > low) box.scrollTop += r.top - top - gap;
}
// Worked out again whenever the covered part is measured: the guess before the keyboard is up is larger than what it covers
// in Safari, and a pop-up's button stayed hidden on a phone with room for it (1.49.2).
function fit(el) {
  const kb = covered(el);
  root.style.setProperty('--kb', `${kb}px`);
  root.classList.toggle('tight', window.innerHeight - kb < 345); // small phone: a pop-up's button waits until Done
}
// Safari says nothing when the box being typed in is taken off the screen (a page left, or a pop-up closed, by going back):
// the bottom tabs then stayed away on every screen (1.49.2). So while typing, look every quarter second whether a box still has
// the cursor; two misses in a row end it, since moving from box to box can show one.
function watch() {
  let miss = 0;
  clearInterval(gone);
  gone = setInterval(() => { miss = typed(document.activeElement) ? 0 : miss + 1; if (miss > 1) end(); }, 250);
}
function start(el) {
  clearTimeout(out);
  clearInterval(soon);
  const own = !on() && up(); // the keyboard is there already: the app itself put the cursor in the box
  if (!on()) { H0 = own ? tall() : window.innerHeight; seen = none = false; root.classList.add('typing'); watch(); }
  fit(el);
  place(el);
  if (own) { window.scrollTo(0, 0); pan(); } // the phone had slid the page up to show the box
  clearTimeout(late);
  if (!inside) late = setTimeout(() => { if (on() && !seen) { none = true; fit(el); } }, 900); // a real keyboard is connected
}
function pan() {
  root.style.setProperty('--pan', `${Math.max(0, Math.round(window.visualViewport ? window.visualViewport.offsetTop : 0))}px`);
}
// The app put the cursor in a box, with no tap on it: a new Planner row, Enter RPM, the first box of a form. Whether the phone
// opens its keyboard for that is up to the phone, so look for it for two seconds (1.49.2: the box stayed hidden under the tabs).
function lookFor(el) {
  let n = 0;
  clearInterval(soon);
  soon = setInterval(() => {
    if (on() || document.activeElement !== el || (n += 1) > 20) clearInterval(soon);
    else if (up()) start(el);
  }, 100);
}
function end() {
  if (!on()) return;
  clearTimeout(late);
  clearInterval(gone);
  root.classList.remove('typing', 'tight');
  root.style.removeProperty('--kb');
  root.style.removeProperty('--pan');
  if (!inside) window.scrollTo(0, 0);
}
export function watchKeyboard() {
  // before the box gets the focus, so the phone finds it already in view and does not slide the page
  document.addEventListener('mousedown', (e) => { const el = touch() ? boxOf(e.target) : null; tap = el && { el, at: Date.now() }; if (el && el === e.target) start(el); }, true);
  document.addEventListener('focusin', (e) => {
    if (!touch() || !typed(e.target)) return;
    if (on() || up() || (tap && tap.el === e.target && Date.now() - tap.at < 1500)) start(e.target);
    else lookFor(e.target);
  });
  document.addEventListener('focusout', () => { clearTimeout(out); out = setTimeout(() => { if (!typed(document.activeElement)) end(); }, 250); });
  tall();
  window.addEventListener('resize', () => {
    tall();
    clearTimeout(still); // a window made smaller for good, such as half a screen on Android
    still = setTimeout(() => { if (!on() && !typed(document.activeElement)) full = window.innerHeight; }, 600);
  });
  const vv = window.visualViewport;
  if (!vv) return;
  const moved = (e) => {
    const el = document.activeElement;
    if (!touch() || !typed(el)) return;
    if (!on() && up()) start(el);
    if (!on()) return;
    if (seen && !up() && H0 - window.innerHeight < 60) { end(); return; } // closed without leaving the box
    fit(el);
    // from the letters to the shorter number keyboard an iPhone leaves the page pushed down, with a strip of the page behind
    // showing under a pop-up (1.49.2)
    if (vv.offsetTop < 0 || window.scrollY < 0) window.scrollTo(0, 0);
    pan(); // the phone slid the page up: bring the top back
    if (e.type === 'resize') place(el); // not on a scroll: that can be a hand moving the page
  };
  vv.addEventListener('resize', moved);
  vv.addEventListener('scroll', moved);
}
