/**
 * What the document's variables give on a sheet: to the outputs of its Variables nodes, and by name
 * to each `{{name}}` of a request and each slot of a Template that has no wire. Every reader of a
 * sheet's values asks here, so that a wire wins over a name everywhere.
 */
import type { PortRef } from '../../../format/words';
import {
  secretNamed,
  withGroup,
  type Variable,
  type VariableGroup,
  type VariableEnvironment,
  type SecretValue,
  type VariablesRead,
} from '../../../format/bitsmixer/variables';
import { edgeTo, nodeIn } from './lookup';
import { isRequestNode, requestNames } from './request';
import type { BmEdge, BmSheet, BmUiNode, VariablesNode } from './sheet';
import { TEMPLATE_OP, templateNamesOf, templatePortId } from './template';

/**
 * A variable's text, the name of the secret that is its value, why it can't be used here, or null for
 * an environment that has none
 */
export type VariableValue = GivenValue | { problem: 'newer' | 'damaged' } | null;
type GivenValue = { text: string } | SecretValue;

/** The group's environment with this id, or without one the picked: the first, if none is */
export function environmentOf(group: VariableGroup, id?: string): VariableEnvironment | null {
  if (id !== undefined)
    return group.environments.find(environment => environment.id === id) ?? null;
  return (
    group.environments.find(environment => environment.id === group.picked) ??
    group.environments[0] ??
    null
  );
}

export function valueIn(environment: VariableEnvironment | null, variable: string): VariableValue {
  if (!environment || !Object.prototype.hasOwnProperty.call(environment.values, variable))
    return null;
  const value = environment.values[variable];
  if (typeof value === 'string') return { text: value };
  const secret = secretNamed(value);
  if (secret !== null) return { secret };
  const isObject = typeof value === 'object' && value !== null && !Array.isArray(value);
  return { problem: isObject ? 'newer' : 'damaged' };
}

export interface NamedVariable {
  group: VariableGroup;
  variable: Variable;
}

/** The variable a name stands for: of two with one name, the first */
export function namedVariable({ groups }: VariablesRead, name: string): NamedVariable | null {
  for (const group of groups) {
    const variable = group.variables.find(one => one.name === name);
    if (variable) return { group, variable };
  }
  return null;
}

/** Whether another variable before this one has its name, which stands for that one */
export function isNameTaken(read: VariablesRead, { group, variable }: NamedVariable): boolean {
  const first = namedVariable(read, variable.name);
  return !!first && (first.group.id !== group.id || first.variable.id !== variable.id);
}

/** Where a name's value is from, for a text that takes it: also when its environment has none */
export interface NamedValue extends NamedVariable {
  environment: VariableEnvironment | null;
  value: VariableValue;
}

export function namedValue(read: VariablesRead, name: string): NamedValue | null {
  const named = namedVariable(read, name);
  if (!named) return null;
  const environment = environmentOf(named.group);
  return { ...named, environment, value: valueIn(environment, named.variable.id) };
}

/** What a Variables node's output gives: by its own environment, or the picked one */
export function outputValue(
  { definition, environment }: VariablesNode,
  port: string
): VariableValue {
  if (!definition?.variables.some(({ id }) => id === port)) return null;
  return valueIn(environmentOf(definition, environment), port);
}

/** What an output gives the engine; a secret without a value is one too */
export function outputGiven(node: VariablesNode, port: string): GivenValue | null {
  const value = outputValue(node, port);
  return value && !('problem' in value) ? value : null;
}

/** The nodes with their groups as the document has them now; the same array when none differs */
export function withGroups(nodes: BmUiNode[], { groups }: VariablesRead): BmUiNode[] {
  let isChanged = false;
  const next = nodes.map(node => {
    if (node.kind !== 'variables') return node;
    const definition = groups.find(({ id }) => id === node.group);
    if (definition === node.definition) return node;
    isChanged = true;
    return { ...node, definition };
  });
  return isChanged ? next : nodes;
}

/**
 * The sheet with each other choice of environments for some groups, at most `most`: what a pick
 * would make of it
 */
export function pickedCombinations<S extends Pick<BmSheet, 'nodes' | 'variables'>>(
  sheet: S,
  groups: ReadonlySet<string>,
  most: number
): S[] {
  const { variables } = sheet;
  if (!variables) return [];
  let all: VariablesRead[] = [variables];
  for (const { id, environments } of variables.groups) {
    if (!groups.has(id)) continue;
    const picked = environments.map(environment => environment.id);
    all = all
      .flatMap(read =>
        picked.map(to => withGroup(read, id, one => ({ ...one, picked: to })) ?? read)
      )
      .slice(0, most);
  }
  const now = JSON.stringify(variables.groups.map(group => environmentOf(group)?.id));
  return all
    .filter(read => JSON.stringify(read.groups.map(group => environmentOf(group)?.id)) !== now)
    .map(read => ({ ...sheet, nodes: withGroups(sheet.nodes, read), variables: read }));
}

const NO_NAMES: readonly string[] = [];
const taken = new WeakMap<BmUiNode, readonly string[]>();

/** The names a node's texts have a place for */
export function takenNames(node: BmUiNode): readonly string[] {
  const known = taken.get(node);
  if (known) return known;
  let names = NO_NAMES;
  if (isRequestNode(node)) names = requestNames(node);
  else if (node.kind === 'op' && node.op === TEMPLATE_OP) names = templateNamesOf(node.params);
  else return names;
  taken.set(node, names);
  return names;
}

