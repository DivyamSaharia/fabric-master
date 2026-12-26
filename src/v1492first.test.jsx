// 1.49.2: the first open on a device, before anything has come from the Sheet. No screen may call the master empty or a
// fabric deleted while it is only not here yet.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/preact';

const real = globalThis.fetch;
async function openAt(hash, fetch) {
  vi.resetModules();
  globalThis.fetch = fetch;
  localStorage.clear();
  localStorage.setItem('fm.settings.v1', JSON.stringify({ mode: 'sheet', url: 'https://script.google.com/macros/s/x/exec', key: 'test' }));
  localStorage.setItem('fm.video.seen', '1');
  window.location.hash = hash;
  await new Promise((r) => setTimeout(r, 20));
  const { App } = await import('./app.jsx');
  render(<App />);
}
beforeEach(() => cleanup());
afterEach(() => { cleanup(); globalThis.fetch = real; });

const WRONG = /not found|No yarns yet|No units yet|has loom groups|Update the script|Add yarn|were checked/;
const PLACES = ['#/fabric/f1', '#/yarns', '#/yarn/y1', '#/yarns/review', '#/units', '#/unit/u1', '#/planner', '#/fabrics/compare', '#/fabric/new'];

describe('nothing from the Sheet yet', () => {
  it('while it loads, every screen says it is loading', async () => {
    for (const h of PLACES) {
      await openAt(h, () => new Promise(() => {}));
      await waitFor(() => expect(screen.getByText('Loading…')).toBeTruthy());
      expect(document.body.textContent, h).not.toMatch(WRONG);
      cleanup();
    }
  });
  it('with no signal, every screen says there is no copy here yet, with Retry', async () => {
    for (const h of PLACES) {
      await openAt(h, () => Promise.reject(new TypeError('Failed to fetch')));
      await waitFor(() => expect(screen.getByText('No copy on this device yet')).toBeTruthy());
      expect(screen.getByText('Retry')).toBeTruthy();
      expect(document.body.textContent, h).not.toMatch(WRONG);
      cleanup();
    }
  });
  it('Settings still opens, to put the address or key right', async () => {
    await openAt('#/settings', () => Promise.reject(new TypeError('Failed to fetch')));
    await waitFor(() => expect(screen.getByText('Your Google Sheet')).toBeTruthy());
  });
});
