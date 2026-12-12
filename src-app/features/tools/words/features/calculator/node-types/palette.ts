/**
 * The toolbar's node buttons, built from the kinds' `palette` entries and Words' groups (the
 * building is the node canvas library's, features/node-canvas/kinds/palette.ts). See
 * docs/en/architecture/sheets/calculator/NODE_KINDS.md.
 */
import {
  PaletteButton as CanvasPaletteButton,
  PaletteEntryBase,
  PaletteGroupSpec,
  paletteBars,
  paletteEntriesOf,
} from '@features/node-canvas/kinds/palette';
import { nodeDefinitions } from './registry';
import type { NodeKindDefinition, WordsNodeKinds } from './types';

/** One way to create a node: a toolbar button, or an item of a group's menu */
export interface PaletteEntry extends PaletteEntryBase<WordsNodeKinds> {
  /** Pick a number sheet first (a Number Link); `create` then gets its id */
  numberSheet: boolean;
}

/** A toolbar button: creates one entry's node, or opens its group's menu */
export type PaletteButton = CanvasPaletteButton<PaletteEntry, WordsNodeKinds>;

/**
 * The toolbar's button groups, in order. A group with `menu` is one button opening a menu of its
 * entries (no button while it has none); the entries of a group without one are buttons of their
 * own.
 */
const PALETTE_GROUPS: PaletteGroupSpec<WordsNodeKinds>[] = [
  { group: 'number', bar: 0 },
  { group: 'mapper', bar: 0, menu: { labelKey: 'tools.words.nodes.mapper', colorToken: 'mapper' } },
  {
    group: 'selector',
    bar: 0,
    menu: { labelKey: 'tools.words.nodes.selector', colorToken: 'selector' },
  },
  {
    group: 'composer',
    bar: 0,
    menu: { labelKey: 'tools.words.nodes.composer', colorToken: 'composer' },
  },
  {
    group: 'converter',
    bar: 0,
    menu: { labelKey: 'tools.words.nodes.converter', colorToken: 'converter' },
  },
  {
    group: 'monitor',
    bar: 0,
    menu: { labelKey: 'tools.words.nodes.monitor', colorToken: 'monitor' },
  },
  // Bar 1: the five operation menus (OPERATION.md, "The palette") and the Float menu after Width
  // (FLOAT_OPERATION.md, "The palette"). A group with no entries shows no button
  {
    group: 'operation-logic',
    bar: 1,
    menu: { labelKey: 'tools.words.nodes.operationsMenu.logic', colorToken: 'operationBitwise' },
  },
  {
    group: 'operation-math',
    bar: 1,
    menu: { labelKey: 'tools.words.nodes.operationsMenu.math', colorToken: 'operationBitwise' },
  },
  {
    group: 'operation-bits',
    bar: 1,
    menu: { labelKey: 'tools.words.nodes.operationsMenu.bits', colorToken: 'operationBitwise' },
  },
  {
    group: 'operation-compare',
    bar: 1,
    menu: { labelKey: 'tools.words.nodes.operationsMenu.compare', colorToken: 'operationBitwise' },
  },
  {
    group: 'operation-width',
    bar: 1,
    menu: { labelKey: 'tools.words.nodes.operationsMenu.width', colorToken: 'operationBitwise' },
  },
  {
    group: 'operation-float',
    bar: 1,
    // the operations' colour: the float operations are the same kind
    menu: { labelKey: 'tools.words.nodes.operationsMenu.float', colorToken: 'operationBitwise' },
  },
];

function entriesOf(definition: NodeKindDefinition): PaletteEntry[] {
  return paletteEntriesOf(definition, item => ({ numberSheet: item.numberSheet ?? false }));
}

let buttonBars: PaletteButton[][] | null = null;

/** The toolbar's node buttons, per button group */
export function paletteButtonBars(): PaletteButton[][] {
  buttonBars ??= paletteBars(nodeDefinitions().flatMap(entriesOf), PALETTE_GROUPS);
  return buttonBars;
}

/** A toolbar button by its id */
export function paletteButton(id: string | null): PaletteButton | null {
  return (
    paletteButtonBars()
      .flat()
      .find(button => button.id === id) ?? null
  );
}
