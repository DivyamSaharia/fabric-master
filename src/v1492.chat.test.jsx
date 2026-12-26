// 1.49.2, Chatbot: a follow-up lands on the open card, the menu's two edits take a typed answer, a save whose reply was
// lost or that ended after he left the page closes its card, the tab's dot follows the draft, the editor link opens the
// right fabric.
import { describe, it, expect, beforeEach, beforeAll, vi } from 'vitest';

const net = { mode: 'ok', hold: null };
vi.mock('./api.js', async (orig) => {
  const m = await orig();
  return {
    ...m,
    demoBackend: () => {
      const b = m.demoBackend();
      const batch = b.batch.bind(b);
      b.batch = async (ops, extra) => {
        if (net.hold) await net.hold;
        const done = await batch(ops, extra);
        if (net.mode === 'lost') { net.mode = 'ok'; throw new Error('Changed on another device. Look again.'); } // the first try went in, the reply was lost, the retry is refused
        if (net.mode === 'cut') { net.mode = 'ok'; throw Object.assign(new Error('The Sheet did not answer.'), { code: 'timeout' }); } // it went in, no reply came
        return done;
      };
      return b;
    },
  };
});

import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/preact';
import { App } from './app.jsx';
import { getIndex, refresh, resetDemo } from './store.js';
import { answer, confirmOpen } from './testUtil.js';
import { blobs, local } from './storage.js';