const NAMED = '~named';
const namedId = (reader: string) => reader + NAMED;
/** Whether a wire of `withNames` stands for a name that a text takes */
export const isNamedWire = ({ from }: BmEdge): boolean => from.node.endsWith(NAMED);

type Graph = Pick<BmSheet, 'nodes' | 'edges'>;
const filled = new WeakMap<
  readonly BmUiNode[],
  WeakMap<readonly BmEdge[], { variables: VariablesRead; graph: Graph }>
>();

/**
 * The sheet with a wire for each name that a text takes: from a node beside its reader, which no
 * sheet has, whose outputs are the names. A name without a value has no wire, as an unwired port
 */
export function withNames<S extends Graph & Pick<BmSheet, 'variables'>>(sheet: S): S {
  const { variables, nodes, edges } = sheet;
  if (!variables?.groups.length) return sheet;
  let byEdges = filled.get(nodes);
  if (!byEdges) filled.set(nodes, (byEdges = new WeakMap()));
  let known = byEdges.get(edges);
  if (known?.variables !== variables) {
    known = { variables, graph: named(nodes, edges, variables) };
    byEdges.set(edges, known);
  }
  return known.graph.nodes === nodes ? sheet : { ...sheet, ...known.graph };
}

function named(nodes: BmUiNode[], edges: BmEdge[], variables: VariablesRead): Graph {
  const givers: VariablesNode[] = [];
  const wires: BmEdge[] = [];
  for (const node of nodes) {
    const values: [name: string, value: unknown][] = takenNames(node).flatMap(name => {
      if (edgeTo(edges, { node: node.id, port: templatePortId(name) })) return [];
      const { environment: from, variable, value } = namedValue(variables, name) ?? {};
      return from && variable && value && !('problem' in value)
        ? [[name, from.values[variable.id]]]
        : [];
    });
    if (!values.length) continue;
    const id = namedId(node.id);
    const environment = { id: NAMED, name: '', values: Object.fromEntries(values) };
    const definition = {
      id: NAMED,
      name: '',
      variables: values.map(([name]) => ({ id: name, name })),
      environments: [environment],
    };
    givers.push({ id, x: node.x, y: node.y, kind: 'variables', group: NAMED, definition });
    for (const [name] of values)
      wires.push({
        from: { node: id, port: name },
        to: { node: node.id, port: templatePortId(name) },
      });
  }
  return givers.length
    ? { nodes: [...nodes, ...givers], edges: [...edges, ...wires] }
    : { nodes, edges };
}

/** How many environments a group has */
export const environmentsOf = (variables: VariablesRead | undefined, group: string): number =>
  variables?.groups.find(({ id }) => id === group)?.environments.length ?? 0;

/** A variable in the environment that it gives its value from */
export interface PlacedVariable {
  group: string;
  /** Its own in the document, whatever it's called */
  key: string;
  environment: string;
  /** What has that environment chosen: the node that is fixed to it, or its group */
  chosenBy: string;
  /** The name that a text takes it by; none from a Variables node's own output */
  name?: string;
}

/** A variable whose value comes as it is into a port */
export type GivenVariable = PlacedVariable &
  ({ text: string; secret?: undefined } | { secret: string; text?: undefined });

export const variableKey = (group: string, variable: string): string => `${group} ${variable}`;

/** The variable that a name stands for, with a value or without */
export function variableByName(variables: VariablesRead, name: string): PlacedVariable | null {
  const named = namedVariable(variables, name);
  if (!named) return null;
  const { group, variable } = named;
  const { id } = group;
  const environment = environmentOf(group)?.id ?? '';
  return { group: id, key: variableKey(id, variable.id), environment, chosenBy: id, name };
}

/** The variable that an output is, with a value or without, of a sheet with its names (`withNames`) */
export function variableOf(
  { nodes, variables }: Pick<BmSheet, 'nodes' | 'variables'>,
  { node: id, port }: PortRef
): PlacedVariable | null {
  const node = nodeIn(nodes, id);
  if (node?.kind !== 'variables' || !node.definition) return null;
  if (node.group === NAMED) return variables ? variableByName(variables, port) : null;
  const environment = environmentOf(node.definition, node.environment)?.id ?? '';
  const chosenBy = node.environment === undefined ? node.group : id;
  return { group: node.group, key: variableKey(node.group, port), environment, chosenBy };
}

/** `variableOf` with what it gives; null where it has no value */
export function variableAt(
  sheet: Pick<BmSheet, 'nodes' | 'variables'>,
  from: PortRef
): GivenVariable | null {
  const node = nodeIn(sheet.nodes, from.node);
  const given = node?.kind === 'variables' && outputGiven(node, from.port);
  const variable = given && variableOf(sheet, from);
  return variable ? { ...variable, ...given } : null;
}

/** The variable wired straight into a port, or taken there by name, with nothing but reroutes between */
export function variableInto(
  sheet: Pick<BmSheet, 'nodes' | 'edges' | 'variables'>,
  to: PortRef
): GivenVariable | null {
  const seen = new Set<string>();
  for (let edge = edgeTo(sheet.edges, to); edge; ) {
    if (edge.converter) return null;
    const { from }: BmEdge = edge;
    if (nodeIn(sheet.nodes, from.node)?.kind !== 'reroute') return variableAt(sheet, from);
    if (seen.has(from.node)) return null;
    seen.add(from.node);
    edge = edgeTo(sheet.edges, { node: from.node, port: 'in' });
  }
  return null;
}
