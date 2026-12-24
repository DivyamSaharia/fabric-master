// The switched-off state (as 1.48.0 was released): outside warping is in the app, its costing and shares, but not in the
// Chatbot (WARP_JOB_CHAT off). What the Chatbot does with such a message then.
import { afterAll, describe, it, expect, beforeEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { App } from './app.jsx';
import { sampleTables } from './sampleData.js';
import { buildIndex } from './calc.js';
import { newDraft, resolve, savePlan, answerDraft } from './chat/resolver.js';
import { QUESTION_TYPES, WARP_JOB_CHAT, checkProposal } from './chat/keys.js';
import { WARP_JOB_SAY, readText, warpJobOnly, withWarpJobNote } from './chat/reader.js';
import { ORDER } from './chat/questions/types.js';
import { TOPICS, WHATS_NEW } from './guide/topics.js';
import { getState, resetDemo } from './store.js';

const CONSTRUCTION = 'Quality: Brand New Silk\nWarp: 50D Polyester FDY\nEnds: 5760\nRS: 60\nWeft: 100D Polyester FDY\nPick: 71\nWeave: Plain';

vi.hoisted(() => { process.env.WARP_JOB_CHAT = 'off'; });
afterAll(() => { delete process.env.WARP_JOB_CHAT; });

describe('the Chatbot without outside warping', () => {
  it('is off, with no question type, and an answer with the field is refused by the form check', () => {
    expect(WARP_JOB_CHAT).toBe(false);
    expect(QUESTION_TYPES).toHaveLength(86);
    expect(ORDER).not.toContain('F28');
    const p = checkProposal({ action: 'draft', changes: [{ item: 'X', field: 'warp_job', how: 'set', value: '30/kg' }], say: '' });
    expect(!p.ok || !p.proposal.changes.some((c) => c.field === 'warp_job')).toBe(true);
  });
  it('knows a message about it, and leaves every other message alone', () => {
    for (const m of ['Moss Crepe 60 outside warping 30/kg', 'outside warping of Moss Crepe 60', 'job warping charge for Moss Crepe 60 is 2.5 per metre', 'Moss Crepe 60 ka warping bahar se karwaya 28/kg', 'warping charge of Moss Crepe 60?', 'Moss Crepe 60 ki warping ab in-house hai', 'Moss Crepe 60 warping 30/kg', 'Moss Crepe 60 warping rate 30 per kg', 'Moss Crepe 60 ka warping kharcha 30/kg', 'Moss Crepe 60 is warped outside at 30/kg', 'Moss Crepe 60 outsourced warping 30/kg', 'Moss Crepe 60 warp bahar se 30/kg', 'Moss Crepe 60 outsid warping 30/kg']) expect([m, warpJobOnly(m)]).toEqual([m, true]);
    for (const m of ['change warp yarn of Moss Crepe 60 to 75D FDY', 'warp shortage of Moss Crepe 60?', 'make Moss Crepe 60 pick 72', 'What is the weather outside?', 'warping shortage of Moss Crepe 60?', 'What does warping mean?', 'Moss Crepe 60 warp ends 6000', 'warp 75D polyester fdy', 'processing charge of Poly Crepe 60', CONSTRUCTION, `${CONSTRUCTION}\nOutside warping: 30/kg`]) expect([m, warpJobOnly(m)]).toEqual([m, false]);
  });
  it('a construction with such a line keeps its fabric and lists the line as not placed, once', () => {
    const msg = `${CONSTRUCTION}\nOutside warping: ₹30/kg`;
    const p = withWarpJobNote(readText(msg), msg);
    expect(p.fabrics[0].unplaced).toEqual(['Outside warping: ₹30/kg (add it on the fabric page)']);
    expect(p.fabrics[0].warp).toHaveLength(1);
    const bare = `${CONSTRUCTION}\nWarping: 30/kg`;
    expect(withWarpJobNote(readText(CONSTRUCTION), bare).fabrics[0].unplaced).toEqual(['Warping: 30/kg (add it on the fabric page)']); // also when the AI left the line out
    const yarn = `${CONSTRUCTION}\nWarping: 75D FDY`;
    expect(JSON.stringify(withWarpJobNote(readText(yarn), yarn).fabrics[0].unplaced)).not.toContain('fabric page');
    expect(withWarpJobNote(readText(CONSTRUCTION), CONSTRUCTION).fabrics[0].unplaced).toEqual([]);
  });
  it('an RFD copy of a fabric with a charge still carries it, and shows it on the card', () => {
    const t = sampleTables();
    const f = t.Fabrics.find((x) => x.id === 'f_moss');
    const tables = { ...t, WarpJobs: [{ id: 'w1', fabric_id: f.id, basis: 'kg', rate: 30, effective_date: '2026-12-10', updated_at: '2026-12-10T05:00:00Z' }] };
    const idx = buildIndex(tables);
    const ctx = { idx, tables, now: '2026-12-23', aliases: [], lastUnits: [], units: [] };
    const g = idx.fabricsById[f.id];
    let d = newDraft('fabric', readText(`Quality: ${g.name}\nWarp: 50D Polyester FDY\nEnds: 5760\nRS: ${g.reed_space_in}\nWeft: 100D Polyester FDY\nPick: ${g.ppi}\nWeave: ${g.weave || 'Plain'}\nFinish: RFD`).fabrics[0], {}), r = resolve(d, ctx);
    for (let i = 0; i < 8 && r.type === 'question'; i++) { const yes = (r.options || []).find((o) => /^yes/.test(o.value)); d = answerDraft(d, r.id, r.kind === 'form' ? {} : (yes || r.options[r.options.length - 1]).value); r = resolve(d, ctx); }
    expect(r.type).toBe('review');
    expect(r.card.fields.warp_job).toEqual({ basis: 'kg', rate: 30, date: '2026-12-10' });
    expect(savePlan(d, r.card, ctx).warpJob).toEqual({ basis: 'kg', rate: 30, date: '2026-12-10' });
  });
  it('the Guide and What\'s new do not promise it', () => {
    const text = JSON.stringify(TOPICS);
    expect(text).not.toContain('outside warping ₹30/kg');
    expect(text).toContain('The Chatbot does not take it yet');
    expect(WHATS_NEW.find((w) => w[0] === '1.48.0')[1]).toContain('the Chatbot does not take it yet');
  });
});

describe('on the Chatbot screen', () => {
  beforeEach(async () => { cleanup(); localStorage.clear(); await resetDemo(); window.location.hash = '#/chat'; });
  it('answers by itself where to add it, and writes nothing', async () => {
    render(<App />);
    const box = await waitFor(() => { const b = document.querySelector('.chat-input textarea, textarea'); expect(b).toBeTruthy(); return b; });
    fireEvent.input(box, { target: { value: 'Moss Crepe 60 outside warping 30/kg from 1 Dec' } });
    fireEvent.click(screen.getByText('Send'));
    await waitFor(() => expect(document.body.textContent).toContain(WARP_JOB_SAY));
    expect(getState().tables.WarpJobs || []).toHaveLength(0);
  });
});
