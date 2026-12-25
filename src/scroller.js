// The part of a screen that scrolls. From 1.49.0 the page itself never scrolls: the top bar, the green result bar and
// the bottom tabs stay still and only the middle (.body) moves, so nothing can show through a bar (A5) and the result
// bar can move above the box you type in (keyboard.js).
export const scroller = () => (typeof document === 'undefined' ? null : document.querySelector('.main > .body'));
export const scrollTop = () => { const el = scroller(); return el ? el.scrollTop : 0; };
export function scrollTo(y = 0, smooth = false) {
  const el = scroller();
  if (!el) return;
  if (smooth && el.scrollTo) el.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
  else el.scrollTop = Math.max(0, y);
}
// Bring a part of the screen to the top of the scrolling area, gap px below it.
export function scrollToEl(el, { gap = 8, smooth = false } = {}) {
  const box = scroller();
  if (!box || !el) return;
  scrollTo(box.scrollTop + el.getBoundingClientRect().top - box.getBoundingClientRect().top - gap, smooth);
}

// Where each address was scrolled to, so Back returns to the same place (kept while the app is open).
const places = {};
export const notePlaceY = (hash) => { places[hash] = scrollTop(); };
export const placeY = (hash) => places[hash] || 0;
