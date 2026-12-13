/**
 * What the calculator's operations sidebar lists: the kinds' `palette` entries in Words' groups
 * (the entries are built by the node canvas library, features/node-canvas/kinds/palette.ts). See
 * docs/en/architecture/sheets/calculator/NODE_KINDS.md.
 */
import type { IconType } from 'react-icons';
import type { TranslationKey } from '@i18n';
import { PaletteEntryBase, paletteEntriesOf } from '@features/node-canvas/kinds/palette';
import { nodeDefinitions } from './registry';
import type { NodeKindDefinition, PaletteGroup, WordsNodeKinds } from './types';

/** One way to create a node: a row of the sidebar */
export interface PaletteEntry extends PaletteEntryBase<WordsNodeKinds> {
  /** Pick a number sheet first (a Number Link); `create` then gets its id */
  numberSheet: boolean;
  /** The row's icon, in place of the colour bar */
  mark?: IconType;
}

/** The sidebar's groups, in their order; one with no entries isn't shown */
export const PALETTE_GROUPS: readonly { group: PaletteGroup; nameKey: TranslationKey }[] = [
  { group: 'number', nameKey: 'tools.words.nodes.groups.numbers' },
  { group: 'wiring', nameKey: 'tools.words.nodes.groups.wiring' },
  { group: 'mapper', nameKey: 'tools.words.nodes.groups.mappers' },
  { group: 'selector', nameKey: 'tools.words.nodes.groups.selectors' },
  { group: 'composer', nameKey: 'tools.words.nodes.groups.composers' },
  { group: 'converter', nameKey: 'tools.words.nodes.groups.converters' },
  { group: 'monitor', nameKey: 'tools.words.nodes.groups.monitors' },
  // The operations (OPERATION.md, "The palette"), the float ones last (FLOAT_OPERATION.md)
  { group: 'operation-logic', nameKey: 'tools.words.nodes.groups.logic' },
  { group: 'operation-math', nameKey: 'tools.words.nodes.groups.math' },
  { group: 'operation-bits', nameKey: 'tools.words.nodes.groups.bits' },
  { group: 'operation-compare', nameKey: 'tools.words.nodes.groups.compare' },
  { group: 'operation-width', nameKey: 'tools.words.nodes.groups.width' },
  { group: 'operation-float', nameKey: 'tools.words.nodes.groups.float' },
];

function entriesOf(definition: NodeKindDefinition): PaletteEntry[] {
  return paletteEntriesOf(definition, item => ({
    numberSheet: item.numberSheet ?? false,
    mark: item.mark,
  }));
}

let entries: PaletteEntry[] | null = null;

/** Every entry: the groups in their order, each group's by `order` */
export function paletteEntries(): readonly PaletteEntry[] {
  if (!entries) {
    const all = nodeDefinitions().flatMap(entriesOf);
    entries = PALETTE_GROUPS.flatMap(({ group }) =>
      all.filter(entry => entry.group === group).sort((a, b) => a.order - b.order)
    );
  }
  return entries;
}
