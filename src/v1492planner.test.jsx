// 1.49.2, the Planner, the photo import and the shared files: bugs found testing every screen after the redesign.
import { describe, it, expect, beforeEach, beforeAll, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/preact';
import { App } from './app.jsx';
import { sampleTables } from './sampleData.js';
import { buildIndex } from './calc.js';
import { emptyPlan, qualityIndex } from './planner.js';
import { fitText, preloadExports } from './export/exports.js';
import { SheetImport } from './screens/sheetImport.jsx';
import { refresh, resetDemo } from './store.js';
import { local } from './storage.js';

const { reading } = vi.hoisted(() => ({ reading: { parsed: null } }));
vi.mock('./sheetImport/engine.js', () => ({
  readSheetPhoto: async () => ({ parsed: reading.parsed, pixels: null }),
  stopEngine: async () => {},
}));

const css = readFileSync('src/styles.css', 'utf8');
// the declarations of one selector, wherever it stands in a list of selectors
const rule = (sel) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, s]) => s.replace(/\/\*[\s\S]*?\*\//g, '').split(',').some((x) => x.trim() === sel)).map(([, , d]) => d).join(' ');

const plan = { unitId: 'u_2', looms: [{ fabricId: 'f_crepe', groupId: 'lg1', looms: '12' }, { fabricId: 'f_moss', groupId: 'lg2', looms: '20' }], sides: [], receipts: [], settings: {}, soldAs: {}, reeds: {} };
async function openPlanner(p = plan, part = 'looms', edit) {
  if (edit) {
    const t = sampleTables();
    edit(t);
    localStorage.setItem('fm.demo.v1', JSON.stringify(t));
    await refresh();
  }
  local.set('fm.planner.v1', { unitId: 'u_2', part, showMoney: true, drafts: { u_2: { plan: p, planId: null, name: '', date: '', savedSig: '' } } });
  window.location.hash = '#/planner';
  await new Promise((r) => setTimeout(r, 20));
  render(<App />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  await screen.findByRole('heading', { name: 'Planner' });
}
const body = () => document.querySelector('.main > .body');

beforeAll(() => {
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
});
beforeEach(async () => {
  cleanup();
  localStorage.clear();
  await resetDemo();
});
afterEach(() => vi.restoreAllMocks());

describe('the Planner keeps its place', () => {
  // jsdom has no layout: a row sits 40 px lower for every thing to fix above it
  const layout = () => vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
    const top = this.closest('.lr') ? 300 + 40 * document.querySelectorAll('.fixes > div').length - body().scrollTop : 0;
    return { top, bottom: top + 44, left: 0, right: 0, width: 0, height: 44, x: 0, y: top };
  });

  it('the control just tapped stays put when the list of things to fix above it grows', async () => {
    await openPlanner();
    layout();
    const more = screen.getByRole('button', { name: /^Looms Poly Crepe.*one more$/ }), n = () => document.querySelectorAll('.fixes > div').length;
    const before = n(), top = more.getBoundingClientRect().top;
    for (let i = 0; i < 40 && n() === before; i++) { // past the looms of the group: one more thing to fix
      fireEvent.click(more);
      await waitFor(() => expect(screen.getByLabelText(/^Looms Poly Crepe/, { selector: 'input' }).value).toBe(String(13 + i)));
    }
    expect(n()).toBeGreaterThan(before);
    expect(body().scrollTop).toBe(40 * (n() - before));
    expect(more.getBoundingClientRect().top).toBe(top);
  });

  it('a figure typed in a row holds it too; a tap outside the rows moves nothing', async () => {
    await openPlanner();
    layout();
    const box = screen.getByLabelText(/^Looms Poly Crepe/, { selector: 'input' }), top = box.getBoundingClientRect().top;
    fireEvent.input(box, { target: { value: '99' } });
    await waitFor(() => expect(screen.getByText(/99 looms planned/)).toBeTruthy());
    expect(box.getBoundingClientRect().top).toBe(top);
    const y = body().scrollTop;
    fireEvent.click(screen.getByRole('button', { name: '₹ shown' }));
    await screen.findByRole('button', { name: '₹ hidden' });
    expect(body().scrollTop).toBe(y);
  });

  it('the browser does not also move the page: its own scroll anchoring is off here', () => {
    expect(rule('.planner > .body')).toMatch(/overflow-anchor: none/);
  });

  it('laptop cards sit in a grid, so none changes column when another grows', () => {
    expect(rule('.wide .pgrid')).toMatch(/display: grid/);
    expect(rule('.wide .pgrid')).not.toMatch(/columns: 2;/);
  });
});

