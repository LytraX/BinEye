/**
 * A toolbar's node buttons, built from the kinds' `palette` items and the tool's groups. The tool
 * keeps its groups (their order, bars and menus) and adds its own fields to each entry. See
 * docs/en/architecture/node-canvas/README.md.
 */
import type { ComponentType } from 'react';
import type { TranslationKey } from '@i18n';
import type { Point } from '../geometry/ports';
import type { NodeKindDefinition, NodeKindTypes, PaletteItem } from './types';

/** One way to create a node: a toolbar button, or an item of a group's menu */
export interface PaletteEntryBase<T extends NodeKindTypes> {
  /** Unique: `<kind>#<order>` */
  id: string;
  group: T['paletteGroup'];
  order: number;
  labelKey: TranslationKey;
  /** Menu entries show `symbol  name`: the name beside the label */
  nameKey?: TranslationKey;
  /** The entry's icon for the menu's symbol column (`PaletteItem.icon`) */
  icon?: ComponentType;
  /** The menu draws a `ContextMenu.Divider` before this entry (`PaletteItem.dividerBefore`) */
  dividerBefore?: boolean;
  colorToken: T['colorToken'];
  /** Placement size of the new node */
  minSize: { width: number; height: number };
  /** The new node; `choice` is what the entry asked for first (`PaletteItem.options`) */
  create(at: Point, choice: string | null): T['node'];
}

/** A toolbar button: creates one entry's node, or opens its group's menu */
export type PaletteButton<E extends PaletteEntryBase<T>, T extends NodeKindTypes> =
  | {
      id: string;
      type: 'entry';
      labelKey: TranslationKey;
      colorToken: T['colorToken'];
      entry: E;
    }
  | {
      id: string;
      type: 'menu';
      labelKey: TranslationKey;
      colorToken: T['colorToken'];
      entries: E[];
    };

/**
 * A toolbar group. A group with `menu` is one button opening a menu of its entries (no button
 * while it has none); the entries of a group without one are buttons of their own.
 */
export interface PaletteGroupSpec<T extends NodeKindTypes> {
  group: T['paletteGroup'];
  /** The button bar it goes in */
  bar: number;
  menu?: { labelKey: TranslationKey; colorToken: T['colorToken'] };
}

/** A kind's palette entries; `extra` adds the tool's own fields from each item */
export function paletteEntriesOf<T extends NodeKindTypes, X>(
  definition: NodeKindDefinition<T>,
  extra: (item: PaletteItem<T, unknown> & T['paletteItem']) => X
): (PaletteEntryBase<T> & X)[] {
  return (definition.palette ?? []).map(item => ({
    id: `${definition.kind}#${item.order}`,
    group: item.group,
    order: item.order,
    labelKey: item.labelKey,
    nameKey: item.nameKey,
    icon: item.icon,
    dividerBefore: item.dividerBefore,
    colorToken: item.colorToken ?? definition.view.colorToken,
    ...extra(item),
    minSize: definition.view.minSize,
    create: (at: Point, choice: string | null) => definition.create(at, item.options(choice)),
  }));
}

/** The toolbar's buttons, per bar: the groups in order, each group's entries by `order` */
export function paletteBars<E extends PaletteEntryBase<T>, T extends NodeKindTypes>(
  entries: E[],
  groups: PaletteGroupSpec<T>[]
): PaletteButton<E, T>[][] {
  const bars: PaletteButton<E, T>[][] = [];
  for (const { group, bar, menu } of groups) {
    const groupEntries = entries
      .filter(entry => entry.group === group)
      .sort((a, b) => a.order - b.order);
    const buttons: PaletteButton<E, T>[] = menu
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
  return bars;
}
