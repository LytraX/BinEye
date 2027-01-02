/**
 * The edits of a document's variables, each with what it changes on every sheet: one edit is one
 * step, wherever it was made. Each gives why it can't be made in place of an edit; none changes
 * anything that this build couldn't read.
 */
import {
  canEditVariables,
  VARIABLE_NAME,
  VARIABLE_NAME_MAX,
  withGroup,
  withNewGroup,
  type VariableGroup,
  type SecretValue,
  type VariableEnvironment,
  type VariablesRead,
} from '@shared/format/bitsmixer/variables';
import { edgeTo } from '@shared/domain/edges';
import { bytesToHex } from '@shared/utils/hex';
import { cleanName, nameProblem, nameTaken, numberedName } from '@shared/utils/names';
import { isRequestNode, withTexts } from '@shared/tools/bitsmixer/projection/request';
import { renamedSlots } from '@shared/tools/bitsmixer/projection/request-slots';
import type { BmUiNode, VariablesNode } from '@shared/tools/bitsmixer/projection/sheet';
import { templatePortId } from '@shared/tools/bitsmixer/projection/template';
import {
  isNameTaken,
  namedVariable,
  environmentOf,
  takenNames,
  valueIn,
  withGroups,
  type VariableValue,
} from '@shared/tools/bitsmixer/projection/variables';
import { mapNode, nodesRemoved, tidyChecks, type SheetGraph } from './sheet-edits';
import { renamedTemplateSlot } from './template-edits';

export interface VariablesEdit {
  variables: VariablesRead;
  /** What else it changes of each sheet of the document; the same one where nothing */
  onSheet?: <S extends SheetGraph>(sheet: S) => S;
}

/**
 * - `locked`: the document's variables, or this value, are of a newer BinEye or damaged
 * - `gone`: the document has no such group, variable or environment
 * - `name`: empty, too long, or with characters it can't have
 * - `taken`: another has the name
 * - `inText`: a text with this variable has a place of its own for the new name
 * - `last`: a group always has an environment
 */
export type VariablesRefusal = 'locked' | 'gone' | 'name' | 'taken' | 'inText' | 'last';
export type VariablesEdited<More = unknown> =
  | (VariablesEdit & More)
  | { refused: VariablesRefusal };

const refused = (why: VariablesRefusal) => ({ refused: why });
const newId = (mark: string, bytes: number): string =>
  `${mark}-${bytesToHex(crypto.getRandomValues(new Uint8Array(bytes)))}`;
export const newGroupId = (): string => newId('variables', 16);
// Two copies of a document can each get another variable, and then go into one
const newVariableId = (): string => newId('v', 8);
const newEnvironmentId = (): string => newId('e', 8);

const isNameSound = (name: string): boolean => !!name && nameProblem(name) === null;

/** A name for a group or an environment, cleaned, or why it can't have it */
function labelFor(
  text: string,
  others: readonly { name: string }[]
): { name: string } | { refused: VariablesRefusal } {
  const name = cleanName(text);
  if (!isNameSound(name)) return refused('name');
  const isTaken = nameTaken(
    name,
    others.map(other => other.name)
  );
  return isTaken ? refused('taken') : { name };
}

/** The group, where it can be changed */
function editable(
  read: VariablesRead,
  id: string
): { group: VariableGroup } | { refused: VariablesRefusal } {
  if (!canEditVariables(read)) return refused('locked');
  const group = read.groups.find(one => one.id === id);
  return group ? { group } : refused('gone');
}

const put = (read: VariablesRead, group: VariableGroup): VariablesRead =>
  withGroup(read, group.id, () => group) ?? read;

const without = (
  values: VariableEnvironment['values'],
  variable: string
): VariableEnvironment['values'] =>
  Object.fromEntries(Object.entries(values).filter(([id]) => id !== variable));

