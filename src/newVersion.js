// A release takes the older version's files off the site, so an app that was open meanwhile can no longer fetch a part
// it has not used yet (the Chatbot, the export files, the sheet photo reader). 1.49.2: the Chatbot opens the new version by itself; the
// other parts say what to do in plain words, instead of the browser's "Failed to fetch dynamically imported module".
import { local } from './storage.js';

const RELOADED_KEY = 'fm.reloadedAt.v1';

// true when the page on the site names another main script than the one running here
export async function newerVersionOut() {
  try {
    const mine = [...document.scripts].map((s) => s.src).find((u) => /\/index-[^/]+\.js$/.test(u));
    if (!mine) return false;
    const res = await fetch('./index.html', { cache: 'no-store' });
    return res.ok && !(await res.text()).includes(mine.split('/').pop());
  } catch {
    return false; // no signal
  }
}

// Opens the new version when one is out. Once a minute at most, so a site still changing over can't send it round and round.
export async function openNewVersion(reload = () => location.reload()) {
  if (Date.now() - (Number(local.get(RELOADED_KEY, 0)) || 0) < 60000 || !(await newerVersionOut())) return false;
  local.set(RELOADED_KEY, Date.now());
  reload();
  return true;
}

export const missingPartText = () => (navigator.onLine === false
  ? 'No signal, and this part of the app is not on this device yet. Try again when the signal is back.'
  : 'This part of the app could not be loaded. If the app was updated while it was open, close it and open it again.');

export function watchMissingParts() {
  window.addEventListener('vite:preloadError', (e) => {
    if (e.payload) e.payload.message = missingPartText();
  });
}
