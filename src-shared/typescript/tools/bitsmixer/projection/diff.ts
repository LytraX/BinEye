/**
 * The Diff monitor's hidden ops (UI.md, "The Diff monitor"): what each of its two values is read
 * as, which diff runs, and the ops the engine runs for it. Pure, so it's tested whole; the graph's
 * projection adds the ops and the view reads the same sides from them.
 *
 * - **A side** is the value wired into `a` or `b`: a text as it is (UTF-8), a record as its JSON
 *   (the hidden Format JSON a Text view shows), bytes as they are. A list, a number or a bool isn't
 *   compared: the view says so, and there are no ops.
 * - **Which diff:** the node's mode, or Auto: Lines when both values read as text, else Bytes.
 *   Two texts are text; a side of bytes gets a hidden Detect encoding (`<id>~a~detect`), and in
 *   Auto both diffs are projected, each gated by the detections' verdicts (`found`): the one not
 *   chosen reads nothing. The graph's shape never depends on a value, so a Diff gives the same
 *   outputs shown or not, in a chain's definition and in an instance never opened.
 * - **Lines** (`<id>~diff`, text.diff.lines) reads each side's own bytes in its detected encoding
 *   (wired into encodingA / encodingB), no decoded copy; each side's line index (`<id>~a~lines`)
 *   gives the view its line numbers, in the same encoding. **Bytes** (`<id>~bytes`,
 *   bytes.diff.ranges) compares the sides' bytes (a text's UTF-8 bytes).
 * - **The outputs** *same* and *changes* are always `<id>~pick`'s (text.diff.pick): the line diff's
 *   when it ran, else the byte diff's; its `lines` output tells the view which. *patch* is
 *   `<id>~patch`'s (text.diff.patch), always there, so a wire from it says in words why there is no
 *   patch in Bytes; it runs only when something reads it. The view's Copy and Save read one of
 *   their own (`<id>~copy`), with the names of A's and B's nodes, there while they read it.
 */
import type { BmNode, BmParam, BmWire } from '../client/types';
import { isList } from '../list-types';
import { copyNodeId, lineIndexId } from './hidden-ids';
import { DIFF_PATCH, type DiffMode, type DiffMonitorNode } from './sheet';

export const DIFF_LINES_OP = 'text.diff.lines';
export const DIFF_BYTES_OP = 'bytes.diff.ranges';
export const DIFF_PICK_OP = 'text.diff.pick';
export const DIFF_PATCH_OP = 'text.diff.patch';
export const DIFF_DETECT_OP = 'text.encoding.detect';
export const DIFF_TEXT_INDEX_OP = 'text.lines.index';
export const DIFF_BYTES_INDEX_OP = 'bytes.lines.index';
/** The line diff's budget of changed lines */
export const DIFF_BUDGET = 10000;

export type DiffSide = 'a' | 'b';
export const DIFF_SIDES: readonly DiffSide[] = ['a', 'b'];
const GATE: Record<DiffSide, string> = { a: 'textA', b: 'textB' };
const ENCODING: Record<DiffSide, string> = { a: 'encodingA', b: 'encodingB' };

/** The engine's id of a Diff monitor's line diff */
export function diffNodeId(monitor: string): string {
  return `${monitor}~diff`;
}

/** The engine's id of a Diff monitor's byte diff */
export function diffBytesId(monitor: string): string {
  return `${monitor}~bytes`;
}

/** The engine's id of a Diff monitor's outputs */
export function diffPickId(monitor: string): string {
  return `${monitor}~pick`;
}

/** The engine's id of a Diff monitor's patch */
export function diffPatchId(monitor: string): string {
  return `${monitor}~patch`;
}

/** The names of A and B in a patch's first two lines */
export type PatchNames = Record<DiffSide, string>;

/** A side's key: the prefix of its hidden ops */
export function diffSideKey(monitor: string, side: DiffSide): string {
  return `${monitor}~${side}`;
}

export function diffDetectId(monitor: string, side: DiffSide): string {
  return `${diffSideKey(monitor, side)}~detect`;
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
  /** The value the diffs and the view read (`node.port`) */
  end: string;
  /** Bytes read as lines: a hidden Detect encoding names their encoding (and, in Auto, says
   * whether they read as text) */
  detect: boolean;
}

/** Which diff runs: one, or (Auto with a side of bytes) both, gated by the detections */
export type DiffRun = DiffMode | 'auto';

export interface DiffPlan {
  /** null: no diff (an input missing, a type it doesn't compare) */
  run: DiffRun | null;
  /** Why there's no diff: a side's type it doesn't compare, or a side not wired */
  waiting?: 'other' | 'missing';
  sides: Partial<Record<DiffSide, DiffSidePlan>>;
}

/** Which diff runs and each side's reading, from the node and its sides */
export function diffPlan(
  node: DiffMonitorNode,
  input: (side: DiffSide) => DiffSideInput
): DiffPlan {
  const ins = { a: input('a'), b: input('b') };
  if (DIFF_SIDES.some(s => ins[s].kind === 'other' && ins[s].end))
    return { run: null, waiting: 'other', sides: {} };
  const anyBytes = DIFF_SIDES.some(s => ins[s].kind === 'bytes');
  // Auto on two texts (records as their JSON) is Lines: nothing to detect
  const run: DiffRun = node.mode ?? (anyBytes ? 'auto' : 'lines');
  const sides: Partial<Record<DiffSide, DiffSidePlan>> = {};
  for (const s of DIFF_SIDES) {
    const i = ins[s];
    if (i.end && i.kind !== 'other')
      sides[s] = { end: i.end, detect: run !== 'bytes' && i.kind === 'bytes' };
  }
  if (!sides.a || !sides.b) return { run: null, waiting: 'missing', sides };
  return { run, sides };
}

