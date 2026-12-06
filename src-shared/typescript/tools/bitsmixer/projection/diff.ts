/**
 * The Diff monitor's hidden ops (UI.md, "The Diff monitor"): what each of its two values is read
 * as, which mode it runs in, and the ops the engine runs for it. Pure, so it's tested whole; the
 * graph's projection adds the ops and the view reads the same sides from them.
 *
 * - **A side** is the value wired into `a` or `b`: a text as it is (UTF-8), a record as its JSON
 *   (the hidden Format JSON a Text view shows), bytes as they are. A list, a number or a bool isn't
 *   compared: the view says so, and there are no ops.
 * - **The mode:** the node's, or Auto's from the sides' types alone: Bytes when both are bytes,
 *   else Lines. Nothing a view finds changes it, so a Diff gives the same outputs shown or not,
 *   in a chain's definition and in an instance never opened.
 * - **Lines** runs on UTF-8: a side of bytes gets a hidden Decode text on Detect
 *   (`<id>~a~decode`), the engine's own pick of its encoding; the diff (`<id>~diff`,
 *   text.diff.lines) and, for the view's line numbers, each side's line index (`<id>~a~lines`).
 *   **Bytes** runs the byte diff (bytes.diff.ranges) on the sides' bytes (a text's UTF-8 bytes).
 */
import type { BmNode, BmParam, BmWire } from '../client/types';
import { isList } from '../list-types';
import { lineIndexId } from './hidden-ids';
import type { DiffMode, DiffMonitorNode } from './sheet';

export const DIFF_LINES_OP = 'text.diff.lines';
export const DIFF_BYTES_OP = 'bytes.diff.ranges';
export const DIFF_DECODE_OP = 'text.encoding.decode';
export const DIFF_INDEX_OP = 'text.lines.index';
/** A Decode text's encoding that the engine picks from the bytes */
export const DIFF_DETECT = 'detect';
/** The line diff's budget of changed lines */
export const DIFF_BUDGET = 10000;

export type DiffSide = 'a' | 'b';
export const DIFF_SIDES: readonly DiffSide[] = ['a', 'b'];

/** The engine's id of a Diff monitor's diff */
export function diffNodeId(monitor: string): string {
  return `${monitor}~diff`;
}

/** A side's key: the prefix of its hidden ops */
export function diffSideKey(monitor: string, side: DiffSide): string {
  return `${monitor}~${side}`;
}

export function diffDecodeId(monitor: string, side: DiffSide): string {
  return `${diffSideKey(monitor, side)}~decode`;
}

export function diffLinesId(monitor: string, side: DiffSide): string {
  return lineIndexId(diffSideKey(monitor, side));
}

/** What a side's wire carries, as the Diff reads it */
export type DiffValueKind = 'text' | 'bytes' | 'record' | 'other';

export function diffValueKind(type: string | undefined): DiffValueKind {
  if (!type || isList(type)) return 'other';
  if (type === 'text' || type === 'bytes' || type === 'record') return type;
  return 'other';
}

/** A side as the projection sees it */
export interface DiffSideInput {
  kind: DiffValueKind;
  /** Its value in the engine (`node.port`): the wire's start, or a record's JSON; null: none */
  end: string | null;
}

/** A side as the diff reads it, and the view with it */
export interface DiffSidePlan {
  /** The value the diff and the view read (`node.port`) */
  end: string;
  /** Lines on bytes: a hidden Decode text on Detect reads them */
  decode: boolean;
}

export interface DiffPlan {
  /** null: no diff (an input missing, a type it doesn't compare) */
  mode: DiffMode | null;
  /** Why there's no mode: a side's type it doesn't compare, or a side not wired */
  waiting?: 'other' | 'missing';
  sides: Partial<Record<DiffSide, DiffSidePlan>>;
}

/** The mode and each side's reading, from the node and its sides */
export function diffPlan(
  node: DiffMonitorNode,
  input: (side: DiffSide) => DiffSideInput
): DiffPlan {
  const ins = { a: input('a'), b: input('b') };
  if (DIFF_SIDES.some(s => ins[s].kind === 'other' && ins[s].end))
    return { mode: null, waiting: 'other', sides: {} };
  const mode: DiffMode =
    node.mode ?? (ins.a.kind === 'bytes' && ins.b.kind === 'bytes' ? 'bytes' : 'lines');
  const sides: Partial<Record<DiffSide, DiffSidePlan>> = {};
  for (const s of DIFF_SIDES) {
    const i = ins[s];
    if (i.end && i.kind !== 'other')
      sides[s] = { end: i.end, decode: mode === 'lines' && i.kind === 'bytes' };
  }
  if (!sides.a || !sides.b) return { mode: null, waiting: 'missing', sides };
  return { mode, sides };
}

/** The engine's end of a side as the diff reads it: its own value, or its hidden Decode text */
export function diffSideEnd(monitor: string, side: DiffSide, plan: DiffPlan): string | null {
  const p = plan.sides[side];
  if (!p) return null;
  return p.decode ? `${diffDecodeId(monitor, side)}.out` : p.end;
}

/** The diff op's parameters */
export function diffParams(node: DiffMonitorNode, mode: DiffMode): Record<string, BmParam> {
  return mode === 'lines'
    ? {
        unit: 'byte',
        ignoreWhitespace: node.ignoreWhitespace,
        ignoreCase: node.ignoreCase,
        ignoreLineEndings: !node.compareLineEndings,
        budget: DIFF_BUDGET,
      }
    : {};
}

/** The hidden ops of a plan */
export function diffGraph(
  node: DiffMonitorNode,
  plan: DiffPlan,
  versionOf: (op: string) => number | undefined
): { nodes: Record<string, BmNode>; wires: BmWire[] } {
  const nodes: Record<string, BmNode> = {};
  const wires: BmWire[] = [];
  const op = (id: string, name: string, params: Record<string, BmParam>) => {
    const v = versionOf(name);
    nodes[id] = { type: 'op', op: name, ...(v !== undefined ? { opVersion: v } : {}), params };
  };
  if (!plan.mode) return { nodes, wires };
  const diff = diffNodeId(node.id);
  op(diff, plan.mode === 'lines' ? DIFF_LINES_OP : DIFF_BYTES_OP, diffParams(node, plan.mode));
  for (const s of DIFF_SIDES) {
    const p = plan.sides[s];
    if (!p) continue;
    if (p.decode) {
      op(diffDecodeId(node.id, s), DIFF_DECODE_OP, { encoding: DIFF_DETECT });
      wires.push({ from: p.end, to: `${diffDecodeId(node.id, s)}.in` });
    }
    const end = p.decode ? `${diffDecodeId(node.id, s)}.out` : p.end;
    wires.push({ from: end, to: `${diff}.${s}` });
    if (plan.mode === 'lines') {
      op(diffLinesId(node.id, s), DIFF_INDEX_OP, { unit: 'byte' });
      wires.push({ from: end, to: `${diffLinesId(node.id, s)}.in` });
    }
  }
  return { nodes, wires };
}

/** Where the Diff monitor's outputs are in the engine: its diff's */
export function diffOutputEnd(monitor: string, port: string): { node: string; port: string } {
  return { node: diffNodeId(monitor), port };
}

/** A Diff monitor's hidden ops, by id: their results are kept while it's there */
export function diffHiddenIds(monitor: string): string[] {
  return [
    diffNodeId(monitor),
    ...DIFF_SIDES.flatMap(s => [diffDecodeId(monitor, s), diffLinesId(monitor, s)]),
  ];
}
