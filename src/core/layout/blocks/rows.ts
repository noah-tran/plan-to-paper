/** A list longer than its rows keeps `rows - 1` entries and reports how many it hides, for a "+N more" row. */
export function capRows<T>(entries: readonly T[], rows: number): { shown: readonly T[]; hidden: number } {
  if (rows < 1) return { shown: [], hidden: entries.length };
  if (entries.length <= rows) return { shown: entries, hidden: 0 };
  return { shown: entries.slice(0, rows - 1), hidden: entries.length - (rows - 1) };
}
