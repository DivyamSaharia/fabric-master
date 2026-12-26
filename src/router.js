import { useEffect, useRef, useState } from 'preact/hooks';
import { answerConfirm, askConfirm } from './confirm.js';
import { dropSheetEntry } from './sheetHistory.js';
import { notePlaceY, placeY, scrollTo } from './scroller.js';

let depth = 0;

// ---------- leaving a form with unsaved changes ----------
// An editor sets a guard while it is open. Cancel, Back, a tab, or the phone's back gesture then asks first,
// in the app's own confirm sheet. "Discard" goes on with the move that was stopped (retry).
let guard = null; // { ok(): true when there is nothing to lose, saving(): its save is on the way, allow(): stop asking, text }
let asking = null; // the guard whose question is on the screen
let ours = false; // the next hashchange comes from go / back / replace, already asked
let skipNext = false; // the next hashchange is us undoing a back gesture the person cancelled

function mayLeave(retry) {
  if (!guard) return true;
  if (guard.ok()) {
    guard = null;
    return true;
  }
  const g = guard;
  // a save that has started can't be taken back, so "Discard changes" would not be true (1.49.2)
  const ask = g.saving() ? { title: 'Still saving', text: 'The save has started. If you leave this form it goes on by itself.', yes: 'Leave', no: 'Stay here' }
    : { title: 'Discard changes?', text: g.text, yes: 'Discard changes', no: 'Keep editing', danger: true };
  // noHistory: this sheet opens while a back gesture is being undone (history.forward below), so it adds no history entry
  asking = g;
  askConfirm({ ...ask, noHistory: true }).then((yes) => {
    if (asking === g) asking = null;
    if (!yes || guard !== g) return; // guard: the save ended meanwhile and the form is closed, so there is nothing to leave
    g.allow();
    guard = null;
    if (retry) retry();
  });
  return false;
}

if (typeof window !== 'undefined') {
  // registered when this module loads, so it runs before the screen's own listener and can stop it
  window.addEventListener('hashchange', (e) => {
    if (skipNext) {
      skipNext = false;
      e.stopImmediatePropagation();
      return;
    }
    if (ours) {
      ours = false;
      restorePlace();
      return;
    }
    if (!mayLeave(() => {
      ours = true;
      history.back();
    })) {
      // back gesture or browser Back while the form has changes: stay on the form while the sheet asks
      skipNext = true;
      e.stopImmediatePropagation();
      history.forward();
      return;
    }
    restorePlace();
  });
}

// isDirty: true while the form differs from what it opened with. saving: true while its save is on the way. Returns allow():
// call it after a successful save, just before leaving, so the question isn't asked. It answers false when the person has
// left the form meanwhile: whoever is on another screen by then stays there (1.49.2).
export function useLeaveGuard(isDirty, saving = false, text = 'What you changed on this form is not saved yet.') {
  const dirty = useRef(isDirty), sends = useRef(saving), here = useRef(true);
  sends.current = saving;
  const allowed = useRef(false);
  dirty.current = isDirty;
  useEffect(() => {
    const g = { ok: () => allowed.current || (!dirty.current && !sends.current), saving: () => sends.current, allow: () => { allowed.current = true; }, text };
    guard = g;
    const onUnload = (e) => {
      if (!allowed.current && dirty.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onUnload);
    return () => {
      here.current = false;
      if (guard === g) guard = null;
      if (asking === g) { asking = null; answerConfirm(false); }
      window.removeEventListener('beforeunload', onUnload);
    };
  }, []);
  return () => {
    allowed.current = true;
    return here.current;
  };
}

export function parse(hash) {
  const raw = (hash || '').replace(/^#\/?/, '');
  const [p, q = ''] = raw.split('?');
  const path = p.split('/').filter(Boolean);
  const query = Object.fromEntries(new URLSearchParams(q));
  return { path: path.length ? path : ['fabrics'], query };
}

// Back (in the app, the browser or the phone's gesture) returns to where the page was scrolled; a new page opens at its top.
// Called once per move, by the listener above: several parts of a screen use useRoute, and when each of them called this,
// the second one no longer knew that the page was new and scrolled it to where it was left last time (1.49.2).
let fresh = false; // the next hashchange comes from go() or replace()
function restorePlace() {
  const y = fresh ? 0 : placeY(location.hash);
  fresh = false;
  if (y && typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(() => scrollTo(y)));
}

export function useRoute() {
  const [hash, setHash] = useState(typeof location !== 'undefined' ? location.hash : '');
  useEffect(() => {
    const f = () => setHash(location.hash);
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  return parse(hash);
}

export function go(path) {
  if (!mayLeave(() => go(path))) return;
  const next = path.startsWith('/') ? path : `/${path}`;
  depth += 1;
  notePlaceY(location.hash);
  if (location.hash !== `#${next}`) {
    ours = true;
    fresh = true;
  } else scrollTo(0);
  location.hash = next;
}

export function replace(path) {
  if (!mayLeave(() => replace(path))) return;
  const url = `${location.pathname}${location.search}#${path.startsWith('/') ? path : `/${path}`}`;
  // a pop-up's history entry on top is taken off first, so the page's own entry is the one replaced (sheetHistory.js)
  dropSheetEntry(() => {
    history.replaceState(null, '', url);
    fresh = true;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    scrollTo(0);
  });
}

export function back(fallback) {
  if (!mayLeave(() => back(fallback))) return;
  if (depth > 0) {
    depth -= 1;
    dropSheetEntry(() => {
      ours = true;
      history.back();
    });
  } else {
    replace(fallback);
  }
}

// Switching tabs resets the stack.
export function tab(path) {
  if (!mayLeave(() => tab(path))) return;
  depth = 0;
  replace(path);
}
