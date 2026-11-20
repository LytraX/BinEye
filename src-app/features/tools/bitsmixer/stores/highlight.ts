/**
 * Highlighting between a Tree monitor and the hex and text monitors (task 120, part 5;
 * bitsmixer-nodes.md 5.4; UI.md, "Highlighting"):
 * - **range:** the Tree monitor's selected row's bytes. Every hex and text monitor showing one of
 *   `values` (the engine nodes whose bytes the offsets are in: the record, and the bytes it was
 *   parsed from, which a record starts with) scrolls to it and marks it;
 * - **pick:** a byte clicked in a hex monitor showing one of `values`: the Tree monitor selects the
 *   deepest row that holds it.
 * View state, never saved.
 */
import { create } from 'zustand';

export interface HighlightRange {
  /** The engine nodes whose values the offsets are in */
  values: readonly string[];
  offset: number;
  length: number;
  /** The Tree monitor it comes from */
  tree: string;
}

export interface Pick {
  /** The engine node of the value the byte is in */
  value: string;
  offset: number;
  /** Counts picks, so the same byte picked again is a new pick */
  seq: number;
}

interface HighlightState {
  range: HighlightRange | null;
  pick: Pick | null;
  setRange(range: HighlightRange | null): void;
  pickByte(value: string, offset: number): void;
}

export const useHighlight = create<HighlightState>((set, get) => ({
  range: null,
  pick: null,
  setRange(range) {
    set({ range });
  },
  pickByte(value, offset) {
    set({ pick: { value, offset, seq: (get().pick?.seq ?? 0) + 1 } });
  },
}));
