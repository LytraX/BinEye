/**
 * Repeat on the page (bitsmixer-nodes.md 2.7): which nodes can repeat, a node's mode as
 * the manifest and the engine read it, and applying it to several nodes at once. The pair is the
 * engine's rule (`repeatPair`, op-spec.ts, the same as op_spec.h): bypass's pair, on a pure op.
 * Pure.
 */
import {
  isBypassPair,
  repeatPair,
  type NoRepeat,
  type OpSpec,
} from '@shared/tools/bitsmixer/op-spec';
import type { BmRepeatFacts } from '@shared/tools/bitsmixer/client/types';
import { specOf } from '@/bitsmixer/engine/ops';
import type { BmUiNode, OpNode, RepeatMode } from './types';

export * from '@shared/tools/bitsmixer/projection/repeat-form';
import { DEFAULT_REPEAT } from '@shared/tools/bitsmixer/projection/repeat-form';

/**
 * The mode *Repeat…* starts from: until it fails on an op some inputs fail (a
 * decoder), else N times with N = 2 (an encoder never fails, so it would run to its limit)
 */
export function defaultRepeat(spec: OpSpec | undefined): RepeatMode {
  if (!spec || spec.failsOnInput) return DEFAULT_REPEAT;
  return { ...DEFAULT_REPEAT, until: 'count', max: 2 };
}

/** *Until it fails* is offered: the op fails on some inputs (`failsOnInput`) */
export function untilFailsOffered(spec: OpSpec | undefined): boolean {
  return !spec || spec.failsOnInput;
}

/** Why the node's op can't repeat; null when it can, or for a node that isn't an op */
export function noRepeatOf(node: BmUiNode | undefined): NoRepeat | null {
  if (node?.kind !== 'op') return null;
  const spec = specOf(node.op);
  if (!spec) return { kind: 'ports' };
  const p = repeatPair(spec);
  return isBypassPair(p) ? null : p;
}

/** The node is an op that can repeat */
export function canRepeat(node: BmUiNode | undefined): node is OpNode {
  return node?.kind === 'op' && specOf(node.op) !== undefined && noRepeatOf(node) === null;
}

/** A node repeating that can't (a hand edit, a later spec): it shows the engine's error */
export function brokenRepeat(node: BmUiNode | undefined): boolean {
  return node?.kind === 'op' && node.repeat !== undefined && !canRepeat(node);
}

/** The node repeats, and it can: bypass wins, so a bypassed node doesn't */
export function repeating(node: BmUiNode | undefined): node is OpNode & { repeat: RepeatMode } {
  return canRepeat(node) && node.repeat !== undefined && node.bypass !== true;
}

/** What applying repeat to a set of nodes does: the ones changed, and those skipped */
export interface RepeatApply {
  ids: string[];
  /** Nodes that can't repeat (not ops, or ops without a pair), left as they are */
  skipped: number;
}

/**
 * Repeat on a selection: the nodes that can repeat get it; the others are skipped, and counted
 * for the notice. Removing it takes it off every selected node that has it, a broken one too.
 */
export function repeatApply(nodes: readonly BmUiNode[], on: boolean): RepeatApply {
  if (on) {
    const able = nodes.filter(canRepeat);
    return { ids: able.map(n => n.id), skipped: nodes.length - able.length };
  }
  const ids = nodes.filter(n => n.kind === 'op' && n.repeat !== undefined).map(n => n.id);
  return { ids, skipped: 0 };
}

/** The pass a result shows: its number and the passes that count, once the run has ended */
export interface PassNote {
  pass: number;
  of: number;
  /** `pass` named a pass past the last: the last is shown */
  past: boolean;
}

/** "pass 2 of 3" for the strip: only when the node gives a pass other than the last */
export function passNote(facts: BmRepeatFacts | undefined): PassNote | null {
  if (!facts || facts.last === undefined || facts.output === undefined) return null;
  if (facts.past) return { pass: facts.last, of: facts.last, past: true };
  if (facts.output === facts.last) return null;
  return { pass: facts.output, of: facts.last, past: false };
}
