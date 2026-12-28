/**
 * Highlighting between a Tree monitor or an Image view and the hex and text monitors (part 5;
 * bitsmixer-nodes.md 5.4; UI.md, "Highlighting"):
 * - **range:** the Tree monitor's selected row's bytes. Every hex and text monitor showing one of
 *   `values` (the engine nodes whose bytes the offsets are in: the record, and the bytes it was
 *   parsed from, which a record starts with) scrolls to it and marks it. An Image view's selected
 *   pixel does the same with the bytes that hold it;
 * - **pick:** a byte clicked in a hex monitor showing one of `values`: the Tree monitor selects the
 *   deepest row that holds it, and an Image view the pixel.
 * - **matches**: while a Query node's field has the focus, its matches. Every Tree
 *   monitor showing a record whose offsets are the query's (`recordSources`) marks their rows and
 *   opens its folds to the first; the hex and text monitors show the first through `range`.
 * View state, never saved.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { parserOpIds } from '@shared/tools/bitsmixer/ops';
import type { BmSheet } from '@shared/tools/bitsmixer/projection/sheet';
import { MONITOR_IN } from '@shared/tools/bitsmixer/projection/sheet';

/** The ops whose output record shares its input record's offsets (a query's matches) */
const SHARING_OPS = new Set(['record.path.query']);
/**
 * The parsers: a record starts with the bytes they read. From the op specs, so no parser is left
 * out
 */
let parsers: ReadonlySet<string> | null = null;
function isParser(op: string): boolean {
  parsers ??= parserOpIds();
  return parsers.has(op);
}

/**
 * The engine nodes whose values a record's offsets are in: the
 * record's own node; through a Query, the record it read (the same source, shared); through Parse
 * JSON, the bytes it parsed (a record starts with them). A pin's sub-record has offsets of its own:
 * the walk stops there. Wires from a Tree monitor's pin aren't followed.
 */
export function recordSources(sheet: BmSheet, endNode: string | null): string[] {
  const out: string[] = [];
  let at = endNode;
  for (let guard = 0; at && guard < 64; guard++) {
    out.push(at);
    const n = sheet.nodes.find(x => x.id === at);
    if (n?.kind !== 'op' || (!isParser(n.op) && !SHARING_OPS.has(n.op))) break;
    const e = sheet.edges.find(x => x.to.node === n.id && x.to.port === 'in');
    const from = e ? sheet.nodes.find(x => x.id === e.from.node) : undefined;
    if (!e || !from || from.kind === 'monitor.tree') break;
    at = e.from.node;
  }
  return out;
}

/** A Tree monitor's input end, for recordSources: what's wired into its input */
export function monitorInput(sheet: BmSheet, monitor: string): string | null {
  return (
    sheet.edges.find(e => e.to.node === monitor && e.to.port === MONITOR_IN)?.from.node ?? null
  );
}

/** A Query node's matches, while its field has the focus */
export interface QueryMatches {
  /** The Query node */
  query: string;
  /** The engine nodes whose values the matches' offsets are in */
  values: readonly string[];
  /** The first matches' ranges, as `offset:length` (at most MATCHES_MARKED) */
  keys: ReadonlySet<string>;
  /** The first match's range: the Tree monitors open their folds to it */
  first: { offset: number; length: number } | null;
}

/** How many matches the Tree monitors mark (the first ones; the count says how many in all) */
export const MATCHES_MARKED = 4096;

export function matchKey(offset: number, length: number): string {
  return `${offset}:${length}`;
}

export interface HighlightRange {
  /** The engine nodes whose values the offsets are in, or single outputs of them (`outputValue`) */
  values: readonly string[];
  offset: number;
  length: number;
  /** The view it comes from (or a parser whose error is at that byte) */
  tree: string;
}

/**
 * One output's value in a range's `values`. A node's name there stands for all its outputs; an image
 * and its palette, or a file's image and its bytes, have offsets of their own
 */
export const outputValue = (node: string, port: string): string => `${node}:${port}`;

/** The range in the value that a node's output gives */
export function useRangeIn(node: string | null, port: string | undefined): HighlightRange | null {
  return useHighlight(({ range }) =>
    node &&
    (range?.values.includes(node) || (port && range?.values.includes(outputValue(node, port))))
      ? range
      : null
  );
}

export interface Pick {
  /** The engine node of the value the byte is in */
  value: string;
  /** Its output that gives the value */
  port?: string;
  offset: number;
  /** Counts picks, so the same byte picked again is a new pick */
  seq: number;
}

interface HighlightState {
  range: HighlightRange | null;
  pick: Pick | null;
  matches: QueryMatches | null;
  setRange(range: HighlightRange | null): void;
  pickByte(value: string, offset: number, port?: string): void;
  setMatches(matches: QueryMatches | null): void;
}

export const useHighlight = create<HighlightState>((set, get) => ({
  range: null,
  pick: null,
  matches: null,
  setRange(range) {
    set({ range });
  },
  setMatches(matches) {
    set({ matches });
  },
  pickByte(value, offset, port) {
    set({ pick: { value, port, offset, seq: (get().pick?.seq ?? 0) + 1 } });
  },
}));

/** The marks that `node` made in the other views go when it does */
export function useMarksGoWith(node: string): void {
  useEffect(
    () => () => {
      const h = useHighlight.getState();
      if (h.range?.tree === node) h.setRange(null);
      if (h.matches?.query === node) h.setMatches(null);
    },
    [node]
  );
}