describe('things to fix: the button goes there, also when its part is already open', () => {
  const at = () => vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
    const top = this.id ? 700 : 0;
    return { top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: top };
  });
  const tap = (text, name) => fireEvent.click([...document.querySelectorAll('.fixes button')].find((b) => b.textContent === name && b.closest('div').textContent.includes(text)));

  it('too many looms: Show scrolls to that loom group', async () => {
    await openPlanner({ ...plan, looms: [{ fabricId: 'f_crepe', groupId: 'lg1', looms: '99' }] });
    at();
    expect(document.getElementById('box-group-lg1')).toBeTruthy();
    tap('99 looms planned', 'Show');
    await waitFor(() => expect(body().scrollTop).toBe(636));
  });

  it('a TPM yarn short: TFO opens the balance and scrolls to it, from the TFO part too', async () => {
    await openPlanner(plan, 'tfo');
    at();
    tap('short by', 'TFO');
    await waitFor(() => expect(body().scrollTop).toBe(636));
    expect(document.getElementById('box-balance').textContent).toMatch(/TPM yarn, kg a day/);
  });

  it('looms with no reed: Show opens the first such row', async () => {
    await openPlanner(plan, 'yarn', (t) => {
      t.Fabrics.find((f) => f.id === 'f_moss').reed = '';
      t.FabricReeds = (t.FabricReeds || []).filter((r) => r.fabric_id !== 'f_moss');
    });
    at();
    tap('with no reed', 'Show');
    await waitFor(() => expect(document.querySelector('.lr.open')?.textContent).toMatch(/Moss Crepe[\s\S]*Set reed/));
    await waitFor(() => expect(body().scrollTop).toBe(636));
  });
});

describe('small phone faults of the redesign', () => {
  it('while typing, the part tabs do not cover the row being typed in', () => {
    expect(rule('.typing .ptabs')).toMatch(/position: static/);
  });
  it('All figures: tiles in one row line up, and a plain note is not amber', () => {
    expect(rule('.answer .pm > div')).toMatch(/justify-content: flex-start/);
    expect(rule('.pm small.soft')).toBe(rule('.pf small.soft'));
  });
  it('a long plan name leaves room for its figures', () => {
    expect(rule('.plan-item-figs')).toMatch(/flex: none/);
    expect(rule('.plan-item-top > :first-child')).toMatch(/min-width: 0/);
  });
  it('the import\'s bottom strip reaches the pop-up\'s edges: it undoes the pop-up\'s own padding exactly', () => {
    const [, side, bottom] = /padding: 4px (\d+)px (\d+)px/.exec(rule('.sheet-body'));
    expect(rule('.imp-foot')).toContain(`bottom: -${bottom}px`);
    expect(rule('.imp-foot')).toContain(`margin: 16px -${side}px -${bottom}px`);
    expect(rule('.imp-foot .btn')).toMatch(/flex: none/);
    expect(rule('.imp-check input')).toMatch(/flex: none/);
  });
});

describe('photo import', () => {
  it('Type takes the cursor to its box, for the RPM and the reed', async () => {
    const row = { kind: 'quality', name: 'MOSS CREPE-60', nameConf: 95, planning: 10, planningConf: 95, current: 700, currentConf: 95, target: null, targetConf: null, reed: { count: 96, epd: '' }, reedRaw: '96', reedConf: 95, rect: { name: null, planning: null, current: null, target: null, reed: null } };
    reading.parsed = { sections: [{ width: 280, total: null, rows: [row] }], problems: [], grandTotal: null };
    const idx = buildIndex(sampleTables());
    render(<SheetImport open onClose={() => {}} idx={idx} unitId="u_2" list={qualityIndex(idx).list} plan={emptyPlan('u_2')} onApply={() => {}} />);
    fireEvent.change(screen.getByLabelText('Planning sheet photo'), { target: { files: [new File(['x'], 's.png', { type: 'image/png' })] } });
    await screen.findByText('Check the import');
    fireEvent.click(screen.getByRole('button', { name: 'Type' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('RPM MOSS CREPE-60')));
    fireEvent.click(screen.getByRole('button', { name: 'Reed Type' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Reed count MOSS CREPE-60')));
  });
});

describe('shared PDFs: a long name', () => {
  it('fitText: one line while it fits, then smaller, then at most two lines', async () => {
    const { jsPDF } = await preloadExports();
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const w = 125, sizes = [19, 17, 15, 13, 11];
    const size = () => Math.round(doc.getFontSize());
    expect(fitText(doc, 'Moss Crepe 60', w, sizes)).toEqual(['Moss Crepe 60']);
    expect(size()).toBe(19);
    const long = 'Gajji Silk Embroidered Jacquard Butta Border Special 61';
    expect(fitText(doc, long, w, sizes)).toEqual([long]);
    expect(size()).toBeLessThan(19);
    expect(doc.getTextWidth(long)).toBeLessThanOrEqual(w);
    const two = fitText(doc, `${long} ${long}`, w, sizes);
    expect(two).toHaveLength(2);
    expect(two.join(' ')).toBe(`${long} ${long}`);
    const cut = fitText(doc, `${long} ${long} ${long} ${long}`, w, sizes);
    expect(cut).toHaveLength(2);
    expect(cut[1].endsWith('…')).toBe(true);
    expect(cut.every((l) => doc.getTextWidth(l) <= w + 0.01)).toBe(true);
  });
});
