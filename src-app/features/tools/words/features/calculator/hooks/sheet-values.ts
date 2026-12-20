/**
 * Selectors over the document store for a calculator sheet: the number sheets its Number Links
 * read, its values and its invalid ports. They are memoized on the sheet's nodes and edges and on
 * the referenced sheets, and share structure with their previous result: a node's value (or its
 * set of invalid ports) keeps its identity while it is equal. So a node component gets new props,
 * and re-renders, only when its own data or a value it shows changes.
 * Spec: docs/en/architecture/sheets/calculator/RENDERING_AND_PERFORMANCE.md.
 */
import { CalculatorSheetV2, NumberSheetV2 } from '@shared/format/words';
import { BitIntResolution } from '@shared/domain/blocks';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { SheetId } from '@shared/tools/words/domain/sheet';
import {
  DocumentData,
  selectCalculatorSheet,
  selectNumberSheet,
  useDocumentStore,
} from '@/words/stores/document-store';
import { Edge, nodeEdges, portKey } from '@shared/domain/edges';
import {
  getInvalidPorts,
  getNodeConnectionDefinitions,
} from '@shared/tools/words/edit/connection-helpers';
import { isReferencedNumberNode } from '@shared/tools/words/node-types/number/model';
import { sourceEdges } from '@shared/tools/words/node-types/reroute/wires';
import type { NumberReferences } from '@shared/tools/words/node-types/model-types';
import {
  ComputedValue,
  computeNodeValues,
  getNodeDetail,
  getNodeValue,
  PortValues,
} from '@shared/tools/words/node-values';

const NO_NODES: CalculatorNode[] = [];
const NO_EDGES: Edge[] = [];
const NO_PORTS: ReadonlySet<string> = new Set();

/** The nodes of a calculator sheet (unknown kinds included, as their v2 objects) */
export function sheetNodes(sheet: CalculatorSheetV2 | null): CalculatorNode[] {
  return (sheet?.nodes as CalculatorNode[] | undefined) ?? NO_NODES;
}

export function sheetEdges(sheet: CalculatorSheetV2 | null): Edge[] {
  return sheet?.edges ?? NO_EDGES;
}

/** The sheet's edges with each input's real source, through Reroutes (`sourceEdges`) */
export function selectSheetSources(state: DocumentData, sheetId: SheetId): readonly Edge[] {
  const sheet = selectCalculatorSheet(state, sheetId);
  return sourceEdges(sheetNodes(sheet), sheetEdges(sheet));
}

export interface SheetValues {
  nodes: CalculatorNode[];
  edges: readonly Edge[];
  /** The number sheets the Number Links read */
  references: NumberReferences;
  /** Port values of every node */
  ports: ReadonlyMap<string, PortValues>;
  /** Bit resolution per Number node that has a value */
  bitResolutions: Map<string, BitIntResolution>;
  /** The value each node shows; equal values keep their identity across changes */
  nodeValues: ReadonlyMap<string, ComputedValue>;
  /** The second value of the nodes whose body shows one (DIV's remainder); identity as above */
  nodeDetails: ReadonlyMap<string, ComputedValue>;
  /** Keys (`portKey`) of the ports whose connection is invalid */
  invalidPorts: ReadonlySet<string>;
  /** The invalid ports of each node that has some; equal sets keep their identity */
  invalidPortsByNode: ReadonlyMap<string, ReadonlySet<string>>;
}

const EMPTY_VALUES: SheetValues = {
  nodes: NO_NODES,
  edges: NO_EDGES,
  references: new Map(),
  ports: new Map(),
  bitResolutions: new Map(),
  nodeValues: new Map(),
  nodeDetails: new Map(),
  invalidPorts: NO_PORTS,
  invalidPortsByNode: new Map(),
};

const referencesCache = new WeakMap<readonly CalculatorNode[], NumberReferences>();

/**
 * The number sheets the Number Links of `nodes` read (a link to a missing sheet has none). The
 * same map while the nodes and those sheets are unchanged.
 */
export function selectReferences(
  state: DocumentData,
  nodes: readonly CalculatorNode[]
): NumberReferences {
  const previous = referencesCache.get(nodes);
  const next = new Map<string, NumberSheetV2>();

  for (const node of nodes) {
    if (isReferencedNumberNode(node)) {
      const sheet = selectNumberSheet(state, node.refId);
      if (sheet) next.set(node.refId, sheet);
    }
  }

  if (
    previous &&
    previous.size === next.size &&
    [...next].every(([id, sheet]) => previous.get(id) === sheet)
  ) {
    return previous;
  }
  referencesCache.set(nodes, next);
  return next;
}

