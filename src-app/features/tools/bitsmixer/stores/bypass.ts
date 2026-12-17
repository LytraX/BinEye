/**
 * Bypass on the page (bitsmixer-nodes.md 2.10): which nodes can be bypassed, the port a
 * bypassed node's value goes out on, and the toggle of several nodes at once. The pair is the
 * engine's rule: an op's (`bypassPair`, op-spec.ts, the same as op_spec.h), a chain instance's
 * (its definition's, `chainPair`, bitsmixer-chains.md 3.3). Pure.
 */
import { isBypassPair } from '@shared/tools/bitsmixer/op-spec';
import { specOf } from '@shared/tools/bitsmixer/ops';
import type { BmUiNode, ChainNode, OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { bypassRules } from '@shared/tools/bitsmixer/projection/bypass';

export const { bypassOf, passingPair } = bypassRules(specOf);

/** The node is an op or a chain instance that can be bypassed */
export function canBypass(node: BmUiNode | undefined): node is OpNode | ChainNode {
  const b = bypassOf(node);
  return b !== null && isBypassPair(b);
}

/** Whether a node is bypassed: an op's flag, or a chain instance's (on its document node) */
export function isBypassed(node: BmUiNode | undefined): boolean {
  if (node?.kind === 'op') return node.bypass === true;
  return node?.kind === 'chain' && node.raw.bypass === true;
}

/** A node bypassed that can't be (a hand edit, a later spec): it shows the engine's error */
export function brokenBypass(node: BmUiNode | undefined): boolean {
  return isBypassed(node) && !canBypass(node);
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
  const on = able.length > 0 && able.some(n => !isBypassed(n));
  if (on) {
    return {
      ids: able.filter(n => !isBypassed(n)).map(n => n.id),
      on,
      skipped: nodes.length - able.length,
    };
  }
  const ids = [...able, ...broken].filter(isBypassed).map(n => n.id);
  return { ids, on: false, skipped: nodes.length - able.length - broken.length };
}
