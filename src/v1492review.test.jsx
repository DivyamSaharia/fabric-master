// 1.49.2: faults found by the independent reviews and on the iPhone Simulator.
import { describe, it, expect, beforeEach, beforeAll, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { useState } from 'preact/hooks';
import { readFileSync } from 'node:fs';
import { App } from './app.jsx';
import { Page, Sheet } from './ui.jsx';
import { askConfirm } from './confirm.js';
import { go, replace, useLeaveGuard } from './router.js';
import { commit, getIndex, getState, resetDemo } from './store.js';
import { resetListState } from './listState.js';
import { computeRows } from './screens/fabrics.jsx';
import { openFix } from './screens/fixSheets.jsx';

const css = readFileSync('src/styles.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
beforeAll(() => {
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
});
beforeEach(async () => {
  openFix(null);
  localStorage.clear();
  resetListState();
  await resetDemo();
});
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));
afterEach(async () => { cleanup(); await settle(80); });
async function open(hash) {
  window.location.hash = hash;
  await settle(20);
  render(<App />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
}
const type = (label, value) => fireEvent.input(screen.getByLabelText(label), { target: { value } });

describe('pop-ups on an iPhone: what scrolls is a layer of its own there', () => {
  it('every pop-up is drawn beside the page, never inside what scrolls, also one opened from a pop-up', async () => {
    await open('#/unit/u_2');
    fireEvent.click(screen.getByRole('button', { name: /Add speed/ }));
    await waitFor(() => expect(document.querySelectorAll('.sheet-layer')).toHaveLength(1));
    const shell = document.querySelector('.shell');
    expect(document.querySelector('.sheet-layer').parentElement).toBe(shell);
    askConfirm({ title: 'Sure?', yes: 'Yes' });
    await waitFor(() => expect(document.querySelectorAll('.sheet-layer')).toHaveLength(2));
    const layers = [...document.querySelectorAll('.sheet-layer')];
    expect(layers.every((l) => l.parentElement === shell)).toBe(true);
    expect(within(layers[1]).getByText('Sure?')).toBeTruthy(); // the later one is on top
    expect(css).not.toContain('-webkit-overflow-scrolling');
  });
  it('a box in it keeps its text while the page behind draws itself again, and it closes cleanly', async () => {
    let more;
    function T() {
      const [n, setN] = useState(0), [v, setV] = useState(''), [on, setOn] = useState(false);
      more = () => { setN((x) => x + 1); setOn(true); };
      return <div class="shell"><Page><p>{n}</p><Sheet open={on} title="T" onClose={() => setOn(false)}><input aria-label="in" value={v} onInput={(e) => setV(e.currentTarget.value)} /></Sheet></Page></div>;
    }
    render(<T />);
    more();
    const box = await screen.findByLabelText('in');
    fireEvent.input(box, { target: { value: '12' } });
    more();
    await settle();
    expect(screen.getByLabelText('in')).toBe(box);
    expect(box.value).toBe('12');
    fireEvent.click(document.querySelector('.close-btn'));
    await waitFor(() => expect(document.querySelector('.sheet-layer')).toBeNull());
    expect(document.documentElement.classList.contains('popup')).toBe(false);
  });
});

describe('typing on an iPhone', () => {
  const real = { mm: window.matchMedia, h: window.innerHeight };
  afterEach(() => {
    window.matchMedia = real.mm;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: real.h });
    document.documentElement.className = '';
  });
  it("a box's heading or label above it stays in view", async () => {
    window.matchMedia = (q) => ({ matches: /coarse/.test(q), media: q, addEventListener() {}, removeEventListener() {} });
    const { watchKeyboard } = await import('./keyboard.js');
    watchKeyboard();
    render(<div class="sheet-body"><h3>End use</h3><label class="box text"><input aria-label="End use" /></label><label class="box"><input aria-label="RS from" /></label></div>);
    const pop = document.querySelector('.sheet-body'), at = (el, top, bottom) => { el.getBoundingClientRect = () => ({ top, bottom, left: 0, right: 100, width: 100, height: bottom - top }); };
    at(pop, 100, 400); at(document.querySelector('h3'), 300, 320); at(document.querySelector('.box.text'), 328, 372); at(screen.getByLabelText('End use'), 328, 372); at(screen.getAllByRole('textbox')[1].parentElement, 380, 424); at(screen.getByLabelText('RS from'), 380, 424);
    pop.scrollTop = 0;
    fireEvent.mouseDown(screen.getByLabelText('End use'));
    expect(pop.scrollTop).toBe(328 - 100 - 36); // the heading, 28 px above the box, and 8 px of room
    pop.scrollTop = 0;
    fireEvent.mouseDown(screen.getByLabelText('RS from'));
    expect(pop.scrollTop).toBe(380 - 100 - 14);
  });
  it('from the letters to the shorter number keyboard: the page an iPhone leaves pushed down is put back', async () => {
    const was = window.visualViewport, scrolled = [];
    const vv = Object.assign(new EventTarget(), { height: 400, scale: 1, offsetTop: -26 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
    window.matchMedia = (q) => ({ matches: /coarse/.test(q), media: q, addEventListener() {}, removeEventListener() {} });
    const back = window.scrollTo;
    window.scrollTo = (x, y) => { scrolled.push(y); vv.offsetTop = 0; };
    try {
      const { watchKeyboard } = await import('./keyboard.js');
      watchKeyboard();
      render(<div class="body"><input aria-label="n" inputmode="decimal" /></div>);
      fireEvent.mouseDown(screen.getByLabelText('n'));
      screen.getByLabelText('n').focus();
      scrolled.length = 0;
      vv.offsetTop = -26;
      vv.dispatchEvent(new Event('resize'));
      expect(scrolled[0]).toBe(0);
      expect(document.documentElement.style.getPropertyValue('--pan')).toBe('0px');
    } finally { window.scrollTo = back; Object.defineProperty(window, 'visualViewport', { configurable: true, value: was }); }
  });
  it('the app puts the cursor in a box itself: the keyboard makes the page shorter, and typing starts without a tap', async () => {
    const was = window.visualViewport, scrolled = [], back = window.scrollTo;
    const vv = Object.assign(new EventTarget(), { height: 956, scale: 1, offsetTop: 0 });
    const page = (h) => { vv.height = h; Object.defineProperty(window, 'innerHeight', { configurable: true, value: h }); window.dispatchEvent(new Event('resize')); };
    const typing = () => document.documentElement.classList.contains('typing');
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
    window.matchMedia = (q) => ({ matches: /coarse/.test(q), media: q, addEventListener() {}, removeEventListener() {} });
    window.scrollTo = (x, y) => { scrolled.push(y); vv.offsetTop = 0; };
    try {
      page(956);
      const { watchKeyboard } = await import('./keyboard.js');
      watchKeyboard();
      render(<div class="body"><input aria-label="Looms" inputmode="numeric" /></div>);
      await settle(1600); // no tap on it before
      screen.getByLabelText('Looms').focus();
      await settle(300);
      expect(typing()).toBe(false); // a phone may keep its keyboard shut: the tabs stay
      vv.offsetTop = 98; // Safari slid the page up to show the box
      page(506);
      await settle(300);
      expect(typing()).toBe(true);
      expect(scrolled).toContain(0);
      expect(document.documentElement.style.getPropertyValue('--pan')).toBe('0px');
      expect(document.documentElement.style.getPropertyValue('--kb')).toBe('0px'); // the page is already short: nothing more is covered
      vv.dispatchEvent(new Event('resize'));
      expect(typing()).toBe(true);
      page(956);
      vv.dispatchEvent(new Event('resize'));
      expect(typing()).toBe(false); // closed without leaving the box
    } finally { window.scrollTo = back; Object.defineProperty(window, 'visualViewport', { configurable: true, value: was }); }
  });
  it('nothing leaves room for the home bar while the keyboard is over it', () => {
    expect(css).toMatch(/\.typing \{ --safe-bottom: 0px; \}/);
  });
});

describe('a save that ends after he has left the form', () => {
  function Form({ log }) {
    const [busy, setBusy] = useState(false);
    const allowLeave = useLeaveGuard(true, busy);
    return <button type="button" onClick={async () => { setBusy(true); await settle(150); log.push(allowLeave()); if (log[0]) replace('/yarns'); }}>Save it</button>;
  }
  const Holder = ({ log }) => { const [h, setH] = useState(location.hash); window.onhashchange = () => setH(location.hash); return <div class="shell">{h === '#/form' ? <Form log={log} /> : <p>elsewhere {h}</p>}<Ask /></div>; };
  const Ask = () => null;
  afterEach(() => { window.onhashchange = null; });
  it('does not call it unsaved, and leaves him where he went', async () => {
    const { ConfirmHost } = await import('./ui.jsx');
    const log = [];
    window.location.hash = '#/form';
    await settle();
    render(<><Holder log={log} /><ConfirmHost /></>);
    fireEvent.click(screen.getByText('Save it'));
    await settle(10);
    go('/units');
    await screen.findByText('Still saving');
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(window.location.hash).toBe('#/units'));
    await settle(200);
    expect(log).toEqual([false]);
    expect(window.location.hash).toBe('#/units');
  });
  it('the question goes away by itself when the save ends first', async () => {
    const { ConfirmHost } = await import('./ui.jsx');
    const log = [];
    window.location.hash = '#/form';
    await settle();
    render(<><Holder log={log} /><ConfirmHost /></>);
    fireEvent.click(screen.getByText('Save it'));
    await settle(10);
    go('/units');
    await screen.findByText('Still saving');
    await waitFor(() => expect(window.location.hash).toBe('#/yarns'));
    await waitFor(() => expect(screen.queryByText('Still saving')).toBeNull());
  });
});