/** The line diff's parameters */
export function diffParams(node: DiffMonitorNode): Record<string, BmParam> {
  return {
    unit: 'byte',
    ignoreWhitespace: node.ignoreWhitespace,
    ignoreCase: node.ignoreCase,
    ignoreLineEndings: !node.compareLineEndings,
    budget: DIFF_BUDGET,
  };
}

/** The hidden ops of a plan */
export function diffGraph(
  node: DiffMonitorNode,
  plan: DiffPlan,
  versionOf: (op: string) => number | undefined,
  copyNames?: PatchNames
): { nodes: Record<string, BmNode>; wires: BmWire[] } {
  const nodes: Record<string, BmNode> = {};
  const wires: BmWire[] = [];
  const op = (id: string, name: string, params: Record<string, BmParam>) => {
    const v = versionOf(name);
    nodes[id] = { type: 'op', op: name, ...(v !== undefined ? { opVersion: v } : {}), params };
  };
  if (!plan.run) return { nodes, wires };
  const lines = plan.run !== 'bytes';
  const bytes = plan.run !== 'lines';
  const gated = plan.run === 'auto';
  const pick = diffPickId(node.id);
  op(pick, DIFF_PICK_OP, {});
  const patches = [diffPatchId(node.id)];
  op(patches[0], DIFF_PATCH_OP, {});
  if (copyNames && lines) {
    patches.push(copyNodeId(node.id));
    op(patches[1], DIFF_PATCH_OP, { nameA: copyNames.a, nameB: copyNames.b });
  }
  if (lines) {
    const diff = diffNodeId(node.id);
    op(diff, DIFF_LINES_OP, diffParams(node));
    wires.push({ from: `${diff}.same`, to: `${pick}.linesSame` });
    wires.push({ from: `${diff}.changes`, to: `${pick}.linesChanges` });
    for (const patch of patches) {
      wires.push({ from: `${diff}.out`, to: `${patch}.hunks` });
      wires.push({ from: `${diff}.summary`, to: `${patch}.summary` });
    }
  }
  if (bytes) {
    const diff = diffBytesId(node.id);
    op(diff, DIFF_BYTES_OP, {});
    wires.push({ from: `${diff}.same`, to: `${pick}.bytesSame` });
    wires.push({ from: `${diff}.changes`, to: `${pick}.bytesChanges` });
  }
  for (const s of DIFF_SIDES) {
    const p = plan.sides[s];
    if (!p) continue;
    const detect = diffDetectId(node.id, s);
    if (p.detect) {
      op(detect, DIFF_DETECT_OP, {});
      wires.push({ from: p.end, to: `${detect}.in` });
    }
    for (const patch of patches) {
      wires.push({ from: p.end, to: `${patch}.${s}` });
      if (p.detect) wires.push({ from: `${detect}.encoding`, to: `${patch}.${ENCODING[s]}` });
    }
    if (lines) {
      const diff = diffNodeId(node.id);
      wires.push({ from: p.end, to: `${diff}.${s}` });
      const index = diffLinesId(node.id, s);
      if (p.detect) {
        wires.push({ from: `${detect}.encoding`, to: `${diff}.${ENCODING[s]}` });
        op(index, DIFF_BYTES_INDEX_OP, { unit: 'byte' });
        wires.push({ from: `${detect}.encoding`, to: `${index}.encoding` });
      } else {
        op(index, DIFF_TEXT_INDEX_OP, { unit: 'byte' });
      }
      wires.push({ from: p.end, to: `${index}.in` });
    }
    if (bytes) wires.push({ from: p.end, to: `${diffBytesId(node.id)}.${s}` });
    if (gated && p.detect) {
      for (const to of [diffNodeId(node.id), diffBytesId(node.id), pick, ...patches])
        wires.push({ from: `${detect}.found`, to: `${to}.${GATE[s]}` });
    }
  }
  return { nodes, wires };
}

/** Where a Diff monitor's output is in the engine: its pick's, or its patch's */
export function diffOutputEnd(monitor: string, port: string): { node: string; port: string } {
  if (port === DIFF_PATCH) return { node: diffPatchId(monitor), port: 'out' };
  return { node: diffPickId(monitor), port };
}

/** The hidden op whose values are the outputs: its strip is asked, as a view of one waits for it */
export const isDiffPickNode = (id: string): boolean => id.endsWith('~pick');

/** The Diff monitor whose patch this hidden op is; null: it's no patch */
export function diffPatchOwner(id: string): string | null {
  return id.endsWith('~patch') ? id.slice(0, -'~patch'.length) : null;
}

/** A Diff monitor's hidden ops, by id: their results are kept while it's there */
export function diffHiddenIds(monitor: string): string[] {
  return [
    diffNodeId(monitor),
    diffBytesId(monitor),
    diffPickId(monitor),
    diffPatchId(monitor),
    ...DIFF_SIDES.flatMap(s => [diffDetectId(monitor, s), diffLinesId(monitor, s)]),
  ];
}

/** The hidden diffs whose run is the monitor's own (its ring, its Cancel) */
export function diffRunIds(monitor: string): string[] {
  return [diffNodeId(monitor), diffBytesId(monitor)];
}
