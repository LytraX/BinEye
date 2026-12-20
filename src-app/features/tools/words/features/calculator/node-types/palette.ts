/**
 * What the calculator's operations sidebar lists: each kind's entries in Words' groups (the entries
 * are built by the node canvas library, features/node-canvas/kinds/palette.ts). It loads without the
 * kinds' components, as the documentation's build reads it too. See
 * docs/en/architecture/sheets/calculator/NODE_KINDS.md.
 */
import type { IconType } from 'react-icons';
import { LuLink } from 'react-icons/lu';
import type { TranslationKey } from '@i18n';
import { PaletteEntryBase, paletteEntriesOf } from '@features/node-canvas/kinds/palette';
import { MONITOR_ICONS } from '../nodes/monitor/monitor-icon';
import { KIND_LOOKS } from './kind-looks';
import { CreateOptionsOf, NODE_MODELS, type NodeKind } from '@shared/tools/words/node-types/models';
import { OPERATION_PALETTE } from './operation/palette';
import type { PaletteGroup, PaletteItem, WordsNodeKinds } from './types';
import type { NodeKindModel } from '@shared/tools/words/node-types/model-types';

/** One way to create a node: a row of the sidebar */
export interface PaletteEntry extends PaletteEntryBase<WordsNodeKinds> {
  /** Pick a number sheet first (a Number Link); `create` then gets its id */
  numberSheet: boolean;
  /** The row's icon, in place of the colour bar */
  mark?: IconType;
}

type OwnFields = Pick<PaletteEntry, 'numberSheet' | 'mark'>;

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

const nothing = () => undefined;

/** Each kind's entries in the sidebar; a kind without any can't be created there */
const PALETTE_ITEMS: { [K in NodeKind]: PaletteItem<CreateOptionsOf<K>>[] } = {
  number: [
    {
      group: 'number',
      order: 0,
      labelKey: 'tools.words.nodes.number',
      descriptionKey: 'tools.words.nodes.descriptions.number',
      options: () => ({ refId: null }),
    },
    {
      variant: 'link',
      group: 'number',
      order: 1,
      labelKey: 'tools.words.nodes.numberLink',
      descriptionKey: 'tools.words.nodes.descriptions.numberLink',
      colorToken: 'numberLink',
      mark: LuLink,
      numberSheet: true,
      options: sheetId => ({ refId: sheetId }),
    },
  ],
  switch: [
    {
      // After Number and Number Link: the group that puts a value on the sheet
      group: 'number',
      order: 2,
      labelKey: 'tools.words.nodes.switch',
      descriptionKey: 'tools.words.nodes.descriptions.switch',
      options: nothing,
    },
  ],
  reroute: [
    {
      group: 'wiring',
      order: 0,
      labelKey: 'tools.words.nodes.reroute',
      descriptionKey: 'tools.words.nodes.descriptions.reroute',
      aliasesKey: 'tools.words.nodes.aliases.reroute',
      // The sheet's line is too quiet for a row's bar
      colorToken: 'number',
      options: nothing,
    },
  ],
  'mapper.bits': [
    {
      group: 'mapper',
      order: 0,
      labelKey: 'tools.words.nodes.mapperBits',
      descriptionKey: 'tools.words.nodes.descriptions.mapperBits',
      options: nothing,
    },
  ],
  'mapper.color32': [
    {
      group: 'mapper',
      order: 1,
      labelKey: 'tools.words.nodes.mapperColor32',
      descriptionKey: 'tools.words.nodes.descriptions.mapperColor32',
      options: nothing,
    },
  ],
  'selector.integer-words': [
    {
      group: 'selector',
      order: 0,
      labelKey: 'tools.words.nodes.selectorIntegerWords',
      descriptionKey: 'tools.words.nodes.descriptions.selectorIntegerWords',
      options: nothing,
    },
  ],
  'selector.color-rgba': [
    {
      group: 'selector',
      order: 1,
      labelKey: 'tools.words.nodes.selectorColorRGBA',
      descriptionKey: 'tools.words.nodes.descriptions.selectorColorRGBA',
      options: nothing,
    },
  ],
  'selector.bit-range': [
    {
      group: 'selector',
      order: 2,
      labelKey: 'tools.words.nodes.selectorBitRange',
      descriptionKey: 'tools.words.nodes.descriptions.selectorBitRange',
      options: nothing,
    },
  ],
  'composer.integer-words': [
    {
      group: 'composer',
      order: 0,
      labelKey: 'tools.words.nodes.composerIntegerWords',
      descriptionKey: 'tools.words.nodes.descriptions.composerIntegerWords',
      options: nothing,
    },
  ],
  'composer.color-rgba': [
    {
      group: 'composer',
      order: 1,
      labelKey: 'tools.words.nodes.composerColorRGBA',
      descriptionKey: 'tools.words.nodes.descriptions.composerColorRGBA',
      options: nothing,
    },
  ],
  'converter.endianness': [
    {
      group: 'converter',
      order: 0,
      labelKey: 'tools.words.nodes.converterEndianness',
      descriptionKey: 'tools.words.nodes.descriptions.converterEndianness',
      aliasesKey: 'tools.words.nodes.aliases.endianness',
      options: nothing,
    },
  ],
  'monitor.number': [
    {
      group: 'monitor',
      order: 0,
      labelKey: 'tools.words.nodes.monitorNumber',
      descriptionKey: 'tools.words.nodes.descriptions.monitorNumber',
      mark: MONITOR_ICONS['monitor.number'],
      options: nothing,
    },
  ],
  'monitor.color': [
    {
      group: 'monitor',
      order: 1,
      labelKey: 'tools.words.nodes.monitorColor',
      descriptionKey: 'tools.words.nodes.descriptions.monitorColor',
      mark: MONITOR_ICONS['monitor.color'],
      options: nothing,
    },
  ],
  'monitor.bits': [
    {
      group: 'monitor',
      order: 2,
      labelKey: 'tools.words.nodes.monitorBits',
      descriptionKey: 'tools.words.nodes.descriptions.monitorBits',
      mark: MONITOR_ICONS['monitor.bits'],
      options: nothing,
    },
  ],
  'monitor.led': [
    {
      group: 'monitor',
      order: 3,
      labelKey: 'tools.words.nodes.monitorLed',
      descriptionKey: 'tools.words.nodes.descriptions.monitorLed',
      mark: MONITOR_ICONS['monitor.led'],
      options: nothing,
    },
  ],
  operation: OPERATION_PALETTE,
};

function entriesOf(kind: NodeKind): PaletteEntry[] {
  // The table's entry is its own kind's: as one of any kind, its options are the model's to check
  const model = NODE_MODELS[kind] as NodeKindModel;
  const items = PALETTE_ITEMS[kind] as PaletteItem<unknown>[];
  const listed = { ...KIND_LOOKS[kind], model, items };
  return paletteEntriesOf<WordsNodeKinds, OwnFields>(listed, item => ({
    numberSheet: item.numberSheet ?? false,
    mark: item.mark,
  }));
}

let entries: PaletteEntry[] | null = null;

/** Every entry: the groups in their order, each group's by `order` */
export function paletteEntries(): readonly PaletteEntry[] {
  if (!entries) {
    const all = (Object.keys(NODE_MODELS) as NodeKind[]).flatMap(entriesOf);
    entries = PALETTE_GROUPS.flatMap(({ group }) =>
      all.filter(entry => entry.group === group).sort((a, b) => a.order - b.order)
    );
  }
  return entries;
}
