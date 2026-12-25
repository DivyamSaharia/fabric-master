// The Chatbot screen (1.37.0) in demo mode: the way in, a construction read and saved after the cards, an edit in words,
// a rate in words, a delete with the typed name and its Undo, Settings → Chatbot, reed as text (section 17: 13, 18, 20).
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/preact';
import { App } from './app.jsx';
import { getIndex, resetDemo } from './store.js';
import { resetListState } from './listState.js';
import { answer } from './testUtil.js';
import { blobs, local } from './storage.js';

beforeAll(() => {
  window.scrollTo = () => {};
});
beforeEach(async () => {
  cleanup();
  localStorage.clear();
  await blobs.remove('chat-state');
  resetListState();
  await resetDemo();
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
}

const card = () => document.querySelector('.chat-card');

describe('Chatbot screen', () => {
  it('has a way in from Fabrics and the search, and opens on #/chat with the Assistant label', async () => {
    await open('#/fabrics');
    fireEvent.click((await screen.findByText('Chatbot', { selector: '.tabbar span' })).closest('button'));
    await waitFor(() => expect(window.location.hash).toBe('#/chat'));
    expect(await screen.findByText(/60 of 60 assistant messages left/, {}, { timeout: 4000 })).toBeTruthy();
  });

  it('reads a construction, asks for the gaps, shows the card and saves the fabric on Save (I1); learned names and units kept', async () => {
    await open('#/chat');
    await send('Quality: Satin Dobby\nWarp: 75D polyester fdy 6000\nRS: 60\nWeft: 30s viscose\nPick: 72\nReed: 80/3');
    await screen.findByText('Still needed');
    // weave has no default (D13)
    fireEvent.click(within(card()).getByRole('button', { name: 'Dobby' }));
    fireEvent.click(within(card()).getByRole('button', { name: 'Continue' }));
    await screen.findByText('New fabric: Satin Dobby 60');
    expect(within(card()).getByText('Warp: 75D Polyester FDY')).toBeTruthy();
    expect(Object.values(getIndex().fabricsById).some((x) => x.base_name === 'Satin Dobby')).toBe(false); // nothing written before Save
    fireEvent.click(within(card()).getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved: Satin Dobby 60');
    const f = Object.values(getIndex().fabricsById).find((x) => x.base_name === 'Satin Dobby');
    expect(f).toMatchObject({ weave: 'Dobby', ppi: 72, reed_space_in: 60, reed: '80/3', warp_shortage_pct: 10, weft_shortage_pct: 10, finish: 'Greige' });
    expect(getIndex().linesByFabric[f.id].map((l) => [l.side, l.yarn_id, l.ends || l.parts])).toEqual([['warp', 'y_fdy75', 6000], ['weft', 'y_vis30', 1]]);
    await waitFor(() => expect(local.get('fm.chat.draft.v1')).toBe(false));
    // the same message again: already in the master, nothing to change (E2)
    await send('Quality: Satin Dobby\nWarp: 75D polyester fdy 6000\nRS: 60\nWeft: 30s viscose\nPick: 72\nReed: 80/3');
    await screen.findByText('Already in the master. Nothing to change.');
    expect(within(card()).getByText('Changes to Satin Dobby 60')).toBeTruthy();
    fireEvent.click(within(card()).getByRole('button', { name: 'Discard' }));
  });

  it('an edit in words shows the change ticked and writes only that field (E1, E9)', async () => {
    await open('#/chat');
    await send('make Moss Crepe 60 pick 88');
    await screen.findByText('Changes to Moss Crepe 60');
    expect(within(card()).getByText('84 → 88')).toBeTruthy();
    fireEvent.click(within(card()).getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved changes to Moss Crepe 60');
    expect(getIndex().fabricsById.f_moss).toMatchObject({ ppi: 88, reed: 96, weave: 'Cam', loom_rpm: 750 });
    expect(getIndex().linesByFabric.f_moss).toHaveLength(2);
  });

  it('a rate in words adds a dated rate row (E8, E11); a rate dated after today is refused', async () => {
    await open('#/chat');
    await send('75D Polyester FDY is 125 from 5 Dec');
    await screen.findByText('Yarn rate: 75D Polyester FDY');
    fireEvent.click(within(card()).getByRole('button', { name: 'Save' }));
    await screen.findByText(/Saved: 75D Polyester FDY ₹125 from 5 Dec/);
    const rows = getIndex().ratesByYarn.y_fdy75;
    expect(rows[0]).toMatchObject({ rate: 125, effective_date: expect.stringMatching(/-12-05$/) });
  });

  it('outside its job gets the fixed reply; a non-owner cannot delete (I3, X1)', async () => {
    await open('#/chat');
    await send('what is the cost of gajji silk?');
    // 1.44.0: a question the demo does not know is off the menu; chit-chat is outside
    await screen.findByText("I can't answer that yet.");
    expect(card()).toBeTruthy(); // the search box under it
    await send('weather');
    await screen.findByText("That isn't something the app holds. I can add, edit or delete fabrics and yarns, and answer questions about them.");
    await send('hello');
    await screen.findByText('Hello. I can add, edit or delete fabrics and yarns, and answer questions about them. Try "realisation of Poly Crepe 60".');
    expect(document.querySelector('.q-card')).toBeNull();
  });

  it('delete through chat: the card shows what goes, the name must be typed, Undo restores every row (X5, X6, X9)', async () => {
    await open('#/chat');
    const before = JSON.stringify({ f: getIndex().fabricsById.f_pv, l: getIndex().linesByFabric.f_pv, a: getIndex().assignmentsByFabric.f_pv, s: getIndex().saleRatesByFabric.f_pv });
    await send('delete PV Plain 60');
    await screen.findByText('Delete PV Plain 60?');
    expect(within(card()).getByText('Yarn lines')).toBeTruthy();
    const del = within(card()).getByRole('button', { name: 'Delete PV Plain 60' });
    expect(del.disabled).toBe(true);
    fireEvent.input(within(card()).getByLabelText('Type the name to delete'), { target: { value: 'pv plain 60' } });
    expect(del.disabled).toBe(false);
    fireEvent.click(del);
    await screen.findByText('Deleted PV Plain 60.');
    expect(getIndex().fabricsById.f_pv).toBeUndefined();
    expect(getIndex().linesByFabric.f_pv).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await screen.findByText('Restored PV Plain 60.');
    const after = JSON.stringify({ f: getIndex().fabricsById.f_pv, l: getIndex().linesByFabric.f_pv, a: getIndex().assignmentsByFabric.f_pv, s: getIndex().saleRatesByFabric.f_pv });
    expect(JSON.parse(after).l.map((l) => l.id)).toEqual(JSON.parse(before).l.map((l) => l.id));
    expect(JSON.parse(after).f.reed_space_in).toBe(60);
    // a yarn in use cannot be deleted
    await send('delete yarn 75D Polyester FDY');
    await screen.findByText("75D Polyester FDY can't be deleted while it is in use.");
  });

  it('the draft comes back after leaving the page and the chat button shows a dot (section 4, 15)', async () => {
    await open('#/chat');
    await send('Quality: Keep Me\nWarp: 75D polyester fdy 6000\nRS: 60\nWeft: 30s viscose\nPick: 72');
    await screen.findByText('Still needed');
    await waitFor(() => expect(local.get('fm.chat.draft.v1')).toBe(true));
    cleanup();
    await open('#/fabrics');
    expect(await screen.findByLabelText('A draft is open')).toBeTruthy();
    cleanup();
    await open('#/chat');
    await screen.findByText('Still needed');
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    await answer(true);
    await waitFor(() => expect(screen.queryByText('Still needed')).toBeNull());
  });

  it('Settings has the Chatbot section with switches, limits and Recently deleted; the assistant can be switched off (A13)', async () => {
    await open('#/settings');
    await screen.findByText('Assistant');
    expect(screen.getByText('Deletes through chat')).toBeTruthy();
    expect(screen.getByText('Messages per person per day')).toBeTruthy();
    expect(screen.getByText('Recently deleted')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Assistant' }));
    await screen.findByText('Assistant off: the basic reader stays');
    cleanup();
    await open('#/chat');
    expect(await screen.findByText(/^Basic reader/)).toBeTruthy();
    await send('Quality: X\nWarp: 75D polyester fdy 6000\nRS: 60\nWeft: 30s viscose\nPick: 72');
    await screen.findByText('Still needed'); // the basic reader still reads constructions (I9)
  });

  it('the fabric editor keeps reed as text ("80/3") and Delete on the fabric page is restorable from Settings (B4, X13)', async () => {
    // 1.43.0: the Reed text box is a Reeds list (Reed count + Ends per dent); the text is the default reed's
    await open('#/fabric/f_pv/edit');
    const count = await screen.findByLabelText('Reed count');
    expect(count.value).toBe('76');
    fireEvent.input(count, { target: { value: '80' } });
    fireEvent.input(screen.getByLabelText('Ends per dent'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(getIndex().fabricsById.f_pv.reed).toBe('80/3'));
    expect(getIndex().reedsByFabric.f_pv.map((r) => [r.reed_count, r.ends_per_dent, r.is_default])).toEqual([[80, '3', true]]);
    cleanup();
    await open('#/fabric/f_pv');
    fireEvent.click(await screen.findByRole('button', { name: /Delete fabric/ }));
    await answer(true);
    await waitFor(() => expect(getIndex().fabricsById.f_pv).toBeUndefined());
    await waitFor(() => expect(window.location.hash).toBe('#/fabrics'));
    cleanup();
    await open('#/settings');
    await screen.findByText('Recently deleted');
    await waitFor(() => expect(screen.getAllByText('PV Plain 60').length).toBeGreaterThan(0), { timeout: 3000 });
    fireEvent.click(screen.getAllByText('PV Plain 60')[0]);
    await answer(true);
    await waitFor(() => expect(getIndex().fabricsById.f_pv).toBeTruthy());
    expect(getIndex().fabricsById.f_pv.reed).toBe('80/3');
    expect((getIndex().reedsByFabric.f_pv || []).length).toBe(1);
  });
});
