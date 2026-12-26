// 1.49.2: faults found in the full check of the new screens (shared parts: router, page frame, pop-ups, boxes, keyboard).
import { describe, it, expect, beforeEach, beforeAll, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/preact';
import { useState } from 'preact/hooks';
import { readFileSync } from 'node:fs';
import { App } from './app.jsx';
import { NavBar, Page, SearchPicker, Sheet } from './ui.jsx';
import { Stepper } from './parts.jsx';
import { go } from './router.js';
import { resetDemo } from './store.js';
import { resetListState } from './listState.js';
import { openFix } from './screens/fixSheets.jsx';

const css = readFileSync('src/styles.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
// every declaration block of one selector, joined
const rule = (sel) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(',').some((s) => s.trim() === sel)).map((m) => m[2]).join(';');

beforeAll(() => {
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
});
beforeEach(async () => {
  cleanup();
  openFix(null);
  localStorage.clear();
  resetListState();
  await resetDemo();
});
const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const body = () => document.querySelector('.main > .body');

describe('a page opens at its top', () => {
  it('also when it was left part-way down before; Back still returns to the same place', async () => {
    window.location.hash = '#/fabrics';
    await tick();
    render(<App />);
    await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
    go('/fabric/f_moss');
    await waitFor(() => expect(screen.getAllByText('Moss Crepe 60').length).toBeGreaterThan(0));
    body().scrollTop = 500;
    go('/yarns'); // notes where the fabric was left
    await waitFor(() => expect(window.location.hash).toBe('#/yarns'));
    await tick();
    go('/fabric/f_moss');
    await waitFor(() => expect(document.querySelector('.hanger')).toBeTruthy());
    await tick();
    expect(body().scrollTop).toBe(0);
    // Back to a page left part-way down
    body().scrollTop = 320;
    go('/yarns');
    await waitFor(() => expect(document.querySelector('.hanger')).toBeNull());
    window.history.back();
    await waitFor(() => expect(document.querySelector('.hanger')).toBeTruthy());
    await waitFor(() => expect(body().scrollTop).toBe(320));
  });
});

describe('Page', () => {
  it('a part that appears above a box does not take the box away while he types', () => {
    function T() {
      const [on, setOn] = useState(false);
      return (
        <Page>
          <NavBar title="T" />
          {on ? <input aria-label="extra" /> : null}
          <input aria-label="box" onInput={() => setOn(true)} />
        </Page>
      );
    }
    render(<T />);
    const box = screen.getByLabelText('box');
    fireEvent.input(box, { target: { value: '12' } });
    expect(screen.getByLabelText('extra')).toBeTruthy();
    expect(screen.getByLabelText('box')).toBe(box);
    expect(box.value).toBe('12');
    expect(screen.getByLabelText('extra').value).toBe('');
  });
});

describe('the ₹ box with − and +', () => {
  const box = (value) => {
    cleanup();
    render(<Stepper label="rate" names={['a', 'b', 'c', 'd']} value={value} base={58} big={1} small={0.25} min={0} onSet={() => {}} onClear={() => {}} error="" />);
    return screen.getByLabelText('rate');
  };
  it('is as wide as the figure in it, so ₹1,000 and more is not cut', () => {
    const w = (el) => parseFloat(el.style.width || '5.4');
    expect(w(box(61))).toBe(5.4);
    for (const v of [123.75, 1000.25, 1234.75, 12345.75]) expect(w(box(v))).toBeGreaterThan(String(v).length);
  });
});

describe('styles that hold the screen together', () => {
  it('the Saving chip floats: a save never moves the screen', () => {
    expect(rule('.save-chip')).toMatch(/position:\s*absolute/);
  });
  it('a message never takes a tap meant for a button under it, except the one with a Share button', () => {
    expect(rule('.toast')).toMatch(/pointer-events:\s*none/);
    expect(rule('.toast.share')).toMatch(/pointer-events:\s*auto/);
  });
  it('over a pop-up a message shows at the top, clear of its buttons; back at the bottom once it is shut', async () => {
    expect(rule('.popup .shell > .toast')).toMatch(/top:/);
    const Pop = () => { const [on, setOn] = useState(true); return <Sheet open={on} title="T" onClose={() => setOn(false)}>x</Sheet>; };
    render(<Pop />);
    await waitFor(() => expect(document.documentElement.classList.contains('popup')).toBe(true));
    fireEvent.click(screen.getAllByLabelText('Close')[0]);
    await waitFor(() => expect(document.documentElement.classList.contains('popup')).toBe(false));
  });
  it('the Compare table styles stay off the number and date rows, which carry the same class name', () => {
    const loose = [...css.matchAll(/([^{}]+)\{/g)].flatMap((m) => m[1].split(',')).map((s) => s.trim()).filter((s) => /(^|\s)\.cmp(?![\w-])/.test(s));
    expect(loose).toEqual([]);
  });
  it('on the laptop a pop-up covers the whole window wherever it is drawn', () => {
    expect(rule('.wide .sheet-layer')).toMatch(/max-width:\s*none !important/);
    expect(rule('.wide .sheet-layer')).toMatch(/margin:\s*0 !important/);
  });
});

describe('typing on a phone', () => {
  const real = { mm: window.matchMedia, vv: window.visualViewport, h: window.innerHeight };
  afterEach(() => {
    window.matchMedia = real.mm;
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: real.vv });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: real.h });
    document.documentElement.className = '';
  });
  it("in Safari a pop-up's button comes back once the keyboard is measured and there is room for it", async () => {
    const vv = Object.assign(new EventTarget(), { height: 664, scale: 1, offsetTop: 0 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 664 }); // a 390 × 844 iPhone with Safari's bars
    window.matchMedia = (q) => ({ matches: /coarse/.test(q), media: q, addEventListener() {}, removeEventListener() {} });
    const { watchKeyboard } = await import('./keyboard.js');
    watchKeyboard();
    render(<div class="sheet"><div class="sheet-body"><input aria-label="n" inputmode="decimal" /></div><div class="sheet-foot" /></div>);
    const el = screen.getByLabelText('n'), root = document.documentElement;
    fireEvent.mouseDown(el);
    el.focus();
    expect(root.classList.contains('typing')).toBe(true);
    expect(root.classList.contains('tight')).toBe(true); // the careful guess, before the keyboard is up
    vv.height = 400;
    vv.dispatchEvent(new Event('resize'));
    expect(root.style.getPropertyValue('--kb')).toBe('264px');
    expect(root.classList.contains('tight')).toBe(false);
    // moving the page by hand while the keyboard is up does not pull it back to the box
    const pop = document.querySelector('.sheet-body');
    pop.scrollTop = 90;
    vv.dispatchEvent(new Event('scroll'));
    expect(pop.scrollTop).toBe(90);
    // a small phone keeps it hidden until Done
    vv.height = 300;
    vv.dispatchEvent(new Event('resize'));
    expect(root.classList.contains('tight')).toBe(true);
    el.blur();
    await waitFor(() => expect(root.classList.contains('typing')).toBe(false));
  });
  it('ends when the box is taken off the screen, which Safari does not tell: the bottom tabs come back', async () => {
    window.matchMedia = (q) => ({ matches: /coarse/.test(q), media: q, addEventListener() {}, removeEventListener() {} });
    const { watchKeyboard } = await import('./keyboard.js');
    watchKeyboard();
    const stop = (e) => e.stopImmediatePropagation();
    window.addEventListener('focusout', stop, true); // as Safari: not a word when the box goes
    try {
      const { unmount } = render(<><input aria-label="one" /><input aria-label="two" /></>);
      const root = document.documentElement, one = screen.getByLabelText('one'), two = screen.getByLabelText('two');
      fireEvent.mouseDown(one);
      one.focus();
      two.focus(); // from box to box: still typing
      await new Promise((r) => setTimeout(r, 700));
      expect(root.classList.contains('typing')).toBe(true);
      unmount();
      await waitFor(() => expect(root.classList.contains('typing')).toBe(false));
    } finally { window.removeEventListener('focusout', stop, true); }
  });
});

