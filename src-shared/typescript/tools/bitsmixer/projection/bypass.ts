import { bypassPair, isBypassPair, type BypassPair, type NoBypass } from '../op-spec';
import type { BmUiNode } from './sheet';
import type { OpLookup } from './ports';

export function bypassRules(specOf: OpLookup) {
  /** What bypass is for a node: an op's pair, or why it has none; null for a node that isn't an op */
  function bypassOf(node: BmUiNode | undefined): BypassPair | NoBypass | null {
    if (node?.kind !== 'op') return null;
    const spec = specOf(node.op);
    return spec ? bypassPair(spec) : null;
  }

  /**
   * A bypassed node's pair: the input it passes on and the output it goes out on. Null when the node
   * isn't bypassed, or is bypassed without a pair (a document's: it gives no value then)
   */
  function passingPair(node: BmUiNode | undefined): BypassPair | null {
    if (node?.kind !== 'op' || !node.bypass) return null;
    const b = bypassOf(node);
    return b && isBypassPair(b) ? b : null;
  }

  return { bypassOf, passingPair };
}
