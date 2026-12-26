// 1.49.2: the app opens with no signal straight after an update, a version already on the device survives a bad one, a
// release while the app is open is taken over by itself, and Settings and the video say and show what really happened.
import fs from 'node:fs';
import vm from 'node:vm';
import { describe, it, expect, beforeEach, beforeAll, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { App } from './app.jsx';
import { missingPartText, newerVersionOut, openNewVersion, watchMissingParts } from './newVersion.js';
import { getState } from './store.js';
import { CHAPTERS } from './guide/video.js';

// ---------- the service worker, run on its own with a pretend site and pretend caches ----------
const SITE = 'https://site.example/app/';
function worker() {
  const site = {}; // path → { body, status }
  const stores = new Map();
  const seen = { fetched: [], skipped: 0 };
  let signal = true;
  const key = (r) => new URL(typeof r === 'string' ? r : r.url, `${SITE}sw.js`).href;
  const get = async (r) => {
    seen.fetched.push(key(r).replace(SITE, ''));
    if (!signal) throw new TypeError('Failed to fetch');
    const f = site[key(r).replace(SITE, '').split('#')[0] || 'index.html'];
    return new Response(f ? f.body : 'gone', { status: f ? f.status || 200 : 404 });
  };
  const cacheOf = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const s = stores.get(name);
    return {
      put: async (r, res) => { s.set(key(r), res); },
      match: async (r) => (s.has(key(r)) ? s.get(key(r)).clone() : undefined),
      addAll: async (list) => { const got = await Promise.all(list.map(get)); if (got.some((x) => !x.ok)) throw new TypeError('Request failed'); list.forEach((r, i) => s.set(key(r), got[i])); },
    };
  };
  const on = {};
  const ctx = {
    URL, Response, Promise, Set, console,
    setTimeout: (fn, ms) => setTimeout(fn, ms / 100), // the 5 second wait, shortened
    fetch: get,
    caches: {
      open: async (n) => cacheOf(n),
      keys: async () => [...stores.keys()],
      delete: async (n) => stores.delete(n),
      match: async (r) => { for (const n of stores.keys()) { const hit = await cacheOf(n).match(r); if (hit) return hit; } return undefined; },
    },
    self: { location: new URL(`${SITE}sw.js`), addEventListener: (t, f) => { on[t] = f; }, skipWaiting: () => { seen.skipped += 1; }, clients: { claim: async () => {} } },
  };
  vm.runInNewContext(fs.readFileSync('public/sw.js', 'utf8'), ctx);
  const life = (t) => { let p; on[t]({ waitUntil: (x) => { p = x; } }); return p; };
  const ask = (path, more = {}) => {
    let p = null;
    on.fetch({ request: { method: 'GET', url: SITE + path, mode: 'no-cors', cache: 'default', ...more }, respondWith: (x) => { p = x; } });
    return p;
  };
  return { site, stores, seen, life, ask, open: () => ask('index.html', { mode: 'navigate' }), signal: (on2) => { signal = on2; } };
}
const release = (w, v) => {
  for (const k of Object.keys(w.site)) delete w.site[k];
  Object.assign(w.site, {
    'index.html': { body: `<script type="module" crossorigin src="./index-${v}.js"></script><link rel="stylesheet" crossorigin href="./index-${v}.css">` },
    [`index-${v}.js`]: { body: `js ${v}` }, [`index-${v}.css`]: { body: '@font-face{src:url(./inter.woff2) format("woff2")}' }, 'inter.woff2': { body: 'font' },
    'manifest.webmanifest': { body: '{}' }, 'apple-touch-icon.png': { body: 'png' }, 'logo.svg': { body: 'svg' },
  });
};
const text = async (p) => (await p).text();

