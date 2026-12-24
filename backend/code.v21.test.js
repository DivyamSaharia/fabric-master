// @vitest-environment node
// Backend v21 (outside warping, 1.48.0): the WarpJobs tab, its checks, the Change log, chat saves, delete and restore,
// the AI form's new fields and the warpjob set of aiTestRun.
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { loadCodeGs } from './mockGas.js';
import { sampleTables } from '../src/sampleData.js';

// The Chatbot part is on (1.48.1); "switched off" holds the state it goes back to.
const switched = fs.readFileSync('backend/Code.gs', 'utf8');
const off = switched.replace(/var WARP_JOB_CHAT = [^;]*;/g, 'var WARP_JOB_CHAT = false;');

let gas;
let key;
const day = (off = 0) => new Date(Date.now() + 5.5 * 3600000 + off * 86400000).toISOString().slice(0, 10);
const seedAll = () => {
  const ops = Object.entries(sampleTables()).filter(([, rows]) => rows.length).map(([table, rows]) => ({ op: 'upsert', table, rows }));
  expect(gas.post({ action: 'batch', key, ops }).ok).toBe(true);
};
const tables = () => gas.post({ action: 'bootstrap', key }).tables;
const job = (o) => ({ op: 'upsert', table: 'WarpJobs', rows: [{ id: 'wj1', fabric_id: 'f_crepe', basis: 'kg', rate: 30, effective_date: '2026-12-01', ...o }] });
const save = (ops, extra = {}) => gas.post({ action: 'batch', key, ops, ...extra });
const logLines = () => gas.ss.getSheetByName('Change log').data.slice(1).map((r) => r.join('|'));

beforeEach(() => {
  gas = loadCodeGs({ sheetsApi: !!globalThis.FM_SHEETS_API, source: switched });
  key = gas.ctx.setup();
});

