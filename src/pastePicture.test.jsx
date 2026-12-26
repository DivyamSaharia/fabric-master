// 1.49.0: a copied picture pasted into the Chatbot, by Ctrl V or by the paste button. The reading itself is the camera
// button's; here a pasted picture waits for Send, words still paste as words, and the assistant gets the same picture.
import { describe, it, expect, beforeEach, beforeAll, vi } from 'vitest';

const sent = [];
vi.mock('./api.js', async (orig) => {
  const m = await orig();
  return { ...m, demoBackend: () => { const b = m.demoBackend(); const ai = b.ai.bind(b); b.ai = async (p) => { sent.push(p); return ai(p); }; return b; } };
});
vi.mock('./chat/picture.js', async (orig) => ({ ...(await orig()), preparePicture: async (f) => { if (f.name === 'bad.png') throw new Error('That file is not a picture the phone can open.'); return { dataUrl: `data:image/jpeg;base64,${btoa(f.name || 'blob')}`, pixels: { width: 1, height: 1 } }; } }));

import { render, screen, waitFor, fireEvent, cleanup, createEvent } from '@testing-library/preact';
import { App } from './app.jsx';
import { pictureInPaste, pictureOnClipboard } from './pastePicture.js';
import { resetDemo } from './store.js';

const png = (name = 'image.png') => new File(['x'], name, { type: 'image/png' });
const data = (files, words = '') => ({ files, items: [], getData: (t) => (t === 'text/plain' ? words : '') });
const clipboard = (read) => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: read ? { read } : undefined });

beforeAll(() => { window.scrollTo = () => {}; URL.createObjectURL = () => 'blob:pasted'; URL.revokeObjectURL = () => {}; });
beforeEach(async () => { cleanup(); localStorage.clear(); sent.length = 0; clipboard(null); await resetDemo(); });

async function openChat() {
  window.location.hash = '#/chat';
  await new Promise((r) => setTimeout(r, 20));
  render(<App />);
  const box = await screen.findByLabelText('Message');
  await new Promise((r) => setTimeout(r, 60)); // effects run just after the first paint
  return box;
}
function paste(el, d) {
  const e = createEvent.paste(el);
  Object.defineProperty(e, 'clipboardData', { value: d });
  fireEvent(el, e);
  return e;
}

describe('which pastes are a picture', () => {
  it('a copied picture or picture file is; words and Excel cells are not', () => {
    const f = png();
    expect(pictureInPaste(data([f]))).toBe(f);
    expect(pictureInPaste({ files: [], items: [{ kind: 'string' }, { kind: 'file', getAsFile: () => f }], getData: () => '' })).toBe(f);
    expect(pictureInPaste(data([f], 'WhatsApp Image 2026-12-25.jpeg'))).toBe(f);
    expect(pictureInPaste(data([f], 'Warp\t75D\nEnds\t6000'))).toBeNull();
    expect(pictureInPaste(data([], 'pick 74'))).toBeNull();
    expect(pictureInPaste(data([new File(['x'], 'a.pdf', { type: 'application/pdf' })]))).toBeNull();
    expect(pictureInPaste(null)).toBeNull();
  });

  it('the paste button says in plain words why there is no picture', async () => {
    clipboard(async () => [{ types: ['text/plain'], getType: async () => null }]);
    await expect(pictureOnClipboard()).rejects.toThrow('No picture is copied');
    clipboard(async () => { throw Object.assign(new Error('x'), { name: 'NotAllowedError' }); });
    await expect(pictureOnClipboard()).rejects.toThrow('not allowed');
    clipboard(async () => [{ types: [], getType: async () => null }]); // an iPhone, a photo copied in Photos
    await expect(pictureOnClipboard()).rejects.toThrow('Tap the message box, then hold it and tap Paste');
  });
});

describe('in the Chatbot', () => {
  it('waits above the box, goes with the words on Send, once', async () => {
    const box = await openChat();
    const e = paste(box, data([png('quality.png')]));
    expect(e.defaultPrevented).toBe(true);
    await screen.findByAltText('The picture you pasted');
    expect(sent).toHaveLength(0); // nothing is used up yet
    fireEvent.input(box, { target: { value: 'add this' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ message: 'add this', image: `data:image/jpeg;base64,${btoa('quality.png')}` });
    await waitFor(() => expect(screen.queryByAltText('The picture you pasted')).toBeNull());
  });

  it('goes without words too, and from anywhere on the screen', async () => {
    await openChat();
    paste(document.body, data([png()]));
    await screen.findByAltText('The picture you pasted');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].message).toBe('');
  });

  it('can be taken out; words paste as words; a picture that will not open stays with its words', async () => {
    const box = await openChat();
    paste(box, data([png()]));
    fireEvent.click(await screen.findByLabelText('Remove the picture'));
    await waitFor(() => expect(screen.queryByAltText('The picture you pasted')).toBeNull());
    expect(screen.getByRole('button', { name: 'Send' }).disabled).toBe(true);
    expect(paste(box, data([png()], 'Warp 75D, ends 6000')).defaultPrevented).toBe(false);
    expect(screen.queryByAltText('The picture you pasted')).toBeNull();
    paste(box, data([png('bad.png')]));
    await screen.findByAltText('The picture you pasted');
    fireEvent.input(box, { target: { value: 'this one' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText('That file is not a picture the phone can open.');
    expect(sent).toHaveLength(0);
    expect(box.value).toBe('this one');
  });

  it('the paste button takes the picture on the clipboard; it is left out where the browser has no such thing', async () => {
    await openChat();
    expect(screen.queryByLabelText('Paste a picture')).toBeNull();
    cleanup();
    clipboard(async () => [{ types: ['text/html', 'image/png'], getType: async () => png('copied.png') }]);
    await openChat();
    fireEvent.click(screen.getByLabelText('Paste a picture'));
    await screen.findByAltText('The picture you pasted');
  });

  it('a photo the phone keeps back from the button: the chat says how to paste it, and the phone\'s own Paste works', async () => {
    clipboard(async () => [{ types: [], getType: async () => null }]);
    const box = await openChat();
    fireEvent.click(screen.getByLabelText('Paste a picture'));
    expect((await screen.findByText(/Tap the message box, then hold it and tap Paste/)).closest('.chat-list')).toBeTruthy(); // it stays, unlike a message at the bottom
    paste(box, data([png('photo.jpg')]));
    await screen.findByAltText('The picture you pasted');
  });

  it('does nothing on other screens', async () => {
    await openChat();
    window.location.hash = '#/yarns';
    await waitFor(() => expect(screen.queryByLabelText('Message')).toBeNull());
    await new Promise((r) => setTimeout(r, 60));
    expect(paste(document.body, data([png()])).defaultPrevented).toBe(false);
  });
});