describe('the copy of the app on the device', () => {
  it('opens with no signal after the very first open: page, script, styles and font are all stored', async () => {
    const w = worker();
    release(w, 'a');
    await w.life('install');
    expect(w.seen.skipped).toBe(1);
    await w.life('activate');
    w.signal(false);
    expect(await text(w.open())).toContain('index-a.js');
    expect(await text(w.ask('index-a.js'))).toBe('js a');
    expect(await text(w.ask('index-a.css'))).toContain('font-face');
    expect(await text(w.ask('inter.woff2'))).toBe('font');
  });

  it('a version with a file missing does not take over', async () => {
    const w = worker();
    release(w, 'b');
    delete w.site['index-b.js'];
    await expect(w.life('install')).rejects.toThrow();
    expect(w.seen.skipped).toBe(0);
    expect([...w.stores.values()].some((s) => s.has(`${SITE}index.html`))).toBe(false);
  });

  it("removes only its own older versions, not another app's copy on the same address", async () => {
    const w = worker();
    w.stores.set('fabric-master-v1', new Map());
    w.stores.set('tfo-planner-v3', new Map());
    release(w, 'a');
    await w.life('install');
    await w.life('activate');
    expect([...w.stores.keys()].filter((k) => k !== 'tfo-planner-v3')).toHaveLength(1);
    expect(w.stores.has('tfo-planner-v3')).toBe(true);
    expect(w.stores.has('fabric-master-v1')).toBe(false);
  });

  it("the site's page is used with a signal; an error page or no answer gives the stored one, and neither is kept", async () => {
    const w = worker();
    release(w, 'a');
    await w.life('install');
    release(w, 'b');
    expect(await text(w.open())).toContain('index-b.js');
    w.site['index.html'] = { body: 'Server error', status: 503 };
    expect(await text(w.open())).toContain('index-a.js');
    w.signal(false);
    expect(await text(w.open())).toContain('index-a.js');
  });

  it('leaves the "is a newer version out?" check and the video to the site', () => {
    const w = worker();
    expect(w.ask('index.html', { cache: 'no-store' })).toBeNull();
    expect(w.ask('video/guide.mp4')).toBeNull();
  });
});

