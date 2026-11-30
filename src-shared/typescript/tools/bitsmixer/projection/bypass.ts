import { bypassPair, isBypassPair, type BypassPair, type NoBypass } from '../op-spec';
import { chainPair } from './chain-interface';
import type { BmUiNode } from './sheet';
import type { OpLookup } from './ports';

export function bypassRules(specOf: OpLookup) {
  /**
   * What bypass is for a node: an op's pair or a chain's (its definition's, chainPair), or why it
   * has none; null for a node that's neither
   */
  function bypassOf(node: BmUiNode | undefined): BypassPair | NoBypass | null {
    if (node?.kind === 'chain') return chainPair(node.definition) ?? { kind: 'ports' };
    if (node?.kind !== 'op') return null;
    const spec = specOf(node.op);
    return spec ? bypassPair(spec) : null;
  }

  /**
   * A bypassed node's pair: the input it passes on and the output it goes out on. Null when the node
   * isn't bypassed, or is bypassed without a pair (a document's: it gives no value then)
   */
  function passingPair(node: BmUiNode | undefined): BypassPair | null {
    const bypassed =
      node?.kind === 'op'
        ? node.bypass === true
        : node?.kind === 'chain' && node.raw.bypass === true;
    if (!bypassed) return null;
    const b = bypassOf(node);
    return b && isBypassPair(b) ? b : null;
  }

  return { bypassOf, passingPair };
}
