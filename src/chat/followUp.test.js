// 1.49.2: a change typed while a card is open goes into that card, or starts a new one when it names something else.
import { describe, it, expect } from 'vitest';
import { sampleTables } from '../sampleData.js';
import { buildIndex } from '../calc.js';
import { newDraft, resolve } from './resolver.js';
import { addToChanges, answerInWords, draftItem, editLines, namesAnother, rateLine } from './followUp.js';

const idx = buildIndex(sampleTables());
const ctx = { idx, now: '2026-12-26', aliases: [], lastUnits: [] };
const change = (item, field, value, side = '') => ({ item, field, how: 'set', value, side });
const card = (draft) => { const r = resolve(draft, ctx); return r.type === 'review' ? r.card.changes.map((c) => `${c.from} → ${c.to}`) : r.type; };
const open = (...changes) => newDraft('changes', { action: 'draft', changes });

describe('plain lines after the menu', () => {
  it('reads what is surely a change, and nothing else', () => {
    expect(editLines('pick 74', 'X')).toEqual([change('X', 'pick', '74')]);
    expect(editLines('change the pick to 74', 'X')).toEqual([change('X', 'pick', '74')]);
    expect(editLines('pick 74, rs 62', 'X').map((c) => [c.field, c.value])).toEqual([['pick', '74'], ['rs', '62']]);
    expect(editLines('weft 30s viscose', 'X')).toEqual([change('X', 'weft_yarn', '30s viscose')]);
    expect(editLines('vatav 3%', 'X')).toEqual([change('X', 'vatav', '3')]);
    for (const m of ['hello', '', 'pick of Moss Crepe 60?', 'pick 74 and make it nicer', 'weft 30s viscose + 40D nylon', 'pick 74, thanks']) expect([m, editLines(m, 'X')]).toEqual([m, null]);
  });
  it('reads a rate with or without its date', () => {
    expect(rateLine('190')).toEqual({ rate: '190', date: '' });
    expect(rateLine('₹190.5/kg')).toEqual({ rate: '190.5', date: '' });
    expect(rateLine('190 per kg from 5 Dec')).toEqual({ rate: '190', date: '5 Dec' });
    for (const m of ['30s viscose is 190', '+5', '190 and 200', 'hello']) expect([m, rateLine(m)]).toEqual([m, null]);
  });
});

describe('an open Changes card', () => {
  it('takes the new value of the same field, and adds another field', () => {
    let d = open(change('Moss Crepe 60', 'pick', '88'));
    d = addToChanges(d, [change('', 'pick', '90')], idx);
    expect(d.raw.changes.map((c) => [c.item, c.field, c.value])).toEqual([['Moss Crepe 60', 'pick', '90']]);
    d = addToChanges(d, [change('', 'price', '40')], idx);
    expect(d.raw.changes.map((c) => [c.field, c.value])).toEqual([['pick', '90'], ['price', '40']]);
    expect(card(d)).toContain('84 → 90');
    expect(card(d)).toHaveLength(2);
  });
  it('is about another item only when the message names one', () => {
    const d = open(change('Moss Crepe 60', 'pick', '88'));
    expect(namesAnother(d, [change('', 'pick', '90')], idx)).toBe(false);
    expect(namesAnother(d, [change('moss crepe 60', 'pick', '90')], idx)).toBe(false);
    expect(namesAnother(d, [change('PV Plain 60', 'pick', '90')], idx)).toBe(true);
  });
  it('a construction card keeps taking its own fields; a yarn name in it is not another item', () => {
    const d = newDraft('fabric', { name: 'Zed Crepe', rs: '60', warp: [], weft: [] });
    expect(namesAnother(d, [change('Zed Crepe', 'pick', '90')], idx)).toBe(false);
    expect(namesAnother(d, [change('30s Viscose', 'weft_yarn', '40D Nylon')], idx)).toBe(false);
    expect(namesAnother(d, [change('PV Plain 60', 'pick', '90')], idx)).toBe(true);
  });
});

describe('the answer to a card that asks for one', () => {
  it('Edit a fabric: the line becomes its Changes card', () => {
    const d = newDraft('changes', { changes: [], _pickFabric: 'f_moss' });
    expect(draftItem(d, idx)).toBe('Moss Crepe 60');
    const next = answerInWords(d, 'pick 74', idx);
    expect(card(next)).toEqual(['84 → 74']);
    expect(next.raw._pickFabric).toBeUndefined();
    expect(answerInWords(d, 'what is its gsm?', idx)).toBeNull(); // the assistant's
  });
  it('Change a yarn rate: the number becomes its rate card', () => {
    const d = newDraft('rates', { rates: [], changes: [], _pickYarn: 'y_vis30' });
    expect(answerInWords(d, '190 from 5 Dec', idx).raw.rates).toEqual([{ yarn: idx.yarnsById.y_vis30.name, rate: '190', date: '5 Dec' }]);
    expect(answerInWords(d, 'hello', idx)).toBeNull();
  });
  it('with the assistant off an open Changes card takes a plain line too; on, it goes to the assistant', () => {
    const d = open(change('Moss Crepe 60', 'pick', '88'));
    expect(answerInWords(d, 'pick 90', idx)).toBeNull();
    expect(answerInWords(d, 'pick 90', idx, { basic: true }).raw.changes.map((c) => c.value)).toEqual(['90']);
    expect(answerInWords(null, 'pick 90', idx, { basic: true })).toBeNull();
  });
  it('a pasted construction, or another quality named on top, never becomes changes to the open one', () => {
    const pasted = 'Quality: Zed Georgette\nWarp: 75D Polyester FDY\nEnds: 6200\nRS: 62\nWeft: 30s Viscose\nPick: 72';
    for (const d of [newDraft('changes', { changes: [], _pickFabric: 'f_moss' }), open(change('Moss Crepe 60', 'pick', '88'))]) {
      for (const m of [pasted, 'quality PV Plain 60\npick 70', 'fabric PV Plain 60', pasted.split('\n').slice(1).join('\n')]) expect([m, answerInWords(d, m, idx, { basic: true })]).toEqual([m, null]);
    }
    const d = newDraft('changes', { changes: [], _pickFabric: 'f_moss' });
    expect(answerInWords(d, 'name Moss Crepe Fine', idx).raw.changes.map((c) => [c.field, c.value])).toEqual([['name', 'Moss Crepe Fine']]);
    expect(answerInWords(d, 'warp 75D Polyester FDY\npick 80', idx).raw.changes).toHaveLength(2);
  });
});
