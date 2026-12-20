/**
 * The model of a node kind: creation, ports, values and validity, as data and plain functions, generic
 * over what the tool's kinds are made of. See docs/en/architecture/node-canvas/README.md, "Kinds".
 *
 * Function members are methods (not function-typed properties) so a kind's model, typed with its own
 * node type, fits the generic `NodeKindModel`.
 */
import type { Point } from '@shared/domain/geometry';
import type { PlacedNode } from '@shared/domain/wire-paths';
import type { ConnectionPointDefinition, PortDescription } from '../geometry/ports';

/** What the models of one tool's kinds are made of; each tool fills it in once */
export interface NodeModelTypes {
  /** The tool's node (every kind's node extends it) */
  node: PlacedNode;
  /** A value on a port */
  value: unknown;
  /** What `compute` gets besides the node and its inputs */
  computeContext: unknown;
  /** What `invalidPorts` gets */
  validityContext: unknown;
}

/** The values of a node's ports, by port id */
export type PortValues<V> = ReadonlyMap<string, V>;

/** What `compute` reads at a node's receivers */
export interface NodeInputs<T extends NodeModelTypes> {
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
  T extends NodeModelTypes,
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