/**
 * Whether two values are the same: pattern, width, sign and float format tag. The tag counts, or a
 * node whose result only changes format (an `FCVT` of 0 from binary16 to bfloat16) wouldn't
 * re-render (FLOAT_OPERATION.md, "The format tag")
 */
export function sameValue(a: ComputedValue | undefined, b: ComputedValue | undefined): boolean {
  return (
    a === b ||
    (!!a &&
      !!b &&
      a.value === b.value &&
      a.bits === b.bits &&
      a.signed === b.signed &&
      a.float === b.float)
  );
}

function sameSet(a: ReadonlySet<string> | undefined, b: ReadonlySet<string>): boolean {
  return !!a && a.size === b.size && [...b].every(key => a.has(key));
}

function computeSheetValues(
  nodes: CalculatorNode[],
  edges: readonly Edge[],
  references: NumberReferences,
  previous: SheetValues | undefined
): SheetValues {
  const { ports, bitResolutionMap: bitResolutions } = computeNodeValues(nodes, edges, references);
  const invalidPorts = getInvalidPorts(nodes, edges, {
    portValues: ports,
    nodeBitResolutions: bitResolutions,
    references,
  });

  const nodeValues = new Map<string, ComputedValue>();
  const nodeDetails = new Map<string, ComputedValue>();
  const invalidPortsByNode = new Map<string, ReadonlySet<string>>();

  for (const node of nodes) {
    const value = getNodeValue(node, ports.get(node.id));
    const previousValue = previous?.nodeValues.get(node.id);
    nodeValues.set(node.id, sameValue(previousValue, value) ? (previousValue ?? null) : value);
    const detail = getNodeDetail(node, ports.get(node.id));
    if (detail !== null) {
      const previousDetail = previous?.nodeDetails.get(node.id);
      nodeDetails.set(
        node.id,
        sameValue(previousDetail, detail) ? (previousDetail ?? null) : detail
      );
    }

    // The node's ports: its own, and the ends of its edges
    const own = new Set<string>();
    const candidates = [
      ...getNodeConnectionDefinitions(node).map(def => def.id),
      ...nodeEdges(edges, node.id)
        .flatMap(edge => [edge.from, edge.to])
        .filter(ref => ref.node === node.id)
        .map(ref => ref.port),
    ];
    for (const port of candidates) {
      const key = portKey({ node: node.id, port });
      if (invalidPorts.has(key)) own.add(key);
    }
    if (own.size > 0) {
      const previousSet = previous?.invalidPortsByNode.get(node.id);
      invalidPortsByNode.set(node.id, sameSet(previousSet, own) ? (previousSet ?? own) : own);
    }
  }

  return {
    nodes,
    edges,
    references,
    ports,
    bitResolutions,
    nodeValues,
    nodeDetails,
    invalidPorts,
    invalidPortsByNode,
  };
}

const valuesCache = new Map<SheetId, SheetValues>();

/** A calculator sheet's values (see `SheetValues`), memoized per sheet */
export function selectSheetValues(state: DocumentData, sheetId: SheetId): SheetValues {
  const sheet = selectCalculatorSheet(state, sheetId);
  if (!sheet) {
    return EMPTY_VALUES;
  }

  const nodes = sheetNodes(sheet);
  const references = selectReferences(state, nodes);
  const previous = valuesCache.get(sheetId);

  if (
    previous &&
    previous.nodes === nodes &&
    previous.edges === sheet.edges &&
    previous.references === references
  ) {
    return previous;
  }

  const values = computeSheetValues(nodes, sheet.edges, references, previous);
  valuesCache.set(sheetId, values);
  return values;
}

/** The invalid ports of a node (an empty set when it has none) */
export function nodeInvalidPorts(values: SheetValues, nodeId: string): ReadonlySet<string> {
  return values.invalidPortsByNode.get(nodeId) ?? NO_PORTS;
}

// Hooks

export function useCalculatorSheet(sheetId: SheetId): CalculatorSheetV2 | null {
  return useDocumentStore(state => selectCalculatorSheet(state, sheetId));
}

export function useSheetValues(sheetId: SheetId): SheetValues {
  return useDocumentStore(state => selectSheetValues(state, sheetId));
}

/**
 * The edges of a calculator sheet with each input's real source, through Reroutes (`sourceEdges`);
 * re-renders only when they change
 */
export function useSheetSources(sheetId: SheetId): readonly Edge[] {
  return useDocumentStore(state => selectSheetSources(state, sheetId));
}

/** The number sheet a Number Link reads; `null` when it is missing (or for a Number) */
export function useNumberReference(refId: SheetId | null | undefined): NumberSheetV2 | null {
  return useDocumentStore(state => selectNumberSheet(state, refId));
}
