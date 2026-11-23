/**
 * What the Check monitors found (task 134), for the status icon's *checks failed* state and its
 * popover: each monitor publishes its failing rows (their ids and the words its rows show), and
 * the row a click in the popover asks to select. Never saved: results are recomputed.
 */
import { create } from 'zustand';

export interface FailingRow {
  id: string;
  /** The row's words: its name, or its generated words */
  label: string;
  /** A named row's generated words, shown on hover where the name stands for the row (fix 1) */
  expression?: string;
  /** Not checked (grey), rather than failed (red) */
  notChecked: boolean;
}

interface CheckResultsState {
  /** By Check monitor: the rows that didn't pass */
  failing: Record<string, readonly FailingRow[]>;
  /** A row to select, asked from outside the node (the status popover), with a counter */
  select: { check: string; row: string; seq: number } | null;
  setFailing(check: string, rows: readonly FailingRow[]): void;
  selectRow(check: string, row: string): void;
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
  select: null,
  setFailing(check, rows) {
    if (same(get().failing[check], rows)) return;
    const failing = { ...get().failing };
    if (rows.length) failing[check] = rows;
    else delete failing[check];
    set({ failing });
  },
  selectRow(check, row) {
    set({ select: { check, row, seq: (get().select?.seq ?? 0) + 1 } });
  },
}));
