// v19 end gate (12 Dec): a short what-if the AI read as an edit of one fabric asks "Change it, or see what happens?"
// (ChatKeys.whatIfAsk); a message that asks for a change, or a field with no what-if, goes to the Changes card as before.
import { describe, it, expect } from 'vitest';
import { checkProposal, whatIfAsk } from './keys.js';

const edit = (item, field, value, how = 'set') => checkProposal({ action: 'draft', changes: [{ item, field, how, value, side: '' }] }).proposal;

describe('whatIfAsk', () => {
  it('the four live shapes, with demo names, ask', () => {
    expect(whatIfAsk(edit('Poly Crepe (54) 60', 'price', '₹62'), 'Poly Crepe (54) 60 at ₹62')).toEqual({ type: 'F7', fabric: 'Poly Crepe (54) 60', field: '', value: '₹62', width: '' });
    expect(whatIfAsk(edit('New Silk 48', 'loom_rpm', '650'), 'New Silk 48 650 RPM')).toMatchObject({ type: 'F9', fabric: 'New Silk 48', value: '650', width: '190' });
    expect(whatIfAsk(edit('Moss (30s) (demo) 60', 'loom_rpm', '700'), 'Moss (30s) (demo) 60 at 700 RPM on 190 cm looms')).toMatchObject({ type: 'F9', width: '190' });
    expect(whatIfAsk(edit('Georgette (60s) 60', 'vatav', '3%'), 'Georgette (60s) 60 VATAV 3%')).toMatchObject({ type: 'F10', field: 'vatav', value: '3%' });
    expect(whatIfAsk(edit('Poly Crepe 60', 'loom_rpm_dp', '600'), 'Poly Crepe 60 at 600 rpm')).toMatchObject({ type: 'F9', width: '280' });
  });
  it('a change word, a date, a difference or a field with no what-if → null', () => {
    expect(whatIfAsk(edit('Poly Crepe 60', 'price', '62'), 'set Poly Crepe 60 price 62')).toBe(null);
    expect(whatIfAsk(edit('Poly Crepe 60', 'price', '62'), 'Poly Crepe 60 price 62 kar do')).toBe(null);
    expect(whatIfAsk(edit('Poly Crepe 60', 'price', '62'), 'Poly Crepe 60 price 62 from 5 Dec')).toBe(null);
    expect(whatIfAsk(edit('Poly Crepe 60', 'pick', '78'), 'pick 78 for Poly Crepe 60')).toBe(null);
    expect(whatIfAsk(edit('Poly Crepe 60', 'price', '+5', 'add'), 'Poly Crepe 60 price +5')).toBe(null);
    expect(whatIfAsk(edit('Poly Crepe 60', 'price', '62'), 'Poly Crepe 60 ka naya rate 62')).toBe(null);
    expect(whatIfAsk(edit('Poly Crepe 60', 'price', '62'), 'make Poly Crepe 60 62')).toBe(null);
  });
  it('anything but one plain edit of one fabric → null', () => {
    const two = checkProposal({ action: 'draft', changes: [{ item: 'Poly Crepe 60', field: 'price', how: 'set', value: '62' }, { item: 'Poly Crepe 60', field: 'vatav', how: 'set', value: '3' }] }).proposal;
    expect(whatIfAsk(two, 'Poly Crepe 60 62 vatav 3')).toBe(null);
    expect(whatIfAsk(checkProposal({ action: 'rates', rates: [{ yarn: '75D', rate: '120', date: '' }] }).proposal, '75D 120')).toBe(null);
    expect(whatIfAsk(null, 'x')).toBe(null);
  });
});