/** A group with one environment, no variables and a name that no other group has */
export function groupAdded(
  read: VariablesRead,
  { name, environment }: { name: string; environment: string }
): VariablesEdited<{ id: string }> {
  if (!canEditVariables(read)) return refused('locked');
  const [clean, first] = [cleanName(name), cleanName(environment)];
  if (!isNameSound(clean) || !isNameSound(first)) return refused('name');
  const id = newGroupId();
  const firstId = newEnvironmentId();
  const variables = withNewGroup(read, {
    id,
    name: numberedName(
      clean,
      read.groups.map(group => group.name)
    ),
    picked: firstId,
    variables: [],
    environments: [{ id: firstId, name: first, values: {} }],
  });
  return variables ? { variables, id } : refused('locked');
}

export function groupRenamed(read: VariablesRead, id: string, text: string): VariablesEdited {
  const found = editable(read, id);
  if ('refused' in found) return found;
  const label = labelFor(
    text,
    read.groups.filter(group => group.id !== id)
  );
  return 'refused' in label ? label : { variables: put(read, { ...found.group, ...label }) };
}

/** The group and, on every sheet, its nodes with their wires */
export function groupDeleted(read: VariablesRead, id: string): VariablesEdited {
  const found = editable(read, id);
  if ('refused' in found) return found;
  return {
    variables: withGroup(read, id, () => null) ?? read,
    onSheet: sheet => {
      const shows = sheet.nodes.filter(node => isOfGroup(node, id)).map(node => node.id);
      return shows.length ? { ...sheet, ...nodesRemoved(sheet, shows) } : sheet;
    },
  };
}

const isOfGroup = (node: BmUiNode, group: string): node is VariablesNode =>
  node.kind === 'variables' && node.group === group;

/** Why no variable of the document can get this name; `except`: the one that has it now */
export function variableNameRefusal(
  read: VariablesRead,
  name: string,
  except?: { group: string; variable: string }
): 'name' | 'taken' | null {
  if (!VARIABLE_NAME.test(name)) return 'name';
  const isTaken = read.groups.some(group =>
    group.variables.some(
      one => one.name === name && !(group.id === except?.group && one.id === except.variable)
    )
  );
  return isTaken ? 'taken' : null;
}

/** A variable at the end of its group, without a value in any environment */
export function variableAdded(
  read: VariablesRead,
  id: string,
  name: string
): VariablesEdited<{ id: string }> {
  const found = editable(read, id);
  if ('refused' in found) return found;
  const why = variableNameRefusal(read, name);
  if (why) return refused(why);
  const { group } = found;
  const variable = { id: newVariableId(), name };
  return {
    variables: put(read, { ...group, variables: [...group.variables, variable] }),
    id: variable.id,
  };
}

/** Whether a node's text takes the name: a wire in its place takes the place of the name */
const takesName = ({ edges }: SheetGraph, node: BmUiNode, name: string): boolean =>
  takenNames(node).includes(name) && !edgeTo(edges, { node: node.id, port: templatePortId(name) });

/**
 * A variable's name, and with it the `{{name}}` of every text that takes it by name. Not where a
 * text has the new name too: the two would become one place, and a wire in it would win
 */
export function variableRenamed(
  read: VariablesRead,
  sheets: readonly SheetGraph[],
  at: { group: string; variable: string },
  name: string
): VariablesEdited {
  const found = editable(read, at.group);
  if ('refused' in found) return found;
  const { group } = found;
  const variable = group.variables.find(one => one.id === at.variable);
  if (!variable) return refused('gone');
  if (variable.name === name) return { variables: read };
  const why = variableNameRefusal(read, name, at);
  if (why) return refused(why);
  const variables = put(read, {
    ...group,
    variables: group.variables.map(one => (one === variable ? { ...one, name } : one)),
  });
  // The texts mean the first variable of the name
  if (isNameTaken(read, { group, variable })) return { variables };
  const was = variable.name;
  const isAmbiguous = sheets.some(sheet =>
    sheet.nodes.some(node => takesName(sheet, node, was) && takenNames(node).includes(name))
  );
  if (isAmbiguous) return refused('inText');
  return { variables, onSheet: sheet => withNameIn(sheet, was, name) };
}

