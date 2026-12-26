/** A Number's link to a value of a Words document (DOCUMENT.md, "A Number linked to Words") */
import type { WordsLink } from '../../../format/bitsmixer/schema';
import type { BmUiNode, NumberInputNode } from '../projection/sheet';
import type { ValueAddress } from '../../words/document-values';

/** A whole number a link gave: its text, its width and its reading */
export type LinkedNumber = Pick<NumberInputNode, 'text' | 'bits' | 'signed'>;

export type LinkedNumberNode = NumberInputNode & { link: WordsLink };

export function isLinkedNumber(node: BmUiNode): node is LinkedNumberNode {
  return node.kind === 'input.number' && !!node.link;
}

/** What two links to one file have the same */
export function linkedFileKey({ name, path }: Pick<WordsLink, 'name' | 'path'>): string {
  return JSON.stringify([name, path?.relative, path?.absolute, path?.platform]);
}

export function linkedPlace({ sheet, node, port }: WordsLink): ValueAddress {
  return { sheet, node, port };
}

/** What two links to one value have the same */
export function linkedValueKey(link: WordsLink): string {
  return JSON.stringify([linkedFileKey(link), link.sheet, link.node, link.port]);
}

/**
 * A linked Number as the engine and the file get it, with the value the link gives. The width is
 * the value's, never the Number's to choose
 */
export function withLinkedNumber(
  node: NumberInputNode,
  { text, bits, signed }: LinkedNumber,
  link: WordsLink
): LinkedNumberNode {
  // A link this BinEye doesn't know was kept, and would be written over this one
  const { link: _unknown, ...extra } = node.extra ?? {};
  return {
    ...node,
    ...(node.extra && { extra }),
    ...{ text, bits, signed, widthChosen: true, link: { ...link, value: text } },
  };
}
