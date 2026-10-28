/**
 * The toolbar's node buttons, built from the kinds' `palette` entries. See
 * docs/en/architecture/sheets/calculator/NODE_KINDS.md.
 */
import type { TranslationKey } from '@i18n';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { Point } from '@shared/tools/words/domain/sheet';
import { nodeDefinitions } from './registry';
import type { NodeColorToken, NodeKindDefinition, PaletteGroup } from './types';

/** One way to create a node: a toolbar button, or an item of a group's menu */
export interface PaletteEntry {
  /** Unique: `<kind>#<order>` */
  id: string;
  group: PaletteGroup;
  order: number;
  labelKey: TranslationKey;
  colorToken: NodeColorToken;
  /** Pick a number sheet first (a Number Link) */
  numberSheet: boolean;
  /** Placement size of the new node */
  minSize: { width: number; height: number };
  /** The new node; `sheetId` is the picked sheet of a `numberSheet` entry */
  create(at: Point, sheetId: string | null): CalculatorNode;
}

/** A toolbar button: creates one entry's node, or opens its group's menu */
export type PaletteButton =
  | {
      id: string;
      type: 'entry';
      labelKey: TranslationKey;
      colorToken: NodeColorToken;
      entry: PaletteEntry;
    }
  | {
      id: string;
      type: 'menu';
      labelKey: TranslationKey;
      colorToken: NodeColorToken;
      entries: PaletteEntry[];
    };

/**
 * The toolbar's button groups, in order. A group with `menu` is one button opening a menu of its
 * entries (no button while it has none); the entries of a group without one are buttons of their
 * own.
 */
const PALETTE_GROUPS: {
  group: PaletteGroup;
  bar: number;
  menu?: { labelKey: TranslationKey; colorToken: NodeColorToken };
}[] = [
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
  { group: 'operation', bar: 1 },
];

function entriesOf(definition: NodeKindDefinition): PaletteEntry[] {
  return (definition.palette ?? []).map(item => ({
    id: `${definition.kind}#${item.order}`,
    group: item.group,
    order: item.order,
    labelKey: item.labelKey,
    colorToken: item.colorToken ?? definition.view.colorToken,
    numberSheet: item.numberSheet ?? false,
    minSize: definition.view.minSize,
    create: (at, sheetId) => definition.create(at, item.options(sheetId)),
  }));
}

let buttonBars: PaletteButton[][] | null = null;

/** The toolbar's node buttons, per button group */
export function paletteButtonBars(): PaletteButton[][] {
  if (!buttonBars) {
    const entries = nodeDefinitions().flatMap(entriesOf);
    const bars: PaletteButton[][] = [];
    for (const { group, bar, menu } of PALETTE_GROUPS) {
      const groupEntries = entries
        .filter(entry => entry.group === group)
        .sort((a, b) => a.order - b.order);
      const buttons: PaletteButton[] = menu
        ? groupEntries.length > 0
          ? [{ id: `menu:${group}`, type: 'menu', ...menu, entries: groupEntries }]
          : []
        : groupEntries.map(entry => ({
            id: entry.id,
            type: 'entry',
            labelKey: entry.labelKey,
            colorToken: entry.colorToken,
            entry,
          }));
      (bars[bar] ??= []).push(...buttons);
    }
    buttonBars = bars;
  }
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
