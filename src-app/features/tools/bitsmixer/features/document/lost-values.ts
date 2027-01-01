/**
 * The save's guard (DOCUMENT.md, "A node whose source is missing"): a manifest
 * whose node names a source it doesn't hold is never written, to the user's file or to the working
 * copy. A typed value is never dropped while a node reads it, so such a manifest can only come from
 * a fault; writing it would put the loss into the file (every typed value could be lost that
 * way). The save fails in words instead, and the last file stays as it was.
 *
 * A node that already named a missing source when the document was opened (a file saved before
 * this guard, or damaged) is written as it was read: that loses nothing more, and refusing it would
 * keep the rest of the document from being saved. It says so on the node (input-field.tsx).
 */
import i18n from 'i18next';
import { chainTitle } from '@shared/tools/bitsmixer/chain-texts';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { readSources, type ChainRead } from '@shared/format/bitsmixer/chains';
import { sourceReferences } from '@shared/tools/bitsmixer/projection/node-sources';
import type { SourceNodeKind } from '@shared/format/bitsmixer/source-references';

/** A node that reads a source, and the source it names */
export interface LostValue {
  sheet: string;
  node: string;
  kind: SourceNodeKind;
  source: string;
}

/** The sources a sheet's nodes name, by node */
export function sourcesNamed(
  nodes: readonly BmUiNode[]
): { node: string; kind: LostValue['kind']; source: string }[] {
  return nodes.flatMap(node => sourceReferences(node).map(ref => ({ ...ref, node: node.id })));
}

/**
 * The nodes of these sheets whose source isn't among `held`, leaving out those that named it
 * already when the document was opened (`absentAtOpen`)
 */
export function lostValues(
  sheets: readonly { displayName: string; nodes: readonly BmUiNode[] }[],
  held: ReadonlySet<string>,
  absentAtOpen: ReadonlySet<string> = new Set()
): LostValue[] {
  const lost: LostValue[] = [];
  for (const sheet of sheets) {
    for (const n of sourcesNamed(sheet.nodes)) {
      if (held.has(n.source) || absentAtOpen.has(n.source)) continue;
      lost.push({ sheet: sheet.displayName, ...n });
    }
  }
  return lost;
}

/**
 * Each readable definition owns its sources, even when an id also appears on a sheet. A newer
 * BinEye's node is kept as it is, whatever it names, as the reader of chains takes it
 */
export function lostChainValues(chains: ChainRead): LostValue[] {
  return chains.entries.flatMap(entry => {
    if (!('definition' in entry)) return [];
    const chain = entry.definition;
    const held = new Set(chain.sources.map(source => source.id));
    return readSources(chain.sheet.nodes)
      .filter(node => !held.has(node.source))
      .map(node => ({ sheet: chainTitle(chain), ...node }));
  });
}

/**
 * Where the manifest was going: the user's file (a save) or the working copy. `saved`: it's in the
 * user's file, without these values
 */
export type LostTarget = 'save' | 'work' | 'saved';

/** The words: the first node, by its kind and sheet, and how many more */
export function lostValueText(lost: readonly LostValue[], target: LostTarget): string {
  const first = lost[0];
  const node = i18n.t(`tools.bitsmixer.document.lost.node.${first.kind}`);
  const more = lost.length - 1;
  return i18n.t(`tools.bitsmixer.document.lost.${target}${more ? 'More' : ''}`, {
    node,
    sheet: first.sheet,
    count: more,
  });
}

/** A write refused because a node names a source the document doesn't hold */
export class LostValueError extends Error {
  constructor(
    readonly lost: readonly LostValue[],
    readonly target: LostTarget
  ) {
    super(lostValueText(lost, target));
    this.name = 'LostValueError';
  }
}