describe('fabrics', () => {
  it('the list finds words in any order', () => {
    const names = (search) => computeRows(getIndex(), { search }).map((r) => r.fabric.name).sort();
    expect(names('60 moss')).toEqual(names('moss crepe'));
    expect(names('60 moss').length).toBeGreaterThan(0);
    expect(names('moss zzz')).toEqual([]);
  });
  it('Duplicate, a new name, Save: he lands on the copy', async () => {
    await open('#/fabric/f_moss');
    fireEvent.click(screen.getByText('Duplicate'));
    await waitFor(() => expect(window.location.hash).toMatch(/\/edit\?copy=1$/));
    await screen.findByLabelText('Quality name');
    type('Quality name', 'Zed Crepe');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(window.location.hash).toMatch(/^#\/fabric\/f_[^/]+$/));
    expect(window.location.hash).not.toBe('#/fabric/f_moss');
    expect(getIndex().fabricsById[window.location.hash.split('/')[2]].name).toMatch(/^Zed Crepe/);
  });
});

describe('an entry that was already odd never stops another edit', () => {
  it('two speeds of one yarn on one TFO type: each can still be changed', async () => {
    const idx = getIndex(), s = idx.speedsByUnit.u_2[0];
    await commit([{ op: 'upsert', table: 'TfoSpeeds', rows: [{ ...s, id: 'sp_twin', rpm: 15000 }] }]);
    await open('#/unit/u_2');
    fireEvent.click((await screen.findAllByRole('button', { name: /15,000/ }))[0]);
    await screen.findByText('Edit speed');
    fireEvent.input(document.querySelector('.sheet input'), { target: { value: '15500' } });
    fireEvent.click(within(document.querySelector('.sheet')).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(getIndex().speedsByUnit.u_2.find((x) => x.id === 'sp_twin').rpm).toBe(15500));
  });
  it('a yarn count that is not a number, left alone', async () => {
    const y = getIndex().yarnsById.y_fdy75;
    await commit([{ op: 'upsert', table: 'Yarns', rows: [{ ...y, count: 'n/a' }] }]);
    await open('#/yarn/y_fdy75/edit');
    type('Lustre', 'Semi dull');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(getIndex().yarnsById.y_fdy75.lustre).toBe('Semi dull'));
  });
});

describe('what is half typed', () => {
  it('a message in the Chatbot is still there after a look at another tab', async () => {
    await open('#/chat');
    fireEvent.input(await screen.findByLabelText('Message'), { target: { value: 'pick 74 on' } });
    go('/yarns');
    await waitFor(() => expect(screen.queryByLabelText('Message')).toBeNull());
    go('/chat');
    expect((await screen.findByLabelText('Message')).value).toBe('pick 74 on');
    fireEvent.input(screen.getByLabelText('Message'), { target: { value: '' } });
    await settle();
  });
});
