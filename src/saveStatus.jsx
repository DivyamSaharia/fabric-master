// 1.47.0: the save indicator under every top bar. Saving… and Saved float as a small chip that takes no room;
// Not saved (no signal, key not accepted, or refused by the Sheet) is a strip that stays until it is dealt with.
import { useStore, retrySaves, dismissRefused, setReopenDraft } from './store.js';
import { go, useRoute } from './router.js';

const plural = (n, one, many) => (n === 1 ? one : many);

export function SaveChip() {
  const st = useStore();
  const s = st.save || {};
  if (st.settings.mode !== 'sheet') return null;
  if (s.phase === 'saving') {
    return (
      <div class="save-chip" role="status" aria-live="polite">
        <span class="save-dot" aria-hidden="true" />
        {s.pending > 1 ? `Saving ${s.pending} changes…` : 'Saving…'}
      </div>
    );
  }
  if (s.phase === 'saved') {
    return (
      <div class="save-chip done" role="status" aria-live="polite">
        <span class="save-tick" aria-hidden="true">✓</span>
        Saved
      </div>
    );
  }
  return null;
}

// An edit screen opened from "Open edits" shows only its own refusal; another item's waits until you leave it.
const EDITING = /^\/(fabric|unit|yarn)\/[^/]+\/edit$/;
// A yarn's edits reopen on its Edit screen; its own address is a page to read since 1.49.0.
const reopenPath = (r) => (r.draft && /^\/yarn\/[^/]+$/.test(r.path || '') ? `${r.path}/edit` : r.path);

export function SaveStrip() {
  const st = useStore();
  const route = useRoute();
  const s = st.save || {};
  if (st.settings.mode !== 'sheet') return null;
  const here = `/${route.path.join('/')}`;
  const list = EDITING.test(here) ? (s.refused || []).filter((r) => r.reopen && reopenPath(r.reopen) === here) : s.refused || [];
  const refused = list[0];
  if (refused) {
    const more = list.length - 1;
    const open = () => {
      dismissRefused(refused.id);
      if (refused.reopen) {
        setReopenDraft(refused.reopen);
        if (refused.reopen.path) go(reopenPath(refused.reopen));
      }
    };
    return (
      <div class="save-strip bad" role="alert">
        <div class="save-strip-text">
          <b>Not saved: {refused.label}.</b> {refused.error}{more > 0 ? ` ${more} more not saved, shown next.` : ''}
        </div>
        {refused.reopen && refused.reopen.path ? <button type="button" class="save-strip-btn" onClick={open}>{refused.reopen.draft ? 'Open edits' : 'Open'}</button> : null}
        <button type="button" class="save-strip-x" aria-label="Dismiss" onClick={() => dismissRefused(refused.id)}>✕</button>
      </div>
    );
  }
  if (s.phase === 'paused') {
    return (
      <div class="save-strip bad" role="alert">
        <div class="save-strip-text"><b>Not saved:</b> your key was not accepted. {s.pending} {plural(s.pending, 'change waits', 'changes wait')} on this device.</div>
        <button type="button" class="save-strip-btn" onClick={() => go('/settings')}>Settings</button>
      </div>
    );
  }
  if (s.phase === 'waiting') {
    return (
      <div class="save-strip warn" role="status">
        <div class="save-strip-text"><b>Not saved yet:</b> {s.pending} {plural(s.pending, 'change waits', 'changes wait')} on this device and {plural(s.pending, 'goes by itself', 'go by themselves')} when the Sheet can be reached.</div>
        <button type="button" class="save-strip-btn" onClick={() => retrySaves()}>Retry</button>
      </div>
    );
  }
  return null;
}
