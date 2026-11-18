/**
 * Words' node kinds: the node canvas library's kind types (features/node-canvas/kinds/types.ts),
 * filled in with Words' values, contexts, colours and palette groups. See
 * docs/en/architecture/sheets/calculator/NODE_KINDS.md.
 */
import type { BitIntResolution } from '@shared/tools/words/domain/blocks';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { NumberSheetV2 } from '@shared/format/document';
import type * as Kinds from '@features/node-canvas/kinds/types';
import type { Edge } from '../graph/edges';
import type { ComputedValue, PortValues } from '../hooks/use-node-values';

export type { MoreMenuProps } from '@features/node-canvas/kinds/types';

/** A node colour in the theme: `tools.words.sheets.calculator.nodes.<token>.accent` */
export type NodeColorToken =
  | 'numberAtomic'
  | 'numberReference'
  | 'operationBitwise'
  | 'mapper'
  | 'selector'
  | 'composer'
  | 'converter'
  | 'monitor'
  | 'switch';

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

/** Toolbar groups, in toolbar order (see palette.ts) */
export type PaletteGroup =
  | 'number'
  | 'mapper'
  | 'selector'
  | 'composer'
  | 'converter'
  | 'monitor'
  | 'operation-logic'
  | 'operation-math'
  | 'operation-bits'
  | 'operation-compare'
  | 'operation-width'
  | 'operation-float';

/** What Words' kinds are made of */
export interface WordsNodeKinds extends Kinds.NodeKindTypes {
  node: CalculatorNode;
  value: ComputedValue;
  computeContext: ComputeContext;
  validityContext: ValidityContext;
  colorToken: NodeColorToken;
  paletteGroup: PaletteGroup;
  paletteItem: {
    /** The node links a number sheet: the entry opens a menu of number sheets first, and
     * `options` gets the chosen sheet's id */
    numberSheet?: boolean;
  };
}

/** What `compute` reads at a node's receivers */
export type NodeInputs = Kinds.NodeInputs<WordsNodeKinds>;

/**
 * The plain-TypeScript part of a kind (no React): creation, ports, values and validity. The
 * evaluator, validity and the store use it through `models.ts`.
 *
 * @typeParam K the kind id (the node's `type`, plus `.<subtype>` for types that have one, see
 *   `kindOf`)
 * @typeParam N the kind's store node
 * @typeParam O the options `create` takes (`void` for none)
 */
export type NodeKindModel<
  K extends string = string,
  N extends CalculatorNode = CalculatorNode,
  O = unknown,
> = Kinds.NodeKindModel<WordsNodeKinds, K, N, O>;

/** Props of a kind's node component (the sheet passes them) */
export type KindNodeProps = Kinds.KindNodeProps<WordsNodeKinds>;

export type NodeKindView<N> = Kinds.NodeKindView<WordsNodeKinds, N>;

/** A toolbar entry that creates a node of the kind */
export type PaletteItem<O> = Kinds.PaletteItem<WordsNodeKinds, O> & WordsNodeKinds['paletteItem'];

/** Everything about one node kind: its model plus view and palette */
export type NodeKindDefinition<
  K extends string = string,
  N extends CalculatorNode = CalculatorNode,
  O = unknown,
> = Kinds.NodeKindDefinition<WordsNodeKinds, K, N, O>;
