// 1.45.0: the video guide (player, chapters, speed, subtitles, welcome screen once per device, Guide links) and the
// TPM yarn name rule: "<base yarn> <TPM> TPM <twist>", built on every save and when a base yarn is renamed.
import { describe, it, expect, beforeEach, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/preact';
import { App } from './app.jsx';
import { sampleTables } from './sampleData.js';
import { buildIndex, tpmYarnName } from './calc.js';
import { yarnOps } from './store.js';
import { CHAPTERS, SPEEDS, VIDEO_ID, chapterAt, chapterForTopic, clock } from './guide/video.js';
import { TOPICS } from './guide/topics.js';
import { resetListState } from './listState.js';

beforeAll(() => {
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
  // jsdom has no media playback
  window.HTMLMediaElement.prototype.play = function play() { return Promise.resolve(); };
  window.HTMLMediaElement.prototype.pause = () => {};
});
beforeEach(() => {
  cleanup();
  localStorage.clear();
  resetListState();
});

async function open(hash, { welcomeSeen = true } = {}) {
  // storage.js keeps a memory copy too, so set the key either way
  localStorage.setItem('fm.welcome.v1', JSON.stringify(welcomeSeen ? VIDEO_ID : ''));
  window.location.hash = hash;
  await new Promise((r) => setTimeout(r, 20)); // jsdom fires hashchange a moment later
  render(<App />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
}

describe('TPM yarn name rule', () => {
  it('builds base + TPM + "TPM" + twist, leaving out blanks', () => {
    expect(tpmYarnName('80/48 BSY', 1525, 'S/Z')).toBe('80/48 BSY 1525 TPM S/Z');
    expect(tpmYarnName(' 60/24 VISCOSE ', '1650', 'S')).toBe('60/24 VISCOSE 1650 TPM S');
    expect(tpmYarnName('130/72 Poly', '', 'S/Z')).toBe('130/72 Poly S/Z');
    expect(tpmYarnName('130/72 Poly', 1300, '')).toBe('130/72 Poly 1300 TPM');
    expect(tpmYarnName('', 1300, 'S/Z')).toBe('');
  });

  it('every TPM yarn in the demo data already follows the rule', () => {
    const idx = buildIndex(sampleTables());
    for (const y of Object.values(idx.yarnsById).filter((x) => x.kind === 'tpm')) {
      expect(y.name).toBe(tpmYarnName(idx.yarnsById[y.base_yarn_id].name, y.tpm, y.twist));
    }
  });

  it('a save builds the name, whatever was typed; a base yarn saved in the same write can name it', () => {
    const idx = buildIndex(sampleTables());
    const { ops } = yarnOps({ name: 'anything', kind: 'tpm', base_yarn_id: 'y_fdy75', tpm: 1800, twist: 'Z', tpm_delta: 40 }, null, '2026-12-13', idx);
    expect(ops[0].rows[0].name).toBe('75D Polyester FDY 1800 TPM Z');
    const two = yarnOps({ name: 'x', kind: 'tpm', base_yarn_id: 'y_new', tpm: 1500, twist: 'S/Z' }, null, '', idx, { y_new: '100/40 Viscose' });
    expect(two.ops[0].rows[0].name).toBe('100/40 Viscose 1500 TPM S/Z');
  });

  it('renaming a base yarn renames its TPM yarns in the same write; other yarns stay', () => {
    const idx = buildIndex(sampleTables());
    const base = { ...idx.yarnsById.y_fdy75, name: '75D SD FDY' };
    const { ops } = yarnOps(base, null, '', idx);
    const rows = ops.find((o) => o.table === 'Yarns').rows;
    expect(rows.map((r) => r.name)).toEqual(['75D SD FDY', '75D SD FDY 2000 TPM S/Z']);
    expect(rows[1].id).toBe('y_tpm75');
    // a save that keeps the name writes only that yarn
    expect(yarnOps({ ...idx.yarnsById.y_fdy75 }, null, '', idx).ops[0].rows.length).toBe(1);
  });

  it('the yarn form shows the built name and saves it; the name box is gone for TPM yarns', async () => {
    await open('#/yarn/new?kind=tpm');
    expect(screen.queryByLabelText('Name')).toBeNull();
    fireEvent.click(screen.getByLabelText('Base yarn'));
    fireEvent.click(await screen.findByRole('button', { name: '60D Polyester FDY' }));
    fireEvent.input(screen.getByLabelText('TPM'), { target: { value: '2200' } });
    await waitFor(() => expect(screen.getByTestId('tpm-name').textContent).toBe('60D Polyester FDY 2200 TPM S/Z'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      const d = JSON.parse(localStorage.getItem('fm.demo.v1'));
      expect(d.Yarns.some((y) => y.name === '60D Polyester FDY 2200 TPM S/Z' && y.kind === 'tpm')).toBe(true);
    });
    await waitFor(() => expect(window.location.hash).toMatch(/^#\/yarn\/y_/)); // it ends on the new yarn's page
  });

  it('a TPM yarn needs its TPM before it saves', async () => {
    await open('#/yarn/new?kind=tpm');
    fireEvent.click(screen.getByLabelText('Base yarn'));
    fireEvent.click(await screen.findByRole('button', { name: '60D Polyester FDY' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(document.body.textContent).toMatch(/Type the TPM/));
  });
});

describe('video guide', () => {
  it('chapters start at 0, run in order, and point at real Guide topics', () => {
    expect(CHAPTERS[0].t).toBe(0);
    for (let i = 1; i < CHAPTERS.length; i++) expect(CHAPTERS[i].t).toBeGreaterThan(CHAPTERS[i - 1].t);
    const ids = new Set(TOPICS.map((t) => t.id));
    for (const c of CHAPTERS) for (const id of c.topics || []) expect(ids.has(id)).toBe(true);
    expect(clock(0)).toBe('0:00');
    expect(clock(125.4)).toBe('2:05');
    expect(chapterAt(0)).toBe(0);
    expect(chapterAt(1e6)).toBe(CHAPTERS.length - 1);
    expect(chapterForTopic('start')).toBe(CHAPTERS[0]);
  });

  it('the files are in the app: video, subtitles, and the service worker never caches them', () => {
    expect(fs.existsSync('public/video/guide.mp4')).toBe(true);
    const vtt = fs.readFileSync('public/video/guide.vtt', 'utf8');
    expect(vtt.startsWith('WEBVTT')).toBe(true);
    expect(vtt).toMatch(/\d\d:\d\d:\d\d\.\d{3} --> \d\d:\d\d:\d\d\.\d{3}/);
    expect(fs.readFileSync('public/sw.js', 'utf8')).toMatch(/pathname\.includes\('\/video\/'\)\) return;/);
  });

  it('the player lists every chapter with its time; speed and subtitles are kept on the device', async () => {
    await open('#/video');
    const chapters = document.querySelectorAll('.video-chapter');
    expect(chapters.length).toBe(CHAPTERS.length);
    expect(chapters[0].textContent).toContain('0:00');
    expect(document.querySelector('video track').getAttribute('src')).toBe('./video/guide.vtt');
    for (const s of SPEEDS) expect(screen.getByRole('button', { name: `${s}×` })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '1.5×' }));
    expect(screen.getByRole('button', { name: '1.5×' }).getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('video').playbackRate).toBe(1.5);
    fireEvent.click(screen.getByRole('button', { name: 'Subtitles' }));
    expect(screen.getByRole('button', { name: 'Subtitles' }).getAttribute('aria-pressed')).toBe('false');
    expect(JSON.parse(localStorage.getItem('fm.video.v1'))).toEqual({ rate: 1.5, cc: false });
  });

  it('a Guide page links to its chapter, and Settings and the Guide open the video', async () => {
    await open('#/guide/find');
    const c = chapterForTopic('find');
    if (c) {
      fireEvent.click(screen.getByRole('button', { name: /Watch this part/ }));
      await waitFor(() => expect(location.hash).toBe(`#/video?t=${c.t}`));
    }
    cleanup();
    await open('#/settings');
    fireEvent.click(screen.getByText('Video guide'));
    await waitFor(() => expect(location.hash).toBe('#/video'));
    cleanup();
    await open('#/guide');
    expect(screen.getByRole('button', { name: /Video guide/ })).toBeTruthy();
  });
});

describe('welcome screen', () => {
  beforeAll(() => { globalThis.FM_TEST_WELCOME = true; });
  afterAll(() => { delete globalThis.FM_TEST_WELCOME; });
  it('shows once on a device: Skip tutorial hides it for good', async () => {
    await open('#/fabrics', { welcomeSeen: false });
    expect(screen.getByRole('dialog', { name: 'Welcome' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Skip tutorial' }));
    expect(screen.queryByRole('dialog', { name: 'Welcome' })).toBeNull();
    expect(JSON.parse(localStorage.getItem('fm.welcome.v1'))).toBe(VIDEO_ID);
    cleanup();
    window.location.hash = '#/fabrics';
    render(<App />);
    await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
    expect(screen.queryByRole('dialog', { name: 'Welcome' })).toBeNull();
  });

  it('shows on devices already set up too, and Watch the guide opens the video', async () => {
    localStorage.setItem('fm.settings.v1', JSON.stringify({ mode: 'demo' }));
    localStorage.setItem('fm.guideHint.v1', 'true');
    await open('#/planner', { welcomeSeen: false });
    fireEvent.click(screen.getByRole('button', { name: 'Watch the guide' }));
    await waitFor(() => expect(location.hash).toBe('#/video'));
    expect(screen.queryByRole('dialog', { name: 'Welcome' })).toBeNull();
  });

  it('an older video id offers the new video again', async () => {
    localStorage.setItem('fm.welcome.v1', JSON.stringify('guide-old'));
    window.location.hash = '#/fabrics';
    render(<App />);
    await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Welcome' })).toBeTruthy();
  });
});