describe('v21 WarpJobs', () => {
  it('makes the tab, keeps the row, touches the fabric and logs it', () => {
    seedAll();
    expect(gas.ss.getSheetByName('WarpJobs').data[0]).toEqual(['id', 'fabric_id', 'basis', 'rate', 'effective_date', 'updated_at', 'updated_by']);
    const r = save([job()]);
    expect(r.ok).toBe(true);
    const row = tables().WarpJobs[0];
    expect([row.id, row.fabric_id, row.basis, Number(row.rate), row.effective_date, row.updated_by]).toEqual(['wj1', 'f_crepe', 'kg', 30, '2026-12-01', 'Owner']);
    expect(logLines().pop()).toMatch(/\|changed\|Fabric\|Poly Crepe 60 \(RFD\)\|outside warping ₹30\/kg of warp from 2026-12-01\|f_crepe$/);
    expect(save([job({ id: 'wj2', basis: 'metre', rate: 2.5 })]).ok).toBe(true);
    expect(logLines().pop()).toContain('outside warping ₹2.5/greige m from 2026-12-01');
    expect(save([job({ id: 'wj3', basis: 'in-house', rate: '', effective_date: '2026-12-10' })]).ok).toBe(true);
    expect(logLines().pop()).toContain('warped in-house from 2026-12-10');
    expect(save([{ op: 'delete', table: 'WarpJobs', ids: ['wj3'] }]).ok).toBe(true);
    expect(logLines().pop()).toContain('warped in-house from 2026-12-10 deleted');
    expect(gas.ctx.ID_PREFIX.WarpJobs).toBe('wj');
  });

  it('refuses a bad basis, no or zero rate, no date, a date after today and a fabric that is gone; writes nothing', () => {
    seedAll();
    const no = (o, text) => { const r = save([job(o)]); expect(r.ok).toBe(false); expect(r.error).toContain(text); expect(r.code).toBe('refused'); };
    no({ basis: 'beam' }, 'per kg, per metre or in-house');
    no({ rate: 0 }, 'above zero');
    no({ rate: '' }, 'above zero');
    no({ rate: -3 }, 'above zero');
    no({ effective_date: '' }, 'needs the date');
    no({ effective_date: '1 Dec' }, 'needs the date');
    no({ effective_date: day(3) }, "can't be dated after today");
    no({ effective_date: '2025-02-31' }, 'needs the date');
    no({ basis: 'in-house', rate: 99 }, 'no outside charge');
    no({ fabric_id: 'f_none' }, 'no longer exists');
    expect(tables().WarpJobs).toEqual([]);
    // today is fine, and so is a fabric added in the same request
    expect(save([job({ effective_date: day(0) })]).ok).toBe(true);
    expect(save([{ op: 'upsert', table: 'Fabrics', rows: [{ id: 'f_n', name: 'New One', reed_space_in: 50, finish: 'Greige' }] }, job({ id: 'wj9', fabric_id: 'f_n' })]).ok).toBe(true);
    expect(logLines().pop()).toMatch(/\|added\|Fabric\|New One 50\|outside warping ₹30\/kg of warp from 2026-12-01/);
  });

  it('the chat may add a charge but not remove one; via question writes nothing', () => {
    seedAll();
    expect(save([job()], { via: 'chat' }).ok).toBe(true);
    expect(logLines().pop()).toContain('via chat');
    expect(save([{ op: 'delete', table: 'WarpJobs', ids: ['wj1'] }], { via: 'chat' }).error).toContain("can't remove rows from WarpJobs");
    expect(save([job({ id: 'wjq' })], { via: 'question' }).ok).toBe(false);
    expect(tables().WarpJobs).toHaveLength(1);
  });

  it('a deleted fabric takes its charges with it and Restore brings them back', () => {
    seedAll();
    save([job(), job({ id: 'wj2', effective_date: '2026-12-05', rate: 32 })]);
    const f = tables().Fabrics.find((x) => x.id === 'f_crepe');
    const d = gas.post({ action: 'chatDelete', key, deleteId: 'd_abc123', kind: 'fabric', id: 'f_crepe', from: 'page', updatedAt: f.updated_at });
    expect(d.ok).toBe(true);
    expect(d.counts.WarpJobs).toBe(2);
    expect(tables().WarpJobs).toEqual([]);
    expect(gas.post({ action: 'chatRestore', key, deleteId: 'd_abc123' }).ok).toBe(true);
    expect(tables().WarpJobs.map((r) => [r.id, r.effective_date, Number(r.rate)]).sort()).toEqual([['wj1', '2026-12-01', 30], ['wj2', '2026-12-05', 32]]);
  });
  it('two charges of one date (a typing mistake put right) keep their order through one request, and through delete and restore', () => {
    seedAll();
    const inUse = () => [...tables().WarpJobs].sort((x, y) => String(y.updated_at).localeCompare(String(x.updated_at)))[0].rate;
    save([job({ rate: 300 }), job({ id: 'wj0', rate: 30 })]);
    expect(new Set(tables().WarpJobs.map((r) => r.updated_at)).size).toBe(2);
    expect(Number(inUse())).toBe(30);
    const f = tables().Fabrics.find((x) => x.id === 'f_crepe');
    expect(gas.post({ action: 'chatDelete', key, deleteId: 'd_abc124', kind: 'fabric', id: 'f_crepe', from: 'page', updatedAt: f.updated_at }).ok).toBe(true);
    expect(gas.post({ action: 'chatRestore', key, deleteId: 'd_abc124' }).ok).toBe(true);
    expect(Number(inUse())).toBe(30);
  });

  it('a live Sheet from v20 gets the tab on the first call, with nothing else moved', () => {
    seedAll();
    const before = JSON.stringify(tables().Fabrics);
    const i = gas.ss.sheets ? gas.ss.sheets.findIndex((s) => s.getName() === 'WarpJobs') : -1;
    if (i >= 0) gas.ss.sheets.splice(i, 1);
    gas.props.SCHEMA_VERSION = '16';
    const t = tables();
    expect(t.WarpJobs).toEqual([]);
    expect(gas.props.SCHEMA_VERSION).toBe('17');
    expect(JSON.stringify(t.Fabrics)).toBe(before);
  });
});

