/**
 * Repeat (bitsmixer-nodes.md 2.7): which nodes can repeat, a node's mode as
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
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { chainPair, chainPorts } from '@shared/tools/bitsmixer/projection/chain-interface';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { chainRefOf, versionKey } from '@shared/tools/bitsmixer/chain-edit';
import type {
  BmUiNode,
  ChainNode,
  OpNode,
  RepeatMode,
} from '@shared/tools/bitsmixer/projection/sheet';

import {
  DEFAULT_REPEAT,
  REPEAT_MAX_LIMIT,
  REPEAT_SIZE_LIMIT,
  REPEAT_SIZE_MIN,
} from '@shared/tools/bitsmixer/projection/repeat-form';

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

/**
 * A chain fails on some inputs: an op inside it, at any depth, does (`failsOnInput`), and isn't
 * bypassed. What *Until it fails* on a chain needs (bitsmixer-chains.md 3.3), the engine's
 * `chainFailsOnInput`. `pool`: the versions a nested chain is found among
 */
export function chainFailsOnInput(definition: ChainDoc, pool: readonly ChainDoc[]): boolean {
  const byKey = new Map(pool.map(v => [versionKey(v), v]));
  const seen = new Set<string>();
  const walk = (version: ChainDoc): boolean => {
    const key = versionKey(version);
    if (seen.has(key)) return false;
    seen.add(key);
    return version.sheet.nodes.some(node => {
      if ('bypass' in node && node.bypass === true) return false;
      if (node.type === 'op' && typeof node.op === 'string') {
        return specOf(node.op)?.failsOnInput === true;
      }
      const ref = chainRefOf(node);
      const child = ref && byKey.get(versionKey(ref));
      return !!child && walk(child);
    });
  };
  return walk(definition);
}

/** *Repeat…*'s first mode on a chain: until it fails when something inside fails, else 2 times */
export function defaultChainRepeat(definition: ChainDoc, pool: readonly ChainDoc[]): RepeatMode {
  if (chainFailsOnInput(definition, pool)) return DEFAULT_REPEAT;
  return { ...DEFAULT_REPEAT, until: 'count', max: 2 };
}

/** *Until it fails* is offered for a node: something in it fails on some inputs */
export function failsOffered(node: OpNode | ChainNode, pool: readonly ChainDoc[]): boolean {
  return node.kind === 'chain'
    ? chainFailsOnInput(node.definition, pool)
    : untilFailsOffered(specOf(node.op));
}

/** *Stop at readable text* is offered for a node: what it repeats is bytes or a text */
export function textOffered(node: OpNode | ChainNode): boolean {
  let type: string | undefined;
  if (node.kind === 'chain') {
    const to = chainPair(node.definition)?.to;
    type = chainPorts(node.definition).outputs.find(p => p.port === to)?.valueType;
  } else {
    const spec = specOf(node.op);
    const pair = spec && repeatPair(spec);
    if (pair && isBypassPair(pair)) type = spec.outputs.find(p => p.id === pair.to)?.type;
  }
  return type === 'bytes' || type === 'text';
}

/** A field of a mode the popover doesn't give for the node, and the values it does */
export interface RepeatProblem {
  field: 'until' | 'neverFails' | 'max' | 'maxSize' | 'pass' | 'text' | 'noText';
  min?: number;
  max?: number;
}

/** The first of a mode's fields the popover wouldn't set on the node, or null */
export function repeatProblem(
  node: OpNode | ChainNode,
  mode: { [F in keyof RepeatMode]?: unknown },
  pool: readonly ChainDoc[]
): RepeatProblem | null {
  const { until, max, maxSize, pass, text } = mode;
  const whole = (value: unknown, least: number, most: number) =>
    Number.isInteger(value) && (value as number) >= least && (value as number) <= most;
  if (until !== undefined && until !== 'fails' && until !== 'same' && until !== 'count')
    return { field: 'until' };
  if (until === 'fails' && !failsOffered(node, pool)) return { field: 'neverFails' };
  if (max !== undefined && !whole(max, 1, REPEAT_MAX_LIMIT))
    return { field: 'max', min: 1, max: REPEAT_MAX_LIMIT };
  if (maxSize !== undefined && !whole(maxSize, REPEAT_SIZE_MIN, REPEAT_SIZE_LIMIT))
    return { field: 'maxSize', min: REPEAT_SIZE_MIN, max: REPEAT_SIZE_LIMIT };
  if (pass !== undefined && pass !== 'last' && !whole(pass, 1, REPEAT_MAX_LIMIT))
    return { field: 'pass', min: 1, max: REPEAT_MAX_LIMIT };
  if (text !== undefined && typeof text !== 'boolean') return { field: 'text' };
  return text === true && !textOffered(node) ? { field: 'noText' } : null;
}

/** Why the node's op can't repeat; null when it can, or for a node that isn't an op */
export function noRepeatOf(node: BmUiNode | undefined): NoRepeat | null {
  // A chain: its definition's pair (bypass's), named in its properties or inferred
  if (node?.kind === 'chain') return chainPair(node.definition) ? null : { kind: 'ports' };
  if (node?.kind !== 'op') return null;
  const spec = specOf(node.op);
  if (!spec) return { kind: 'ports' };
  const p = repeatPair(spec);
  return isBypassPair(p) ? null : p;
}

/** The node is an op or a chain instance that can repeat */
export function canRepeat(node: BmUiNode | undefined): node is OpNode | ChainNode {
  if (node?.kind === 'chain') return noRepeatOf(node) === null;
  return node?.kind === 'op' && specOf(node.op) !== undefined && noRepeatOf(node) === null;
}

/** A node repeating that can't (a hand edit, a later spec): it shows the engine's error */
export function brokenRepeat(node: BmUiNode | undefined): boolean {
  return (
    (node?.kind === 'op' || node?.kind === 'chain') && node.repeat !== undefined && !canRepeat(node)
  );
}

/** The node repeats, and it can: bypass wins, so a bypassed node doesn't */
export function repeating(
  node: BmUiNode | undefined
): node is (OpNode | ChainNode) & { repeat: RepeatMode } {
  if (!canRepeat(node) || node.repeat === undefined) return false;
  return node.kind === 'op' ? node.bypass !== true : node.raw.bypass !== true;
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
  const ids = nodes
    .filter(n => (n.kind === 'op' || n.kind === 'chain') && n.repeat !== undefined)
    .map(n => n.id);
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
