/**
 * Words' node kinds: the node canvas library's kind types (features/node-canvas/kinds/types.ts),
 * filled in with Words' values, contexts, colours and palette groups. See
 * docs/en/architecture/sheets/calculator/NODE_KINDS.md.
 */
import type { IconType } from 'react-icons';
import type { BitIntResolution } from '@shared/domain/blocks';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { NumberSheetV2 } from '@shared/format/words';
import type * as Kinds from '@features/node-canvas/kinds/types';
import type { Edge } from '@features/node-canvas/graph/edges';
import type { NodeColorToken } from './node-colors';
import type { ComputedValue, PortValues } from '../hooks/use-node-values';

/** The number sheets Number Links read (document v2 data), by sheet id */
export type NumberReferences = ReadonlyMap<string, NumberSheetV2>;

export interface ComputeContext {
  /** Number sheets that Number Links read, by sheet id */
  references: NumberReferences;
}

export interface ValidityContext {
  nodes: CalculatorNode[];
  /** Each input's edge from its real source, through Reroutes (`sourceEdges`) */
  edges: readonly Edge[];
  /** Port values per node (from computeNodeValues) */
  portValues: ReadonlyMap<string, PortValues>;
  /** Bit resolution per Number node (from computeNodeValues) */
  nodeBitResolutions: Map<string, BitIntResolution>;
  /** Sheets that Number Link nodes can reference, by sheet id */
  references: { has(sheetId: string): boolean };
}

/**
 * The sidebar's groups, in their order (see palette.ts). The folded ones are kept in the user's
 * settings by these names
 */
export type PaletteGroup =
  | 'number'
  | 'wiring'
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
    /** The node links a number sheet: the entry asks for a number sheet first, and
     * `options` gets the chosen sheet's id */
    numberSheet?: boolean;
    /** The row's icon, in place of the colour bar: a monitor's own, a Number Link's link */
    mark?: IconType;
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

/** A sidebar entry that creates a node of the kind */
export type PaletteItem<O> = Kinds.PaletteItem<WordsNodeKinds, O> & WordsNodeKinds['paletteItem'];

/** Everything about one node kind: its model plus view and palette */
export type NodeKindDefinition<
  K extends string = string,
  N extends CalculatorNode = CalculatorNode,
  O = unknown,
> = Kinds.NodeKindDefinition<WordsNodeKinds, K, N, O>;