function withNameIn<S extends SheetGraph>(sheet: S, was: string, name: string): S {
  let next = sheet;
  for (const node of sheet.nodes) {
    if (!takesName(sheet, node, was)) continue;
    if (isRequestNode(node)) {
      const renamed = withTexts(node, text => renamedSlots(text, was, name));
      next = { ...next, nodes: mapNode(next.nodes, node.id, () => renamed) };
    } else {
      const edited = renamedTemplateSlot(next, node.id, was, name);
      if (edited) next = { ...next, nodes: edited.nodes, edges: edited.edges };
    }
  }
  return next;
}

/** A variable at another place of its group, clamped */
export function variableMoved(
  read: VariablesRead,
  at: { group: string; variable: string },
  to: number
): VariablesEdited {
  const found = editable(read, at.group);
  if ('refused' in found) return found;
  const { group } = found;
  const from = group.variables.findIndex(one => one.id === at.variable);
  if (from < 0) return refused('gone');
  const place = Math.max(0, Math.min(to, group.variables.length - 1));
  if (place === from) return { variables: read };
  const variables = group.variables.filter((_, i) => i !== from);
  variables.splice(place, 0, group.variables[from]);
  return { variables: put(read, { ...group, variables }) };
}

/** A variable with its values, and the wires from its output on every sheet; a text keeps its name */
export function variableRemoved(
  read: VariablesRead,
  at: { group: string; variable: string }
): VariablesEdited {
  const found = editable(read, at.group);
  if ('refused' in found) return found;
  const { group } = found;
  if (!group.variables.some(one => one.id === at.variable)) return refused('gone');
  return {
    variables: put(read, {
      ...group,
      variables: group.variables.filter(one => one.id !== at.variable),
      environments: group.environments.map(environment => ({
        ...environment,
        values: without(environment.values, at.variable),
      })),
    }),
    onSheet: sheet => {
      const shows = new Set(sheet.nodes.filter(n => isOfGroup(n, at.group)).map(n => n.id));
      const edges = sheet.edges.filter(
        ({ from }) => from.port !== at.variable || !shows.has(from.node)
      );
      if (edges.length === sheet.edges.length) return sheet;
      return { ...sheet, edges, nodes: tidyChecks(sheet.nodes, edges) };
    },
  };
}

function isSameValue(value: VariableValue, to: string | SecretValue | null): boolean {
  if (value === null || to === null) return value === to;
  if ('problem' in value) return false;
  if (typeof to === 'string') return 'text' in value && value.text === to;
  return 'secret' in value && value.secret === to.secret;
}

/** A variable's value in one environment: a text, a secret by its name, or null for none */
export function valueSet(
  read: VariablesRead,
  at: { group: string; environment: string; variable: string },
  to: string | SecretValue | null
): VariablesEdited {
  const found = editable(read, at.group);
  if ('refused' in found) return found;
  const { group } = found;
  const environment = group.environments.find(one => one.id === at.environment);
  if (!environment || !group.variables.some(one => one.id === at.variable)) return refused('gone');
  const value = valueIn(environment, at.variable);
  if (value && 'problem' in value && value.problem === 'newer') return refused('locked');
  if (isSameValue(value, to)) return { variables: read };
  const others = without(environment.values, at.variable);
  // What a newer BinEye added to a secret's name stays with it
  const was = value && 'secret' in value && Object(environment.values[at.variable]);
  const next = typeof to === 'object' && was ? { ...was, ...to } : to;
  const values = to === null ? others : { ...environment.values, [at.variable]: next };
  return {
    variables: put(read, {
      ...group,
      environments: group.environments.map(one => (one === environment ? { ...one, values } : one)),
    }),
  };
}

/** An environment at the end, without values, or after the one it's a copy of, with its values */
export function environmentAdded(
  read: VariablesRead,
  id: string,
  text: string,
  copyOf?: string
): VariablesEdited<{ id: string }> {
  const found = editable(read, id);
  if ('refused' in found) return found;
  const { group } = found;
  const label = labelFor(text, group.environments);
  if ('refused' in label) return label;
  const from = group.environments.findIndex(one => one.id === copyOf);
  if (copyOf !== undefined && from < 0) return refused('gone');
  const given: VariableEnvironment =
    from < 0 ? { id: '', name: '', values: {} } : group.environments[from];
  const environment = { ...given, id: newEnvironmentId(), name: label.name };
  const environments = [...group.environments];
  environments.splice(from < 0 ? environments.length : from + 1, 0, environment);
  return { variables: put(read, { ...group, environments }), id: environment.id };
}