describe('a past sale rate', () => {
  it('writes a loss with the minus in front, as every other screen', async () => {
    const { PastRateSheet } = await import('./screens/saleRates.jsx');
    const { getIndex, init } = await import('./store.js');
    await init();
    const f = getIndex().fabricsById.f_moss;
    render(<PastRateSheet fabric={f} h={{ rate: 5, date: '2026-10-05', inUse: false, id: 'x' }} inUse={null} rfd={false} onClose={() => {}} />);
    const t = document.querySelector('.past-table').textContent;
    expect(t).toMatch(/−₹\d/);
    expect(t).not.toMatch(/₹-/);
  });
});

describe('things to fix, folded list', () => {
  it('stays as he left it when the count changes; until then it folds itself from 3 up', async () => {
    const { Fixes } = await import('./parts.jsx');
    const items = (n) => Array.from({ length: n }, (_, i) => ({ t: `thing ${i}` }));
    const { rerender } = render(<Fixes items={items(2)} fold />);
    const d = () => document.querySelector('details.fixes');
    expect(d().open).toBe(true);
    rerender(<Fixes items={items(4)} fold />);
    expect(d().open).toBe(false);
    fireEvent.click(d().querySelector('summary'));
    await waitFor(() => expect(d().open).toBe(true));
    rerender(<Fixes items={items(2)} fold />);
    rerender(<Fixes items={items(5)} fold />);
    expect(d().open).toBe(true);
  });
});

describe('the yarn and fabric picker', () => {
  it('is ready to type in each time it opens on a laptop', async () => {
    render(<SearchPicker label="Warp yarn" value="" onChange={() => {}} options={[{ value: 'a', label: '30s Poly' }]} placeholder="Choose" searchHint="Search yarns" />);
    for (let i = 0; i < 2; i++) {
      fireEvent.click(screen.getByRole('button', { name: 'Warp yarn' }));
      const box = await screen.findByLabelText('Search Warp yarn');
      await waitFor(() => expect(document.activeElement).toBe(box));
      fireEvent.click(screen.getByText('30s Poly'));
      await waitFor(() => expect(screen.queryByLabelText('Search Warp yarn')).toBeNull());
    }
  });
});
