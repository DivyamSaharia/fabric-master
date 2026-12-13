import { describe, it, expect } from 'vitest';
import { buildIndex, num } from './calc.js';
import { computeRows, defaultFilters, activeFilterCount } from './screens/fabrics.jsx';
import { sampleTables } from './sampleData.js';

describe('1.44.2 RS range filter', () => {
  const tables = sampleTables();
  tables.Fabrics.forEach((f, i) => { f.reed_space_in = String(48 + (i % 4) * 8); });
  const idx = buildIndex(tables);
  const all = computeRows(idx, {});
  const rsOf = (r) => Math.round(num(r.fabric.reed_space_in));
  it('keeps only fabrics whose rounded RS is in range; blank sides are open', () => {
    const rs = [...new Set(all.map(rsOf).filter((v) => !Number.isNaN(v)))].sort((a, b) => a - b);
    expect(rs.length).toBeGreaterThan(1);
    const lo = rs[0], hi = rs[0];
    const rows = computeRows(idx, { filters: { ...defaultFilters(), rsMin: String(lo), rsMax: String(hi) } });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => rsOf(r) === lo)).toBe(true);
    const minOnly = computeRows(idx, { filters: { ...defaultFilters(), rsMin: String(rs[1]) } });
    expect(minOnly.every((r) => rsOf(r) >= rs[1])).toBe(true);
    expect(minOnly.length).toBe(all.filter((r) => rsOf(r) >= rs[1]).length);
  });
  it('rounds like the list label: 52.5 counts as 53', () => {
    const t = sampleTables();
    t.Fabrics[0].reed_space_in = '52.5';
    const i2 = buildIndex(t);
    const rows = computeRows(i2, { filters: { ...defaultFilters(), rsMin: '53', rsMax: '53' } });
    expect(rows.some((r) => r.fabric.id === t.Fabrics[0].id)).toBe(true);
  });
  it('counts in the badge; an old saved filter without RS keys still works', () => {
    expect(activeFilterCount({ ...defaultFilters(), rsMax: '60' })).toBe(1);
    const old = { ...defaultFilters() }; delete old.rsMin; delete old.rsMax;
    expect(computeRows(idx, { filters: old }).length).toBe(all.length);
  });
});