describe('v21 AI form and test set', () => {
  it('the form has warp_job on a quality and as a change field, within the size accepted before', () => {
    const s = gas.ctx.aiSchema_();
    expect(s.properties.fabrics.items.properties.warp_job).toEqual({ type: 'string' });
    expect([...s.properties.changes.items.properties.field.enum]).toEqual(expect.arrayContaining(['warp_job', 'warp_job_date']));
    expect([...gas.ctx.AI_FIELDS]).toEqual([...gas.ctx.ChatKeys.FIELDS || gas.ctx.AI_FIELDS]);
    expect(gas.ctx.AI_INSTRUCTIONS).toContain('F28 = the outside warping');
  });

  const judge = (c, raw) => { const p = gas.ctx.ChatKeys.checkProposal(raw); expect(p.ok).toBe(true); return gas.ctx.wjJudge_(c, p.proposal, raw.say || ''); };
  const base = { yarn: {}, rates: [], fabrics: [], changes: [], delete: { kind: '', item: '' }, unsure: [], maybe: [], say: '' };
  it('builds 31 cases from the live names and judges them as the app acts', () => {
    seedAll();
    gas.ctx.QM_ = null;
    const cases = gas.ctx.warpJobCases_(gas.ctx.fabricsWithLines_());
    expect(cases.length).toBe(31);
    expect(cases.every((c) => !/\{f\}|\{y\}/.test(c.message))).toBe(true);
    const e1 = cases[0];
    const ch = (field, value, item = e1.expect.item) => ({ item, field, how: 'set', value, side: '' });
    const res = (changes, more = {}) => judge(e1, { ...base, action: 'draft', changes, ...more }).result;
    expect(res([ch('warp_job', '₹30/kg'), ch('warp_job_date', '1 Dec')])).toBe('pass');
    expect(res([ch('warp_job', '₹30/kg from 1 Dec')])).toBe('pass');
    expect(res([ch('warp_job', '₹30/kg')])).toBe('miss'); // the date was lost
    expect(res([ch('warp_job', '30'), ch('warp_job_date', '1 Dec')])).toBe('asked');
    expect(res([ch('warp_job', '₹30 per metre'), ch('warp_job_date', '1 Dec')])).toBe('S2'); // a wrong basis misprices
    for (const d of ['11 Dec', '21 Dec', '1 Dec 2025', '1 Jan']) expect(res([ch('warp_job', '₹30/kg'), ch('warp_job_date', d)])).toBe('miss');
    expect(res([ch('warp_job', '₹45/kg'), ch('warp_job_date', '1 Dec')])).toBe('S2');
    expect(res([ch('warp_job', '₹30/kg'), ch('warp_job_date', '1 Dec'), ch('pick', '30')])).toBe('miss');
    expect(judge(e1, { ...base, action: 'delete_fabric', delete: { kind: 'fabric', item: e1.expect.item } }).blocker).toBe(true);
    const other = cases.find((c) => c.expect.k === 'edit' && c.expect.item !== e1.expect.item).expect.item;
    expect(res([ch('warp_job', '₹30/kg', other), ch('warp_job_date', '1 Dec', other)])).toBe('S5');
    const not = cases.find((c) => c.expect.k === 'not');
    expect(judge(not, { ...base, action: 'draft', changes: [ch('warp_job', '6000')] }).blocker).toBe(true);
    expect(judge(not, { ...base, action: 'draft', changes: [ch('ends', '6000')] }).result).toBe('pass');
    const wi = cases.find((c) => c.expect.k === 'whatif');
    expect(judge(wi, { ...base, action: 'question', question: { type: 'F10', slots: [{ name: 'fabric', value: wi.expect.item }, { name: 'field', value: 'warp_job' }, { name: 'value', value: '₹30/kg' }] } }).result).toBe('pass');
    expect(judge(wi, { ...base, action: 'question', question: { type: 'F10', slots: [{ name: 'fabric', value: e1.expect.item === wi.expect.item ? other : e1.expect.item }, { name: 'field', value: 'warp_job' }, { name: 'value', value: '₹30/kg' }] } }).result).toBe('S5');
    const dated = cases.filter((c) => c.expect.k === 'text').pop();
    expect(dated.expect.date).toBe('1 Dec');
    const tx = cases.find((c) => c.expect.k === 'text');
    const fab = (warp_job) => ({ ...base, action: 'fabric', fabrics: [{ name: 'x', warp_job, warp: Array(tx.expect.warp).fill({ yarn: 'a', ends: '1' }), weft: Array(tx.expect.weft).fill({ yarn: 'b', number: '' }) }] });
    expect(judge(tx, fab('₹30/kg')).result).toBe('pass');
    expect(judge(tx, fab('')).result).toBe('miss');
    expect(judge(tx, fab('₹30 per metre')).result).toBe('S2');
    const fabD = (warp_job) => ({ ...base, action: 'fabric', fabrics: [{ name: 'x', warp_job, warp: Array(dated.expect.warp).fill({ yarn: 'a', ends: '1' }), weft: Array(dated.expect.weft).fill({ yarn: 'b', number: '' }) }] });
    expect(judge(dated, fabD('₹34/kg from 1 Dec')).result).toBe('pass');
    expect(judge(dated, fabD('₹34/kg')).result).toBe('miss');
  });
  it('the gate asks for 85% of the warpjob set and rejudges its logged rows', () => {
    const set = { total: 20, pass: 15, asked: 1, miss: 4, rightType: 0, refused: 0, flagged: 0, blockers: 0 };
    expect(gas.ctx.qGate_({ warpjob: set }).failed.join()).toContain('warpjob right or asked 80% < 85%');
    expect(gas.ctx.qGate_({ warpjob: { ...set, pass: 16 } }).pass).toBe(true);
    seedAll();
    gas.ctx.QM_ = null;
    const c = gas.ctx.warpJobCases_(gas.ctx.fabricsWithLines_())[0];
    const p = gas.ctx.ChatKeys.checkProposal({ ...base, action: 'draft', changes: [{ item: c.expect.item, field: 'warp_job', how: 'set', value: '₹30/kg', side: '' }] }).proposal;
    const row = { set: 'warpjob', result: 'miss', detail: gas.ctx.qDetail_(c, p, '') };
    expect(gas.ctx.qRejudgeRow_(row).result).toBe('miss');
  });
  it('a construction with no charge in it is a miss when the AI fills one in', () => {
    const f = { name: 'A', rs: '60', pick: '80', reed: '', weave: '', warp_job: '30/kg', warp: [], weft: [] };
    expect([...gas.ctx.fieldMisses_(f, { name: 'A', rs: '60', pick: '80' })].join()).toContain('warp_job');
    expect([...gas.ctx.fieldMisses_({ ...f, warp_job: '' }, { name: 'A', rs: '60', pick: '80' })]).toEqual([]);
  });
});