export function environmentRenamed(
  read: VariablesRead,
  at: { group: string; environment: string },
  text: string
): VariablesEdited {
  const found = editable(read, at.group);
  if ('refused' in found) return found;
  const { group } = found;
  const environment = group.environments.find(one => one.id === at.environment);
  if (!environment) return refused('gone');
  const label = labelFor(
    text,
    group.environments.filter(one => one !== environment)
  );
  if ('refused' in label) return label;
  const environments = group.environments.map(one =>
    one === environment ? { ...one, ...label } : one
  );
  return { variables: put(read, { ...group, environments }) };
}

/**
 * An environment with its values, but never the last one. When it was the picked one the one before
 * it is, and a node that always showed it shows the picked one
 */
export function environmentRemoved(
  read: VariablesRead,
  at: { group: string; environment: string }
): VariablesEdited {
  const found = editable(read, at.group);
  if ('refused' in found) return found;
  const { group } = found;
  const index = group.environments.findIndex(one => one.id === at.environment);
  if (index < 0) return refused('gone');
  if (group.environments.length === 1) return refused('last');
  const environments = group.environments.filter((_, i) => i !== index);
  const isPicked = environmentOf(group)?.id === at.environment;
  const picked = isPicked ? { picked: environments[Math.max(0, index - 1)].id } : {};
  return {
    variables: put(read, { ...group, ...picked, environments }),
    onSheet: sheet => {
      const isFixed = (node: BmUiNode) =>
        isOfGroup(node, at.group) && node.environment === at.environment;
      if (!sheet.nodes.some(isFixed)) return sheet;
      return { ...sheet, nodes: sheet.nodes.map(n => (isFixed(n) ? withEnvironment(n, null) : n)) };
    },
  };
}

/** The environment that the document uses */
export function environmentPicked(
  read: VariablesRead,
  at: { group: string; environment: string }
): VariablesEdited {
  const found = editable(read, at.group);
  if ('refused' in found) return found;
  const { group } = found;
  if (!group.environments.some(one => one.id === at.environment)) return refused('gone');
  if (group.picked === at.environment) return { variables: read };
  return { variables: put(read, { ...group, picked: at.environment }) };
}

function withEnvironment(node: BmUiNode, environment: string | null): BmUiNode {
  if (node.kind !== 'variables' || (node.environment ?? null) === environment) return node;
  const { environment: _was, ...rest } = node;
  void _was;
  return environment === null ? rest : { ...rest, environment };
}

/** A node that always shows one environment of its group, or with null the picked one */
export function nodeFixed(nodes: BmUiNode[], id: string, environment: string | null): BmUiNode[] {
  const node = nodes.find(one => one.id === id);
  if (node?.kind !== 'variables') return nodes;
  if (environment !== null && !node.definition?.environments.some(one => one.id === environment))
    return nodes;
  const next = withEnvironment(node, environment);
  return next === node ? nodes : mapNode(nodes, id, () => next);
}

/** What an edit makes of one sheet: its own changes, and the nodes with their groups as they are now */
export function sheetAfter<S extends SheetGraph>(
  { variables, onSheet }: VariablesEdit,
  sheet: S
): S & { variables: VariablesRead } {
  const next = onSheet ? onSheet(sheet) : sheet;
  return { ...next, nodes: withGroups(next.nodes, variables), variables };
}

export interface VariableUses {
  count: number;
  /** The sheets, each once */
  places: string[];
}

/**
 * How many uses a group has, or one variable of it, and on which sheets: each of its nodes (for one
 * variable, those with a wire from it), and each place in a text that takes one by name
 */
