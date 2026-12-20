/**
 * The models of Words' node kinds: the library's (NodeKindModel), filled in with Words' values and
 * contexts. Their views: the app's `node-types/types.ts`. See
 * docs/en/architecture/sheets/calculator/NODE_KINDS.md.
 */
import type { BitIntResolution } from '@shared/domain/blocks';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { NumberSheetV2 } from '@shared/format/words';
import type * as Models from '@features/node-canvas/kinds/model';
import type { Edge } from '@shared/domain/edges';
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

/** What the models of Words' kinds are made of */
export interface WordsNodeModels extends Models.NodeModelTypes {
  node: CalculatorNode;
  value: ComputedValue;
  computeContext: ComputeContext;
  validityContext: ValidityContext;
}

/** What `compute` reads at a node's receivers */
export type NodeInputs = Models.NodeInputs<WordsNodeModels>;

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
> = Models.NodeKindModel<WordsNodeModels, K, N, O>;
