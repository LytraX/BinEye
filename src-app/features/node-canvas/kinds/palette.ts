/**
 * The entries a tool's operations sidebar lists, built from its kinds' `PaletteItem`s. The tool
 * keeps its groups and their order, and adds its own fields to each entry. See
 * docs/en/architecture/node-canvas/README.md.
 */
import type { ComponentType } from 'react';
import type { TranslationKey } from '@i18n';
import type { Point } from '@shared/domain/geometry';
import type { NodeKindModel } from '@shared/domain/node-models';
import type { NodeKindTypes, PaletteItem } from './types';

/** One way to create a node */
export interface PaletteEntryBase<T extends NodeKindTypes> {
  /**
   * Unique: the kind, with its `PaletteItem.variant` after a dot (`operation.add`). It's kept in the
   * user's settings (the pins), so it stays as it is when the entry moves or gets another name
   */
  key: string;
  group: T['paletteGroup'];
  order: number;
  labelKey: TranslationKey;
  /** The name shown after the entry's symbol (`PaletteItem.nameKey`) */
  nameKey?: TranslationKey;
  /** What the node does (`PaletteItem.descriptionKey`) */
  descriptionKey: TranslationKey;
  /** Other words it's found by (`PaletteItem.aliasesKey`) */
  aliasesKey?: TranslationKey;
  /** The entry's symbol, when it's an icon (`PaletteItem.icon`) */
  icon?: ComponentType;
  /** A thin line goes before it in its group (`PaletteItem.dividerBefore`) */
  dividerBefore?: boolean;
  colorToken: T['colorToken'];
  /** Placement size of the new node */
  minSize: { width: number; height: number };
  /** The new node; `choice` is what the entry asked for first (`PaletteItem.options`) */
  create(at: Point, choice: string | null): T['node'];
}

/** A kind as the sidebar lists it: its model, its look and its entries */
export interface PaletteKind<T extends NodeKindTypes> {
  model: Pick<NodeKindModel<T>, 'kind' | 'create'>;
  items: readonly (PaletteItem<T, unknown> & T['paletteItem'])[];
  colorToken: T['colorToken'];
  minSize: { width: number; height: number };
}

/** A kind's palette entries; `extra` adds the tool's own fields from each item */
export function paletteEntriesOf<T extends NodeKindTypes, X>(
  { model, items, colorToken, minSize }: PaletteKind<T>,
  extra: (item: PaletteItem<T, unknown> & T['paletteItem']) => X
): (PaletteEntryBase<T> & X)[] {
  return items.map(item => ({
    key: item.variant ? `${model.kind}.${item.variant}` : model.kind,
    group: item.group,
    order: item.order,
    labelKey: item.labelKey,
    nameKey: item.nameKey,
    descriptionKey: item.descriptionKey,
    aliasesKey: item.aliasesKey,
    icon: item.icon,
    dividerBefore: item.dividerBefore,
    colorToken: item.colorToken ?? colorToken,
    ...extra(item),
    minSize,
    create: (at: Point, choice: string | null) => model.create(at, item.options(choice)),
  }));
}
