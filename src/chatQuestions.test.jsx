// Chatbot questions on the screen (1.44.0, build spec 3, 8.3, 8.4, 8.6) in demo mode: the history the AI is sent,
// I8 for answer cards, Try links, fixed replies, Show all and a drill-down, and nothing written by a question.
import { describe, it, expect, beforeEach, beforeAll, vi } from 'vitest';

const sent = [];
const writes = [];
const extra = { log: [], canned: {} };
vi.mock('./api.js', async (orig) => {
  const m = await orig();
  return {
    ...m,
    demoBackend: () => {
      const b = m.demoBackend();
      const ai = b.ai.bind(b);
      b.ai = async (p) => {
        sent.push(JSON.parse(JSON.stringify(p)));
        if (extra.canned[p.message]) return { proposal: m.demoProposal('weather') && { ...m.demoProposal('weather'), ...extra.canned[p.message] }, model: 'demo', left: 60 };
        return ai(p);
      };
      b.log = async () => extra.log;
      for (const k of ['batch', 'chatDelete', 'chatRestore', 'saveChatNames', 'saveSheetNames', 'uploadPhoto', 'deletePhoto', 'setAi', 'setReviewDays']) {
        const f = b[k];
        b[k] = async (...a) => { writes.push(k); return f.apply(b, a); };
      }
      return b;
    },
  };
});

import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/preact';
import { App } from './app.jsx';
import { buildIndex, fabricCalc, fmt } from './calc.js';
import { getState, resetDemo } from './store.js';
import { resetListState } from './listState.js';
import { blobs, local } from './storage.js';
import { checkProposal, emptyQuestion } from './chat/keys.js';
import { historyFor, questionLine } from './chat/questions/history.js';
import { tablesB, LOG } from './chat/questions/cards.b.fixture.js';
import { today } from './schema.js';

beforeAll(() => {
  window.scrollTo = () => {};
});
beforeEach(async () => {
  cleanup();
  localStorage.clear();
  await blobs.remove('chat-state');
  resetListState();
  await resetDemo();
  sent.length = 0;
  writes.length = 0;
  extra.log = [];
  extra.canned = {};
});

