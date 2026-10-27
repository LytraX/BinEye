/**
 * The shape of a node kind: everything the app knows about one kind of calculator node. See
 * docs/en/architecture/sheets/calculator/NODE_KINDS.md.
 *
 * Function members are methods (not function-typed properties) so a kind's definition, typed
 * with its own node type, fits the registry's generic `NodeKindDefinition`.
 */
import type { ComponentType } from 'react';
import type { TranslationKey } from '@i18n';
import type { BitIntResolution } from '@shared/tools/words/domain/blocks';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { Point } from '@shared/tools/words/domain/sheet';
import type { NumberSheetV2 } from '@shared/format/document';
import type { ExportColors } from '../export/export-content';
import type { ExportNodeDimensions } from '../export/export-node-frame';
import type { Edge } from '../graph/edges';
import type { ConnectionPointDefinition } from '../helpers/connection-helpers';
import type { ComputedValue, PortValues } from '../hooks/use-node-values';
import type { NodeProps } from '../types/nodes';

/** A node colour in the theme: `tools.words.sheets.calculator.nodes.<token>.accent` */
export type NodeColorToken =
  | 'numberAtomic'
  | 'numberReference'
  | 'operationBitwise'
  | 'mapper'
  | 'selector'
  | 'composer'
  | 'converter'
  | 'monitor';

/** What `compute` reads at a node's receivers */
export interface NodeInputs {
  /** Value at a receiver port; `null` when unconnected or nothing arrives */
  value(port: string): ComputedValue;
  /** The node feeding a receiver port */
  source(port: string): CalculatorNode | undefined;
}

/** The number sheets Number Links read (document v2 data), by sheet id */
export type NumberReferences = ReadonlyMap<string, NumberSheetV2>;

export interface ComputeContext {
  /** Number sheets that Number Links read, by sheet id */
  references: NumberReferences;
}

export interface ValidityContext {
  nodes: CalculatorNode[];
  edges: readonly Edge[];
  /** Port values per node (from computeNodeValues) */
  portValues: ReadonlyMap<string, PortValues>;
  /** Bit resolution per Number node (from computeNodeValues) */
  nodeBitResolutions: Map<string, BitIntResolution>;
  /** Sheets that Number Link nodes can reference, by sheet id */
  references: { has(sheetId: string): boolean };
}

/**
 * The plain-TypeScript part of a kind (no React): creation, ports, values and validity. The
 * evaluator, validity and the store use it through `models.ts`.
 *
 * @typeParam K the kind id
 * @typeParam N the kind's store node
 * @typeParam O the options `create` takes (`void` for none)
 */
export interface NodeKindModel<
  K extends string = string,
  N extends CalculatorNode = CalculatorNode,
  O = unknown,
> {
  /** The node's `type`, plus `.<subtype>` for types that have one (see `kindOf`) */
  kind: K;
  /** A new node with its top-left corner at `at`, with the kind's defaults */
  create(at: Point, options: O): N;
  /** The node's ports (today's `ConnectionPointDefinition`s; see RENDERING_AND_PERFORMANCE.md) */
  ports(node: N): ConnectionPointDefinition[];
  /** The values the node sends, per transmitter port (see GRAPH.md, Values) */
  compute(node: N, inputs: NodeInputs, ctx: ComputeContext): [string, ComputedValue][];
  /** The value the node shows, from its port values */
  value(node: N, ports: PortValues | undefined): ComputedValue;
  /** Ports the kind's own rules mark invalid; the generic rules (loops, invalid sources) follow */
  invalidPorts?(node: N, ctx: ValidityContext): string[];
}

/** Props of a kind's node component (the sheet passes them) */
export interface KindNodeProps extends NodeProps {
  /** The value the node shows (`NodeKindModel.value`) */
  value: ComputedValue;
  /** The kind's title (`view.titleKey`) */
  titleKey: TranslationKey;
  /** The node's colour (`view.colorToken`, or `view.nodeColorToken` for this node) */
  colorToken: NodeColorToken;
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

export interface NodeKindView<N> {
  component: ComponentType<KindNodeProps>;
  /** The kind's name: node header and export title (unless `exportContent.title` says otherwise) */
  titleKey: TranslationKey;
  /** The kind's colour: node, toolbar, drag overlay, minimap and export */
  colorToken: NodeColorToken;
  /** A node's colour when it isn't the kind's (a Number Link) */
  nodeColorToken?(node: N): NodeColorToken;
  /** Opened by the node header's "more" button */
  moreMenu?: ComponentType<MoreMenuProps>;
  /** Approximate rendered size (header included) before the node is measured: placement */
  minSize: { width: number; height: number };
}

/** Toolbar groups, in toolbar order (see palette.ts) */
export type PaletteGroup =
  | 'number'
  | 'mapper'
  | 'selector'
  | 'composer'
  | 'converter'
  | 'monitor'
  | 'operation';

/** A toolbar entry that creates a node of the kind */
export interface PaletteItem<O> {
  group: PaletteGroup;
  /** Order within the group */
  order: number;
  /** Button or menu item label */
  labelKey: TranslationKey;
  /** Button colour when it isn't the kind's */
  colorToken?: NodeColorToken;
  /** The node links a number sheet: the entry opens a menu of number sheets first */
  numberSheet?: boolean;
  /** The `create` options; `sheetId` is the chosen sheet for a `numberSheet` entry */
  options(sheetId: string | null): O;
}

export interface ExportContext {
  colors: ExportColors;
  /** Number sheets that Number Links read, by sheet id */
  references: NumberReferences;
}

/**
 * A kind's SVG export: size estimate and body content (moved unchanged from export-sheet.ts;
 * Phase C rewrites export)
 */
export interface NodeExportContent<N> {
  /** Export title when it isn't `view.titleKey` */
  title?(node: N, ctx: ExportContext): string;
  /** Estimated width of an unmeasured node (default 380) */
  width?(node: N, ctx: ExportContext): number;
  /** Estimated body height of an unmeasured node (header excluded) */
  bodyHeight(node: N, width: number, value: ComputedValue, ctx: ExportContext): number;
  /** Fraction of the body height of an anchored port in an unmeasured node (default `y`) */
  anchorY?(
    node: N,
    portId: string,
    dims: ExportNodeDimensions,
    ctx: ExportContext
  ): number | undefined;
  /** SVG of the body content, in body coordinates; only called when the node has a value */
  render(
    node: N,
    dims: ExportNodeDimensions,
    value: NonNullable<ComputedValue>,
    ctx: ExportContext
  ): string;
}

/** Everything about one node kind: its model plus view, palette and export */
export interface NodeKindDefinition<
  K extends string = string,
  N extends CalculatorNode = CalculatorNode,
  O = unknown,
> extends NodeKindModel<K, N, O> {
  view: NodeKindView<N>;
  /** Toolbar entries; none for a kind that can't be created from the toolbar */
  palette?: PaletteItem<O>[];
  exportContent: NodeExportContent<N>;
  /**
   * "Copy all values": what the node shows, as plain text, one line per row; `null` when it has
   * no value. The more menu shows the item only for kinds that define it
   */
  copyText?(node: N, value: ComputedValue): string | null;
}