// ---------- a release while the app is open ----------
describe('a part of the app that is no longer on the site', () => {
  const page = (js) => { globalThis.fetch = vi.fn(async () => ({ ok: true, text: async () => `<script src="./${js}"></script>` })); };
  let tag;
  beforeEach(() => { localStorage.clear(); tag = document.createElement('script'); tag.type = 'text/plain'; tag.src = 'https://site.example/index-old.js'; document.head.append(tag); });
  afterEach(() => { tag.remove(); });

  it('opens the new version by itself, once a minute at most', async () => {
    const reload = vi.fn();
    page('index-old.js');
    expect(await newerVersionOut()).toBe(false);
    expect(await openNewVersion(reload)).toBe(false);
    page('index-new.js');
    expect(await openNewVersion(reload)).toBe(true);
    expect(await openNewVersion(reload)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does nothing with no signal, and every part says it in plain words', async () => {
    globalThis.fetch = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    expect(await openNewVersion(vi.fn())).toBe(false);
    watchMissingParts();
    const e = Object.assign(new Event('vite:preloadError'), { payload: new Error('Failed to fetch dynamically imported module: https://site.example/xlsx-1.js') });
    window.dispatchEvent(e);
    expect(e.payload.message).toBe(missingPartText());
    expect(e.payload.message).toMatch(/close it and open it again/);
  });
});

// ---------- Settings and the video ----------
const sheet = () => localStorage.setItem('fm.settings.v1', JSON.stringify({ mode: 'sheet', url: 'https://script.example/exec', key: 'k' }));
async function open(hash) {
  window.location.hash = hash;
  await new Promise((r) => setTimeout(r, 20));
  render(<App />);
}

describe('Settings and the Chatbot when the Sheet does not answer', () => {
  beforeAll(() => { window.scrollTo = () => {}; });
  beforeEach(() => { cleanup(); localStorage.clear(); });

  it('Reload and Save and reload say what went wrong, and the script is not called old', async () => {
    globalThis.fetch = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    sheet();
    await open('#/fabrics'); // the app reads its settings when it starts
    await waitFor(() => expect(getState().settings.mode).toBe('sheet'));
    window.location.hash = '#/settings';
    await screen.findByText('Shown once the Sheet has loaded');
    expect(screen.queryByText(/Needs backend/)).toBeNull();
    fireEvent.click(await screen.findByText('Reload from the Sheet'));
    await waitFor(() => expect(document.querySelector('.toast.error')).toBeTruthy());
    expect(document.querySelector('.toast').textContent).toMatch(/No connection/);
    expect(screen.queryByText('Reloaded')).toBeNull();
    fireEvent.input(screen.getByLabelText('API key'), { target: { value: 'k2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and reload data' }));
    await waitFor(() => expect(getState().settings.key).toBe('k2'));
    await waitFor(() => expect(getState().status.error).toBeTruthy());
    await screen.findByRole('button', { name: 'Saved' });
    expect(screen.queryByText('Using your Google Sheet')).toBeNull();
    window.location.hash = '#/chat';
    await waitFor(() => expect(document.querySelector('.main').textContent).toMatch(/The Chatbot could not open|No copy on this device yet/), { timeout: 4000 });
    expect(screen.queryByText(/Update the script/)).toBeNull();
  });
});

describe('Recent changes', () => {
  const log = (names) => { globalThis.fetch = vi.fn(async (_u, init) => { const a = JSON.parse(init.body).action; return { json: async () => (a === 'log' ? { ok: true, entries: names.map((who, i) => ({ when: `2026-12-2${i} 10:00:00`, who, action: 'changed', type: 'Yarn', item: `Yarn ${i}`, ref: '', details: 'new rate ₹132 from 2026-10-01' })) } : a === 'version' ? { ok: true, version: '1' } : { ok: true, tables: {}, meta: { backend: 17 } }) }; }); };
  beforeEach(() => { cleanup(); localStorage.clear(); sheet(); });
  it('long names pick from a drop-down, not from buttons cut to a letter; dates are in words', async () => {
    log(['Rameshbhai Weaving Master', 'Production Planning Desk', 'Divyam']);
    await open('#/changes');
    const pick = await screen.findByLabelText('Show changes by');
    expect(pick.tagName).toBe('SELECT');
    expect(screen.getAllByText('new rate ₹132 from 1 Oct 2026')).toHaveLength(3);
    fireEvent.change(pick, { target: { value: 'Divyam' } });
    await waitFor(() => expect(screen.getAllByText('new rate ₹132 from 1 Oct 2026')).toHaveLength(1));
  });
  it('opened straight at Recent changes (a refresh): the list is there, not "No changes yet"', async () => {
    log(['Divyam']);
    vi.resetModules(); // the app started again, with its settings already on the device
    const fresh = await import('./app.jsx');
    window.location.hash = '#/changes';
    await new Promise((r) => setTimeout(r, 20));
    render(<fresh.App />);
    await screen.findByText('Divyam changed Yarn 0');
    expect(screen.queryByText('No changes yet')).toBeNull();
  });
  it('two short names stay on buttons', async () => {
    log(['Divyam', 'Ishaan']);
    await open('#/changes');
    expect(await screen.findByRole('button', { name: 'Ishaan' })).toBeTruthy();
    expect(document.querySelector('.main select')).toBeNull();
  });
});

it('a chapter tapped on the phone brings the video back into view', async () => {
  cleanup();
  localStorage.clear();
  const real = window.matchMedia;
  window.matchMedia = (q) => ({ matches: /max-width/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  HTMLMediaElement.prototype.play = async () => {};
  try {
    await open('#/video');
    const list = await screen.findByText(CHAPTERS[5].title);
    const body = document.querySelector('.main > .body');
    body.scrollTop = 500;
    body.scrollTo = (a) => { body.scrollTop = typeof a === 'object' ? a.top : a; };
    fireEvent.click(list.closest('button'));
    expect(body.scrollTop).toBe(0);
    expect(document.querySelector('video').currentTime).toBe(CHAPTERS[5].t);
  } finally {
    window.matchMedia = real;
  }
});