export function variableUses(
  read: VariablesRead,
  sheets: readonly (SheetGraph & { place: string })[],
  group: string,
  variable?: string
): VariableUses {
  const isOne = (id: string) => variable === undefined || id === variable;
  const uses = sheets.map(sheet => {
    const nodes = sheet.nodes.filter(
      node =>
        isOfGroup(node, group) &&
        (variable === undefined ||
          sheet.edges.some(({ from }) => from.node === node.id && from.port === variable))
    );
    const texts = sheet.nodes.flatMap(node =>
      takenNames(node).filter(name => {
        const named = takesName(sheet, node, name) ? namedVariable(read, name) : null;
        return named?.group.id === group && isOne(named.variable.id);
      })
    );
    return { place: sheet.place, count: nodes.length + texts.length };
  });
  return {
    count: uses.reduce((sum, { count }) => sum + count, 0),
    places: [...new Set(uses.filter(({ count }) => count).map(({ place }) => place))],
  };
}

/** `root`, or `root_2`, `root_3`, … when it's taken; cut to leave room for the number */
function freeName(name: string, taken: ReadonlySet<string>): string {
  let free = name;
  for (let k = 2; taken.has(free); k++)
    free = `${name.slice(0, VARIABLE_NAME_MAX - `_${k}`.length)}_${k}`;
  return free;
}

/**
 * Copied nodes with the groups they show, for a document that may have some of these: one it has is
 * used as it is there, and another comes along, its variables under names that are free, which the
 * copied texts then have too. Where the document's can't be changed, the nodes come without theirs
 */
export function groupsBrought<S extends SheetGraph>(
  read: VariablesRead,
  copied: S & { variables: VariablesRead }
): S & { variables: VariablesRead } {
  let variables = read;
  let sheet: S = copied;
  for (const came of copied.variables.groups) {
    const there = read.groups.find(({ id }) => id === came.id);
    if (there) {
      sheet = withPlacesOf(sheet, came, there);
      continue;
    }
    const names = variables.groups.flatMap(group => group.variables.map(({ name }) => name));
    const taken = new Set(names);
    const renamed = came.variables.map(variable => {
      const name = freeName(variable.name, taken);
      taken.add(name);
      return name === variable.name ? variable : { ...variable, name };
    });
    const name = numberedName(
      came.name,
      variables.groups.map(group => group.name)
    );
    const added = withNewGroup(variables, { ...came, name, variables: renamed });
    if (!added) break;
    variables = added;
    came.variables.forEach((variable, i) => {
      if (renamed[i] === variable || isNameTaken(copied.variables, { group: came, variable }))
        return;
      sheet = withNameIn(sheet, variable.name, renamed[i].name);
    });
  }
  return { ...sheet, nodes: withGroups(sheet.nodes, variables), variables };
}

/** The nodes of a group as another document has it: by their ids, then by their names */
function withPlacesOf<S extends SheetGraph>(
  sheet: S,
  came: VariableGroup,
  there: VariableGroup
): S {
  const placeIn = <T extends { id: string; name: string }>(
    id: string | undefined,
    from: readonly T[],
    to: readonly T[]
  ): string | null => {
    const name = from.find(one => one.id === id)?.name;
    return (to.find(one => one.id === id) ?? to.find(one => one.name === name))?.id ?? null;
  };
  const shows = new Set(sheet.nodes.filter(n => isOfGroup(n, came.id)).map(n => n.id));
  if (!shows.size) return sheet;
  const nodes = sheet.nodes.map(node =>
    isOfGroup(node, came.id) && node.environment !== undefined
      ? withEnvironment(node, placeIn(node.environment, came.environments, there.environments))
      : node
  );
  const edges = sheet.edges.flatMap(edge => {
    if (!shows.has(edge.from.node)) return [edge];
    const port = placeIn(edge.from.port, came.variables, there.variables);
    if (port === null) return [];
    return port === edge.from.port ? [edge] : [{ ...edge, from: { ...edge.from, port } }];
  });
  return { ...sheet, nodes: tidyChecks(nodes, edges), edges };
}
