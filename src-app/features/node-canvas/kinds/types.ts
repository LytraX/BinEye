/**
 * The shape of a node kind: everything a tool knows about one kind of node, its model (`model.ts`)
 * and its view, generic over what the tool's kinds are made of (`NodeKindTypes`: the model's types,
 * the colours and the palette groups). See docs/en/architecture/node-canvas/README.md;
 * Words' kinds are in docs/en/architecture/sheets/calculator/NODE_KINDS.md.
 *
 * Function members are methods (not function-typed properties) so a kind's definition, typed
 * with its own node type, fits the registry's generic `NodeKindDefinition`.
 */
import type { ComponentType } from 'react';
import type { TranslationKey } from '@i18n';
import type { NodeKindModel, NodeModelTypes, PortValues } from '@shared/domain/node-models';
import type { NodeProps } from '../nodes/types';

/** What the views of one tool's kinds are made of */
export interface NodeViewTypes {
  /** A node colour: a token of the tool's theme */
  colorToken: string;
  /** A group of the palette */
  paletteGroup: string;
  /** What the tool's palette items add to `PaletteItem` (`{}` for nothing) */
  paletteItem: object;
}

/** What one tool's kinds are made of; each tool fills it in once */
export type NodeKindTypes = NodeModelTypes & NodeViewTypes;

/** Props of a kind's node component (the sheet passes them) */
export interface KindNodeProps<T extends NodeKindTypes> extends NodeProps<T['node']> {
  /** The value the node shows (`NodeKindModel.value`) */
  value: T['value'];
  /** The body's second value (`NodeKindModel.detail`), `null` for kinds without one */
  detail: T['value'];
  /** The kind's title (`view.titleKey`) */
  titleKey: TranslationKey;
  /** The node's colour (`view.colorToken`, or `view.nodeColorToken` for this node) */
  colorToken: T['colorToken'];
}

/** Props of a kind's more menu; the sheet mounts each menu once */
export interface MoreMenuProps {
  /** Whether the open more menu belongs to a node of a kind that uses this menu */
  active: boolean;
  /**
   * "Copy all values" of the open menu's node (`copyText`): its text, `null` when the node has
   * no value (the item is disabled), `undefined` when the kind has no `copyText` (no item)
   */
  copyText?: string | null;
}

export interface NodeKindView<T extends NodeKindTypes, N> {
  component: ComponentType<KindNodeProps<T>>;
  /** The kind's name: the node header */
  titleKey: TranslationKey;
  /** The kind's colour: node, toolbar, drag overlay and minimap */
  colorToken: T['colorToken'];
  /** A node's colour when it isn't the kind's (Words: a Number Link) */
  nodeColorToken?(node: N): T['colorToken'];
  /** Opened by the node header's "more" button */
  moreMenu?: ComponentType<MoreMenuProps>;
  /** Approximate rendered size (header included) before the node is measured: placement */
  minSize: { width: number; height: number };
}

/** A sidebar entry that creates a node of the kind (plus the tool's own `T['paletteItem']`) */
export interface PaletteItem<T extends NodeKindTypes, O> {
  /**
   * Which of the kind's entries it is (Words: the operation), for its key; none for the kind's only
   * or plain one. Unique in the kind, and never changed: the user's pins are kept by it
   */
  variant?: string;
  group: T['paletteGroup'];
  /** Order within the group */
  order: number;
  /** The entry's name; its mnemonic when it has a `nameKey` */
  labelKey: TranslationKey;
  /** The name shown after a symbol, the icon or the mnemonic's chip (Words: operations only) */
  nameKey?: TranslationKey;
  /** What the node does, in a sentence or two: the entry's hover and its page in the documentation */
  descriptionKey: TranslationKey;
  /** Other words the entry is found by, separated by commas in one text */
  aliasesKey?: TranslationKey;
  /** The entry's symbol; without one and with a `nameKey`, the chip of the mnemonic takes its
   * place (Words: GATES.md, "The sidebar") */
  icon?: ComponentType;
  /** A thin line goes before this entry in its group */
  dividerBefore?: boolean;
  /** The entry's colour when it isn't the kind's */
  colorToken?: T['colorToken'];
  /**
   * The `create` options; `choice` is what the entry asked for first (Words: the number sheet a
   * Number Link links), `null` when it asks nothing
   */
  options(choice: string | null): O;
}

/** Everything about one node kind: its model plus view */
export interface NodeKindDefinition<
  T extends NodeKindTypes,
  K extends string = string,
  N extends T['node'] = T['node'],
  O = unknown,
> extends NodeKindModel<T, K, N, O> {
  view: NodeKindView<T, N>;
  /**
   * "Copy all values": what the node shows, as plain text, one line per row; `null` when it has
   * no value. The more menu shows the item only for kinds that define it. `ports` is the node's
   * own port values (for a kind that shows more than its result, like an operation's flags)
   */
  copyText?(node: N, value: T['value'], ports?: PortValues<T['value']>): string | null;
}
