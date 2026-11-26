/**
 * Bypass on the page (bitsmixer-nodes.md 2.10, task 122): which nodes can be bypassed, the port a
 * bypassed node's value goes out on, and the toggle of several nodes at once. The pair is the
 * engine's rule (`bypassPair`, op-spec.ts, the same as op_spec.h). Pure.
 */
import {
  bypassPair,
  isBypassPair,
  type BypassPair,
  type NoBypass,
} from '@shared/tools/bitsmixer/op-spec';
import { specOf } from '@/bitsmixer/engine/ops';
import type { BmUiNode, OpNode } from './types';

/** What bypass is for a node: an op's pair, or why it has none; null for a node that isn't an op */
export function bypassOf(node: BmUiNode | undefined): BypassPair | NoBypass | null {
  if (node?.kind !== 'op') return null;
  const spec = specOf(node.op);
  return spec ? bypassPair(spec) : null;
}

/** The node is an op that can be bypassed */
export function canBypass(node: BmUiNode | undefined): node is OpNode {
  const b = bypassOf(node);
  return b !== null && isBypassPair(b);
}

/**
 * A bypassed node's pair: the input it passes on and the output it goes out on. Null when the node
 * isn't bypassed, or is bypassed without a pair (a document's, task 122: it gives no value then)
 */
export function passingPair(node: BmUiNode | undefined): BypassPair | null {
  if (node?.kind !== 'op' || !node.bypass) return null;
  const b = bypassOf(node);
  return b && isBypassPair(b) ? b : null;
}

/** A node bypassed that can't be (a hand edit, a later spec): it shows the engine's error */
export function brokenBypass(node: BmUiNode | undefined): boolean {
  return node?.kind === 'op' && node.bypass === true && !canBypass(node);
}

/** What toggling a set of nodes does: the ones changed, the state they get, and those skipped */
export interface BypassToggle {
  ids: string[];
  on: boolean;
  /** Nodes that can't be bypassed (not ops, or ops without a pair), left as they are */
  skipped: number;
}

/**
 * The toggle of several nodes (the shortcut, the menu on a selection): on when any of those that
 * can be bypassed isn't, else off. A node bypassed without a pair can only be turned on (off)
 */
export function bypassToggle(nodes: readonly BmUiNode[]): BypassToggle {
  const able = nodes.filter(canBypass);
  const broken = nodes.filter(brokenBypass);
  const on = able.length > 0 && able.some(n => !n.bypass);
  if (on) {
    return {
      ids: able.filter(n => !n.bypass).map(n => n.id),
      on,
      skipped: nodes.length - able.length,
    };
  }
  const ids = [...able, ...broken].filter(n => n.kind === 'op' && n.bypass).map(n => n.id);
  return { ids, on: false, skipped: nodes.length - able.length - broken.length };
}