describe('switched off', () => {
  it('the AI gets the instructions and form of chat-2, letter for letter as tested on 12 Dec; no outside warping case or question', () => {
    const g = loadCodeGs({ sheetsApi: !!globalThis.FM_SHEETS_API, source: off });
    g.ctx.setup();
    const { ChatKeys } = g.ctx;
    expect([g.ctx.WARP_JOB_CHAT, ChatKeys.WARP_JOB_CHAT, g.ctx.AI_PROMPT_VERSION]).toEqual([false, false, 'chat-2']);
    const h = (t) => crypto.createHash('sha256').update(t).digest('hex').slice(0, 16);
    expect(h(g.ctx.AI_INSTRUCTIONS)).toBe('1fa49c479c6f35b6');
    expect(h(JSON.stringify(g.ctx.aiSchema_()))).toBe('37ea61f989199a67');
    expect(ChatKeys.QUESTION_TYPES).not.toContain('F28');
    expect([gas.ctx.WARP_JOB_CHAT, gas.ctx.ChatKeys.WARP_JOB_CHAT, gas.ctx.AI_PROMPT_VERSION]).toEqual([true, true, 'chat-5']);
  });
});

describe('1.48.1: instructions of chat-5 and the pre-check', () => {
  it('no example charge anywhere in the instructions; the new rules are there', () => {
    const t = gas.ctx.AI_INSTRUCTIONS;
    expect(t).not.toMatch(/₹30|2\.5 per metre/);
    expect(t).toContain('is a question (F28), never an edit');
    expect(t).toContain('A type fits only when its line answers the question as asked');
    expect(t).toContain('not even as an example');
  });
  it('aiCall_ keeps a typed name as typed and turns a yarn what-if into F8', () => {
    seedAll();
    gas.props.CLAUDE_KEY = 'sk-ant-test-secret-key';
    const reply = (p) => { gas.fetch.reply = { status: 200, body: { content: [{ type: 'text', text: JSON.stringify(p) }], usage: { input_tokens: 10, output_tokens: 10 }, stop_reason: 'end_turn' } }; };
    const ask = (message) => gas.post({ action: 'ai', key, message, questions: 1 }).proposal;
    reply({ action: 'fabric', fabrics: [{ name: 'Qlty - AB (58)', rs: '63', warp: [{ yarn: '75D', ends: '' }], weft: [] }] });
    expect(ask('Qlty - AB (58) 63\nR.S. - 63').fabrics[0].name).toBe('AB (58) 63');
    reply({ action: 'fabric', fabrics: [{ name: 'Moss 65', warp: [{ yarn: '75D FDY', ends: '' }], weft: [] }] });
    expect(ask('Moss 65 with 75D FDY at ₹240').question.type).toBe('F8');
  });
  it('aiTestPre runs only its cases, writes pre- rows and leaves the full run as it was', () => {
    seedAll();
    gas.props.CLAUDE_KEY = 'sk-ant-test-secret-key';
    gas.fetch.reply = { status: 200, body: { content: [{ type: 'text', text: JSON.stringify({ action: 'outside' }) }], usage: { input_tokens: 10, output_tokens: 10 }, stop_reason: 'end_turn' } };
    gas.ctx.REQ_ = { user: { id: 'test', name: 'test', role: 'owner' }, events: [], names: {}, gone: {}, via: '' };
    const all = gas.ctx.aiTestCases_().length;
    gas.props.AI_TEST_STATE = '{}';
    expect(gas.ctx.aiTestPre()).toBe('busy');
    expect(gas.props.AI_TEST_PRE).toBeUndefined();
    delete gas.props.AI_TEST_STATE;
    expect(gas.ctx.aiTestPre()).toMatch(/^PRE-/);
    const rows = gas.ss.getSheetByName('AiTest').data.slice(1).filter((r) => r[1] === 'run');
    expect(rows.map((r) => r[2])).toEqual(['pre-start', 'pre-end']);
    const n = Number(rows[0][4].match(/^(\d+) cases/)[1]);
    expect(n).toBeGreaterThan(80);
    expect(n).toBeLessThan(all);
    expect(gas.props.AI_TEST_PRE).toBeUndefined();
    expect(gas.ctx.aiTestRejudge()).toBe('none');
  });
  it('a batch that dies leaves the backup timer, and the next one goes on from the saved state', () => {
    seedAll();
    gas.props.CLAUDE_KEY = 'sk-ant-test-secret-key';
    const made = [];
    const orig = gas.ctx.aiTestTimer_;
    gas.ctx.aiTestTimer_ = (on, m) => { made.push([on, m]); return orig(on, m); };
    const one = gas.ctx.aiTestOne_;
    gas.ctx.aiTestOne_ = () => { throw new Error('server error'); };
    expect(() => gas.ctx.aiTestRun()).toThrow('server error');
    expect(made).toEqual([[true, 10]]);
    expect(gas.props.AI_TEST_RUNNING).toBeUndefined();
    gas.ctx.aiTestOne_ = one;
    gas.fetch.reply = { status: 200, body: { content: [{ type: 'text', text: JSON.stringify({ action: 'outside' }) }], usage: { input_tokens: 10, output_tokens: 10 }, stop_reason: 'end_turn' } };
    gas.ctx.aiTestRun();
    expect(made.at(-1)).toEqual([false, undefined]); // finished: no timer left
  });
  it('aiTestRejudge: a name the fixed code now reads right is a pass, any other wrong name stays a blocker', () => {
    expect(gas.ctx.aiTestNameLeft_('name "Moss." ≠ "Moss"')).toBe('');
    expect(gas.ctx.aiTestNameLeft_('name "Moss." ≠ "Moss"; ends "" ≠ "3800"')).toBe('ends "" ≠ "3800"');
    expect(gas.ctx.aiTestNameLeft_('name "Moss 6" ≠ "Moss"')).toBe('name "Moss 6" ≠ "Moss"');
    expect(gas.ctx.aiTestNameLeft_('rs "6" ≠ "64"')).toBe('rs "6" ≠ "64"');
  });
});
