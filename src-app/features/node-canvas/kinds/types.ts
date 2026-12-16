/**
 * The shape of a node kind: everything a tool knows about one kind of node, generic over what the
 * tool's kinds are made of (`NodeKindTypes`: its value type, its evaluator's contexts, its colours
 * and palette groups). See docs/en/architecture/node-canvas/README.md; Words' kinds are in
 * docs/en/architecture/sheets/calculator/NODE_KINDS.md.
 *
 * Function members are methods (not function-typed properties) so a kind's definition, typed
 * with its own node type, fits the registry's generic `NodeKindDefinition`.
 */
import type { ComponentType } from 'react';
import type { TranslationKey } from '@i18n';
import type { ConnectionPointDefinition, PortDescription } from '../geometry/ports';
import type { Point } from '@shared/domain/geometry';
import type { CanvasNode, NodeProps } from '../nodes/types';

/** What one tool's kinds are made of; each tool fills it in once */
export interface NodeKindTypes {
  /** The tool's node (every kind's node extends it) */
  node: CanvasNode;
  /** A value on a port */
  value: unknown;
  /** What `compute` gets besides the node and its inputs */
  computeContext: unknown;
  /** What `invalidPorts` gets */
  validityContext: unknown;
  /** A node colour: a token of the tool's theme */
  colorToken: string;
  /** A group of the palette */
  paletteGroup: string;
  /** What the tool's palette items add to `PaletteItem` (`{}` for nothing) */
  paletteItem: object;
}

/** The values of a node's ports, by port id */
export type PortValues<V> = ReadonlyMap<string, V>;

/** What `compute` reads at a node's receivers */
export interface NodeInputs<T extends NodeKindTypes> {
  /** Value at a receiver port; `null` when unconnected or nothing arrives */
  value(port: string): T['value'];
  /** The node feeding a receiver port */
  source(port: string): T['node'] | undefined;
}

/**
 * The plain-TypeScript part of a kind (no React): creation, ports, values and validity. The
 * tool's evaluator, validity and store use it.
 *
 * @typeParam T what the tool's kinds are made of
 * @typeParam K the kind id
 * @typeParam N the kind's store node
 * @typeParam O the options `create` takes (`void` for none)
 */
export interface NodeKindModel<
  T extends NodeKindTypes,
  K extends string = string,
  N extends T['node'] = T['node'],
  O = unknown,
> {
  /** The kind's id */
  kind: K;
  /** A new node with its top-left corner at `at`, with the kind's defaults */
  create(at: Point, options: O): N;
  /** The node's ports (see `ConnectionPointDefinition`) */
  ports(node: N): ConnectionPointDefinition[];
  /** The values the node sends, per transmitter port */
  compute(node: N, inputs: NodeInputs<T>, ctx: T['computeContext']): [string, T['value']][];
  /** The value the node shows, from its port values */
  value(node: N, ports: PortValues<T['value']> | undefined): T['value'];
  /**
   * A second value the body shows under the main one, not a port (Words: DIV's remainder, so an
   * integer quotient never hides what it dropped)
   */
  detail?(node: N, ports: PortValues<T['value']> | undefined): T['value'];
  /** Ports the kind's own rules mark invalid; the generic rules (loops, invalid sources) follow */
  invalidPorts?(node: N, ctx: T['validityContext']): string[];
  /** Why a port of `invalidPorts` is one, for its hover: a kind with the rule has the words */
  invalidReason?(node: N, port: string, ctx: T['validityContext']): PortDescription | undefined;
}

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
