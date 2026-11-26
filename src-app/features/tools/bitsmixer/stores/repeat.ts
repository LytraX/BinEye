/**
 * Repeat on the page (task 123; bitsmixer-nodes.md 2.7): which nodes can repeat, a node's mode as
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
import type { BmRepeat, BmRepeatFacts } from '@shared/tools/bitsmixer/client/types';
import { specOf } from '@/bitsmixer/engine/ops';
import type { BmUiNode, OpNode, RepeatMode } from './types';

/** The engine's default pass limit (2.7: 64 rounds) */
export const REPEAT_MAX = 64;
/** The largest pass limit a document may ask for (the engine's kRepeatMaxPasses) */
export const REPEAT_MAX_LIMIT = 1_000_000;

export const DEFAULT_REPEAT: RepeatMode = {
  until: 'fails',
  max: REPEAT_MAX,
  text: false,
  pass: 'last',
};

/** The largest size limit a document may ask for (the engine's kRepeatSizeLimit, 2^50) */
export const REPEAT_SIZE_LIMIT = 2 ** 50;
/** The smallest one (graph_form.cpp: `maxSize` is a whole number of bytes from 1) */
export const REPEAT_SIZE_MIN = 1;
/** The size limit's default floor (the engine's kRepeatDefaultSize): 64 MiB, or 4 times the input */
export const REPEAT_DEFAULT_SIZE = 64 * 2 ** 20;

/** The binary units a size limit is typed and shown in (features/nodes/repeat-size.ts) */
export const SIZE_UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'] as const;
export type SizeUnit = (typeof SIZE_UNITS)[number];
/** How the size limit is shown (task 123 fix 3): digits, hex, or a unit */
export type SizeForm = 'dec' | 'hex' | SizeUnit;
const SIZE_FORMS: readonly string[] = ['dec', 'hex', ...SIZE_UNITS];

/**
 * The mode *Repeat…* starts from (task 123 fix 1): until it fails on an op some inputs fail (a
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

/** A mode read from a document or a hand edit: each field checked, the default where it's wrong */
export function readRepeat(raw: unknown): RepeatMode | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const count = (v: unknown): number | null =>
    typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= REPEAT_MAX_LIMIT ? v : null;
  const until = r.until === 'same' || r.until === 'count' ? r.until : 'fails';
  const maxSize =
    typeof r.maxSize === 'number' &&
    Number.isInteger(r.maxSize) &&
    r.maxSize >= REPEAT_SIZE_MIN &&
    r.maxSize <= REPEAT_SIZE_LIMIT
      ? r.maxSize
      : undefined;
  return {
    until,
    max: count(r.max) ?? REPEAT_MAX,
    text: r.text === true,
    pass: r.pass === 'last' ? 'last' : (count(r.pass) ?? 'last'),
    ...(maxSize !== undefined ? { maxSize } : {}),
    // How the size limit is shown, only with one (task 123 fix 3)
    ...(maxSize !== undefined && typeof r.sizeForm === 'string' && SIZE_FORMS.includes(r.sizeForm)
      ? { sizeForm: r.sizeForm as SizeForm }
      : {}),
  };
}

/**
 * The manifest's form of a mode: the engine's, and how the size limit is shown (`sizeForm`, the
 * page's alone: the engine never gets it, so changing it runs nothing)
 */
export function manifestRepeat(m: RepeatMode): BmRepeat & { sizeForm?: SizeForm } {
  return {
    ...engineRepeat(m),
    ...(m.maxSize !== undefined && m.sizeForm !== undefined ? { sizeForm: m.sizeForm } : {}),
  };
}

/** The engine's form of a mode (graph_form.h): every field, as the manifest writes it too */
export function engineRepeat(m: RepeatMode): BmRepeat {
  return {
    until: m.until,
    max: m.max,
    text: m.text,
    pass: m.pass,
    ...(m.maxSize !== undefined ? { maxSize: m.maxSize } : {}),
  };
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