async function open(hash) {
  window.location.hash = hash;
  await new Promise((r) => setTimeout(r, 20)); // jsdom fires hashchange a moment later
  render(<App />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
}
async function send(text) {
  fireEvent.input(screen.getByLabelText('Message'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(screen.queryByText('Reading…')).toBeNull());
  await waitFor(() => expect(screen.queryByText('Reading the change log…')).toBeNull());
}
const cards = () => [...document.querySelectorAll('.q-card')];
const lastCard = () => cards().at(-1);
const storedCards = async () => ((await blobs.get('chat-state')) || { msgs: [] }).msgs.filter((m) => m.kind === 'answer').map((m) => m.card);
const cardStrings = (c) => [c.title, ...c.notes, c.footer, ...c.blocks.flatMap((b) => JSON.stringify(b).match(/"(?:[^"\\]|\\.)*"/g) || []).map((s) => JSON.parse(s))];

describe('history rule (3, 8.3)', () => {
  it('historyFor keeps typed messages and fixed say lines only, last 7, never a card', () => {
    const msgs = [
      { role: 'user', text: 'a' }, { role: 'assistant', kind: 'say', text: 'b' }, { role: 'assistant', kind: 'answer', card: { title: 'x' } },
      { role: 'assistant', kind: 'qsearch' }, { role: 'assistant', kind: 'info', text: 'i' }, { role: 'assistant', kind: 'say', text: 'with card', card: {} },
      ...Array.from({ length: 6 }, (_, k) => ({ role: 'user', text: `u${k}` })),
    ];
    const h = historyFor(msgs);
    expect(h).toHaveLength(7);
    expect(h[0]).toEqual({ role: 'assistant', text: 'b' });
    expect(h.every((x) => Object.keys(x).join() === 'role,text')).toBe(true);
  });
  it('the fixed line holds only the title and fabric or yarn names, never a unit, plan or ₹ amount', () => {
    expect(questionLine('U1', { unit: { name: 'Unit 2' } })).toBe('Unit settings');
    expect(questionLine('P2', { plan: { label: 'Max · 11 Dec' } })).toBe('Plan totals');
    expect(questionLine('F7', { fabrics: [{ name: 'Rate ₹45 Silk 50', base_name: 'Rate ₹45 Silk', reed_space_in: 50 }] })).toBe('What-if sale rate: Rate Silk 50');
  });
  it('after an F1 card, the next AI call ends its history with the fixed line and holds no card text', async () => {
    await open('#/chat');
    await send('realisation of Poly Crepe');
    await waitFor(() => expect(lastCard()).toBeTruthy());
    expect(within(lastCard()).getByText('Realisation · Poly Crepe 60 (RFD)')).toBeTruthy();
    await send('thanks');
    const h = sent.at(-1).history;
    expect(h.at(-1)).toEqual({ role: 'assistant', text: 'Realisation: Poly Crepe 60 (RFD)' });
    expect(h.some((x) => 'card' in x)).toBe(false);
    const strings = cardStrings((await storedCards())[0]).filter((s) => /\d/.test(s));
    for (const x of h) expect(strings).not.toContain(x.text);
    expect(sent.every((p) => p.questions === 1)).toBe(true);
  });
});

describe('I8 for answer cards (8.4)', () => {
  it('no rate, price or cost of the master, and no ₹ string of any card, reaches the AI', async () => {
    local.set('fm.demo.v1', tablesB());
    extra.canned['value of 20000 m of Moss Crepe 60'] = { action: 'question', question: { ...emptyQuestion(), type: 'O5', fabrics: ['Moss Crepe 60'], numbers: { ...emptyQuestion().numbers, metres: '20000' } } };
    await open('#/chat');
    const asks = ['realisation of Poly Crepe 60', 'profit of Poly Crepe 60', 'what if Poly Crepe 60 at ₹61.75', 'rm cost of Poly Crepe 60', 'rates of Poly Crepe 60', 'compare Poly Crepe 60 and Moss Crepe 60', 'top 5', 'value of 20000 m of Moss Crepe 60', '75D Polyester FDY rate', 'latest plan totals'];
    for (const a of asks) {
      const n = cards().length;
      await send(a);
      await waitFor(() => expect(cards().length, `${a}: ${document.querySelector('.chat-list').textContent.slice(-300)}`).toBe(n + 1));
    }
    await send('thanks');
    const stored = await storedCards();
    expect(stored.map((c) => c.type)).toEqual(['F1', 'F2', 'F7', 'F12', 'F14', 'C1', 'C3', 'O5', 'Y1', 'P2']);
    const json = JSON.stringify(sent);
    const rupee = stored.flatMap(cardStrings).filter((s) => s.includes('₹') && !s.includes('61.75'));
    expect(rupee.length).toBeGreaterThan(20);
    for (const s of rupee) expect(json, s).not.toContain(s);
    const t = tablesB();
    const idx = buildIndex(t, {}, {}, {});
    const nums = new Set();
    for (const r of t.YarnRates) nums.add(String(r.rate));
    for (const f of t.Fabrics) for (const k of ['price', 'processing_charge', 'transport_charge']) if (f[k] !== undefined && f[k] !== '') nums.add(String(f[k]));
    for (const u of t.Units) nums.add(String(u.cost_per_pick));
    for (const f of Object.values(idx.fabricsById)) {
      const c = fabricCalc(f, idx);
      if (c.rmCost !== null) nums.add(fmt.rs(c.rmCost).replace('₹', ''));
      if (c.realisationNetPerPick !== null) nums.add(fmt.pick(c.realisationNetPerPick).replace('₹', ''));
    }
    for (const v of nums) expect(json, v).not.toMatch(new RegExp(`[^0-9.]${v.replace(/[.]/g, '\\.')}[^0-9.]`));
    expect(sent.every((p) => p.draft === null)).toBe(true);
    expect(writes).toEqual([]);
  });
});

describe('Try links (6, 8.6)', () => {
  it('an F7 card writes nothing; its Try link opens the fabric page with the Try box filled; leaving clears it', async () => {
    await open('#/chat');
    await send('what if Poly Crepe 60 at ₹61.75');
    await waitFor(() => expect(lastCard()).toBeTruthy());
    expect(getState().tempPrices).toEqual({});
    fireEvent.click(within(lastCard()).getByRole('button', { name: 'Try ₹61.75 on the fabric page' }));
    await waitFor(() => expect(window.location.hash).toBe('#/fabric/f_crepe/costing'));
    await waitFor(() => expect(getState().tempPrices.f_crepe).toBe(61.75));
    expect((await screen.findByText(/^Trying Sale rate/)).textContent).toContain('₹61.75');
    expect(writes).toEqual([]);
    window.location.hash = '#/fabrics';
    await waitFor(() => expect(getState().tempPrices).toEqual({}));
  });
  it('an out-of-date try link changes nothing', async () => {
    await open('#/fabric/f_crepe?try=yarn&v=150&y=y_pv30');
    await screen.findByText('That try link is out of date.');
    await waitFor(() => expect(window.location.hash).toBe('#/fabric/f_crepe'));
    expect(getState().tempRates).toEqual({});
  });
});

describe('fixed replies and drill-downs', () => {
  it('mixed, off the menu (with the search box), left out, and chit-chat', async () => {
    await open('#/chat');
    await send('realisation of Poly Crepe and make pick 74');
    await screen.findByText('Send the question and the change as two messages.');
    await send('average rs of all fabrics');
    await screen.findByText("I can't answer that yet.");
    expect(screen.getByLabelText('Search the app')).toBeTruthy();
    await send('pending orders');
    await screen.findByText(/That is not in this app's data/);
    await send('weather');
    await screen.findByText("That isn't something the app holds. I can add, edit or delete fabrics and yarns, and answer questions about them.");
    expect(cards()).toHaveLength(0);
  });
  it('a sound-alike fabric asks Did you mean; picking one answers; nothing learned', async () => {
    await open('#/chat');
    await send('gsm of Mos Crepe 60');
    await screen.findByText('Which fabric do you mean by "Mos Crepe 60"?');
    fireEvent.click(screen.getByRole('button', { name: /Moss Crepe 60/ }));
    await waitFor(() => expect(lastCard()).toBeTruthy());
    expect(within(lastCard()).getByText('Weight and GSM · Moss Crepe 60')).toBeTruthy();
    expect(writes).toEqual([]);
  });
  it('Show all and a drill-down run in fixed code: no AI call, no write', async () => {
    const items = Array.from({ length: 14 }, (_, k) => ({ label: `Row ${k + 1}` }));
    const card = { v: 1, type: 'H6', title: 'Master data health', money: false, blocks: [{ kind: 'list', items: [{ label: 'Construction of Moss Crepe', value: '1', ask: { type: 'F15', slots: { fabrics: ['Moss Crepe 60'] } } }, ...items], total: 15, cap: 10 }], notes: [], links: [], tries: [], footer: 'Master as of the copy on this device', at: '2026-12-12T00:00:00Z' };
    await blobs.set('chat-state', { msgs: [{ id: 'm1', role: 'assistant', kind: 'answer', card }], draft: null, qdraft: null, queue: [], picture: null });
    await open('#/chat');
    await waitFor(() => expect(lastCard()).toBeTruthy());
    expect(within(lastCard()).queryByText('Row 14')).toBeNull();
    fireEvent.click(within(lastCard()).getByRole('button', { name: 'Show all 15' }));
    expect(within(lastCard()).getByText('Row 14')).toBeTruthy();
    fireEvent.click(within(lastCard()).getByText('Construction of Moss Crepe'));
    await waitFor(() => expect(cards()).toHaveLength(2));
    expect(within(lastCard()).getByText('Construction · Moss Crepe 60')).toBeTruthy();
    expect(sent).toEqual([]);
    expect(writes).toEqual([]);
  });
  it('H2 with a person matches a name from the fetched change log', async () => {
    extra.log = LOG.map((e) => ({ ...e, when: e.when.replace('2026-12-12', today()) }));
    extra.canned['what did Ishaan change today'] = checkProposal({ action: 'question', question: { type: 'H2', person: 'Ishaan', period: 'today' } }).proposal;
    await open('#/chat');
    await send('what did Ishaan change today');
    await waitFor(() => expect(lastCard()).toBeTruthy());
    expect(lastCard().textContent).not.toMatch(/No changes by/);
    expect(lastCard().textContent).not.toMatch(/gave access|Review days/);
    expect(writes).toEqual([]);
  });
  it('a what-if read as an edit asks first: See what happens gives the F7 card, Change it the Changes card; nothing written', async () => {
    extra.canned['Poly Crepe 60 at ₹62'] = checkProposal({ action: 'draft', changes: [{ item: 'Poly Crepe 60', field: 'price', how: 'set', value: '₹62', side: '' }] }).proposal;
    await open('#/chat');
    await send('Poly Crepe 60 at ₹62');
    await screen.findByText('Change Poly Crepe 60 (RFD), or see what happens?');
    fireEvent.click(screen.getByRole('button', { name: /See what happens/ }));
    await waitFor(() => expect(lastCard()).toBeTruthy());
    expect(within(lastCard()).getByText('What-if sale rate · Poly Crepe 60 (RFD)')).toBeTruthy();
    expect(getState().tempPrices).toEqual({});
    await send('Poly Crepe 60 at ₹62');
    await waitFor(() => expect(screen.getAllByRole('button', { name: /Change it/ }).length).toBe(1));
    fireEvent.click(screen.getByRole('button', { name: /Change it/ }));
    await screen.findByText('Changes to Poly Crepe 60 (RFD)');
    expect(writes).toEqual([]);
    expect(sent.length).toBe(2);
  });
});
