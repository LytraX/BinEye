/**
 * What the Check monitors found, for the status icon's *checks failed* state and its
 * popover: each monitor publishes its failing rows (their ids and the words its rows show).
 * Never saved: results are recomputed.
 */
import { create } from 'zustand';

export interface FailingRow {
  id: string;
  /** The row's words: its name, or its generated words */
  label: string;
  /** A named row's generated words, shown on hover where the name stands for the row */
  expression?: string;
  /** Not checked (grey), rather than failed (red) */
  notChecked: boolean;
}

interface CheckResultsState {
  /** By Check monitor: the rows that didn't pass */
  failing: Record<string, readonly FailingRow[]>;
  setFailing(check: string, rows: readonly FailingRow[]): void;
  /**
   * Only the monitors of the sheet now shown: node ids are a sheet's own, so another sheet's
   * `n9` may be any node
   */
  keepOnly(checks: ReadonlySet<string>): void;
}

const same = (a: readonly FailingRow[] | undefined, b: readonly FailingRow[]) =>
  !!a &&
  a.length === b.length &&
  a.every(
    (r, i) =>
      r.id === b[i].id &&
      r.label === b[i].label &&
      r.expression === b[i].expression &&
      r.notChecked === b[i].notChecked
  );

export const useCheckResults = create<CheckResultsState>((set, get) => ({
  failing: {},
  setFailing(check, rows) {
    if (same(get().failing[check], rows)) return;
    const failing = { ...get().failing };
    if (rows.length) failing[check] = rows;
    else delete failing[check];
    set({ failing });
  },
  keepOnly(checks) {
    const now = get().failing;
    if (Object.keys(now).every(id => checks.has(id))) return;
    set({ failing: Object.fromEntries(Object.entries(now).filter(([id]) => checks.has(id))) });
  },
}));
