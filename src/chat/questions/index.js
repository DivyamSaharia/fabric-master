// The master-only index (build spec 4.1): the same tables getIndex() reads, with no temporary yarn rates, sale rates,
// TPM deltas or loom RPMs, so every figure a question card shows equals what a screen shows on master data.
// Never pass getIndex() to a card builder.
import { buildIndex } from '../../calc.js';

let memo = { tables: null, mi: null };
export function masterIndex(tables) {
  if (memo.tables !== tables) memo = { tables, mi: buildIndex(tables, {}, {}, { tempDeltas: {}, tempRpms: {} }) };
  return memo.mi;
}

// The raw Fabrics row of a fabric (the shown row carries name + RS; saleHistory and pastRateView read the stored row).
// mi defaults to the last master index built.
export function rowOf(f, mi = memo.mi) {
  if (!f) return f;
  const rows = (mi && mi.tables && mi.tables.Fabrics) || [];
  return rows.find((x) => x.id === f.id) || f;
}