beforeAll(() => { window.scrollTo = () => {}; });
beforeEach(async () => { cleanup(); localStorage.clear(); local.remove('fm.demo.ai.v1'); net.mode = 'ok'; net.hold = null; await blobs.remove('chat-state'); await resetDemo(); await refresh(); });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function open(hash) {
  window.location.hash = hash;
  await wait(20);
  render(<App />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  if (hash === '#/chat') { await screen.findByLabelText('Message'); await wait(60); }
}
function type(text) {
  fireEvent.input(screen.getByLabelText('Message'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
}
async function send(text) {
  type(text);
  await waitFor(() => expect(screen.queryByText('Reading…')).toBeNull());
}
// the menu is offered when the assistant is off and the words are no construction
async function menu(name) {
  local.set('fm.demo.ai.v1', { on: false });
  await open('#/chat');
  await send('hello');
  fireEvent.click(await screen.findByRole('button', { name }));
}
const card = () => [...document.querySelectorAll('.chat-card')].pop();
const tap = (name) => fireEvent.click(within(card()).getByRole('button', { name }));

describe('a follow-up while a Changes card is open', () => {
  it('replaces the value on the same card', async () => {
    await open('#/chat');
    await send('make Moss Crepe 60 pick 88');
    await screen.findByText('84 → 88');
    await send('make Moss Crepe 60 pick 90');
    await screen.findByText('84 → 90');
    expect(screen.queryByText(/no open draft/)).toBeNull();
    tap('Save');
    await screen.findByText('Saved changes to Moss Crepe 60');
    expect(getIndex().fabricsById.f_moss.ppi).toBe(90);
  });

  it('naming another fabric asks before the open card is dropped', async () => {
    await open('#/chat');
    await send('make Moss Crepe 60 pick 88');
    await screen.findByText('84 → 88');
    type('make PV Plain 60 pick 70');
    expect(await answer(false)).toBe('Drop the open draft?');
    await screen.findByText('Kept the open draft.');
    expect(within(card()).getByText('Changes to Moss Crepe 60')).toBeTruthy();
    type('make PV Plain 60 pick 70');
    await answer(true);
    await screen.findByText('Changes to PV Plain 60');
    expect(screen.queryByText('Changes to Moss Crepe 60')).toBeNull();
  });
});

describe('the menu', () => {
  it('Edit a fabric, pick it, type "pick 74": its Changes card', async () => {
    await menu('Edit a fabric');
    fireEvent.click(await screen.findByRole('button', { name: /Moss Crepe 60/ }));
    await screen.findByText('What to change on Moss Crepe 60?');
    await send('pick 74');
    await screen.findByText('84 → 74');
    expect(confirmOpen()).toBe(false);
  });

  it('Change a yarn rate, pick it: asks for the rate, and a typed one makes the card', async () => {
    await menu('Change a yarn rate');
    fireEvent.click(await screen.findByRole('button', { name: /30s Viscose/ }));
    await screen.findByText('New rate for 30s Viscose?');
    expect(card().textContent).toContain('It is ₹230 now.');
    await send('225 from 5 Dec');
    await screen.findByText('Yarn rate: 30s Viscose');
    tap('Save');
    await screen.findByText(/Saved: 30s Viscose ₹225 from 5 Dec/);
    expect(getIndex().ratesByYarn.y_vis30[0]).toMatchObject({ rate: 225 });
  });
});

describe('a save whose reply was lost', () => {
  it('an edit that went in closes its card', async () => {
    await open('#/chat');
    await send('make Moss Crepe 60 pick 88');
    await screen.findByText('84 → 88');
    net.mode = 'lost';
    tap('Save');
    await screen.findByText('Moss Crepe 60 has these changes');
    expect(document.querySelector('.chat-card')).toBeNull();
    expect(getIndex().fabricsById.f_moss.ppi).toBe(88);
  });

  it('an edit that went in with no reply at all is not offered again', async () => {
    await open('#/chat');
    await send('make Moss Crepe 60 pick 86');
    await screen.findByText('84 → 86');
    net.mode = 'cut';
    tap('Save');
    await screen.findByText('Saved changes to Moss Crepe 60');
    expect(document.querySelector('.chat-card')).toBeNull();
    expect(getIndex().fabricsById.f_moss.ppi).toBe(86);
  });

  it('a "+5" rate that went in is not offered again', async () => {
    await open('#/chat');
    await send('+5 on 30s Viscose');
    await screen.findByText('Yarn rate: 30s Viscose');
    net.mode = 'lost';
    tap('Save');
    await screen.findByText(/^Saved: 30s Viscose ₹235/);
    expect(document.querySelector('.chat-card')).toBeNull();
    expect(getIndex().ratesByYarn.y_vis30[0].rate).toBe(235);
  });
});

describe('leaving the page', () => {
  it('while a save is on its way: the card is closed when he comes back', async () => {
    await open('#/chat');
    await send('make Moss Crepe 60 pick 88');
    await screen.findByText('84 → 88');
    let letGo;
    net.hold = new Promise((r) => { letGo = r; });
    tap('Save');
    await wait(50);
    expect(within(card()).getByRole('button', { name: 'Discard' }).disabled).toBe(true); // it can't be thrown away half way
    window.location.hash = '#/fabrics';
    await waitFor(() => expect(screen.queryByLabelText('Message')).toBeNull());
    letGo();
    await waitFor(() => expect(getIndex().fabricsById.f_moss.ppi).toBe(88));
    await waitFor(() => expect(screen.queryByLabelText('A draft is open')).toBeNull());
    window.location.hash = '#/chat';
    await screen.findByText('Saved changes to Moss Crepe 60');
    expect(document.querySelector('.chat-card')).toBeNull();
    expect(local.get('fm.chat.draft.v1')).toBe(false);
  });

  it('the dot on the Chatbot tab comes and goes with the draft, with the page open', async () => {
    await open('#/chat');
    expect(screen.queryByLabelText('A draft is open')).toBeNull();
    await send('make Moss Crepe 60 pick 88');
    await screen.findByText('84 → 88');
    await screen.findByLabelText('A draft is open');
    tap('Discard');
    await waitFor(() => expect(screen.queryByLabelText('A draft is open')).toBeNull());
  });
});

it('Open in the full editor on an edit card opens that fabric, not a blank New fabric', async () => {
  await open('#/chat');
  await send('make Moss Crepe 60 pick 88');
  await screen.findByText('84 → 88');
  tap('Open in the full editor');
  await waitFor(() => expect(window.location.hash).toBe('#/fabric/f_moss/edit'));
});

it('the demo reads "+5% on" as a percentage', async () => {
  await open('#/chat');
  await send('+10% on 30s Viscose');
  await screen.findByText(/₹230 → ₹253/);
});
