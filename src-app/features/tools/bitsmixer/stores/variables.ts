/**
 * The document's variables (format/bitsmixer/variables.ts). The one that is edited is here; each
 * sheet of the document has it too, shown or not, and each Variables node its group, as the chains'
 * catalogue and an instance's definition are: what reads a sheet needs nothing else. An edit changes
 * all of them at once, which is one step.
 */
import i18n from 'i18next';
import { create } from 'zustand';
import type { ManifestDoc } from '@shared/format/bitsmixer/schema';
import {
  canEditVariables,
  NO_VARIABLES,
  secretNamed,
  type VariableGroup,
  type VariablesRead,
} from '@shared/format/bitsmixer/variables';
import {
  groupAdded,
  groupDeleted,
  groupRenamed,
  nodeFixed,
  environmentAdded,
  environmentPicked,
  environmentRemoved,
  environmentRenamed,
  sheetAfter,
  valueSet,
  variableAdded,
  variableMoved,
  variableNameRefusal,
  variableRemoved,
  variableRenamed,
  variableUses,
  type VariablesEdit,
  type VariablesEdited,
  type VariablesRefusal,
  type VariableUses,
} from '@shared/tools/bitsmixer/edit/variables-edits';
import { nameHistoryEdit } from './history-hint';
import { environmentChosen, environmentCopied, variablesByUser } from './own-requests';
import { allSheets, changeDocumentSheets } from './sheets-store';
import { setGroupMaker, useSheetStore } from './sheet-store';
import { variableKey, type GivenVariable } from '@shared/tools/bitsmixer/projection/variables';

export const useVariables = create<{ read: VariablesRead }>(() => ({ read: NO_VARIABLES }));

export const variablesNow = (): VariablesRead => useVariables.getState().read;

/** The document's own, beside sheets that have them already: another document, or a step */
export function setVariables(read: VariablesRead): void {
  if (read !== variablesNow()) useVariables.setState({ read });
}

/** The document's variables as they are saved: as they came, until an edit changes them */
export function putVariables(manifest: ManifestDoc): void {
  const { raw } = variablesNow();
  if (raw === undefined) delete manifest.variables;
  else manifest.variables = raw;
}

/** An edit made everywhere at once; `typed`: what the user put in a variable with it */
export function applyVariables(edit: VariablesEdit, typed?: GivenVariable): void {
  variablesByUser(
    () => {
      setVariables(edit.variables);
      changeDocumentSheets(sheet => {
        const next = sheetAfter(edit, sheet);
        const isSame =
          next.nodes === sheet.nodes &&
          next.edges === sheet.edges &&
          next.variables === sheet.variables;
        return isSame ? sheet : next;
      });
    },
    allSheets,
    typed
  );
}

/** One step with this name; why it can't be made, or null */
function commit(
  action: string,
  subject: string | undefined,
  edited: VariablesEdited,
  typed?: GivenVariable
): VariablesRefusal | null {
  if ('refused' in edited) return edited.refused;
  if (edited.variables === variablesNow() && !edited.onSheet) return null;
  nameHistoryEdit(action, subject);
  applyVariables(edited, typed);
  return null;
}

type Added = { id: string } | { refused: VariablesRefusal };

function add(action: string, subject: string, edited: VariablesEdited<{ id: string }>): Added {
  const refused = commit(action, subject, edited);
  return refused === null && 'id' in edited ? { id: edited.id } : { refused: refused ?? 'gone' };
}

interface VariablePlace {
  group: string;
  variable: string;
}
interface EnvironmentPlace {
  group: string;
  environment: string;
}

const groupNow = (id: string) => variablesNow().groups.find(group => group.id === id);
const nameOf = (id: string): string | undefined => groupNow(id)?.name;
const variableName = ({ group, variable }: VariablePlace): string | undefined =>
  groupNow(group)?.variables.find(one => one.id === variable)?.name;
const environmentName = ({ group, environment }: EnvironmentPlace): string | undefined =>
  groupNow(group)?.environments.find(one => one.id === environment)?.name;

/** A new group with one environment; no node shows it yet */
export function addGroup(name: string, environment: string): Added {
  const added = add('newVariables', name, groupAdded(variablesNow(), { name, environment }));
  const picked = 'id' in added && groupNow(added.id)?.picked;
  if (picked) environmentChosen(added.id, picked);
  return added;
}

/** A group with a name that is free, for the node that is added with it */
export function newGroup(): VariableGroup | null {
  const environment = i18n.t('tools.bitsmixer.nodes.variables.environmentName', { number: 1 });
  const added = addGroup(i18n.t('tools.bitsmixer.nodes.variables.title'), environment);
  return ('id' in added && groupNow(added.id)) || null;
}
setGroupMaker(node => {
  const group = newGroup();
  return group && { ...node, group };
});

export const renameGroup = (id: string, name: string): VariablesRefusal | null =>
  commit('renameVariables', nameOf(id), groupRenamed(variablesNow(), id, name));

/** With its nodes on every sheet: the caller asks first when it is used (`usesOf`) */
export const deleteGroup = (id: string): VariablesRefusal | null =>
  commit('deleteVariables', nameOf(id), groupDeleted(variablesNow(), id));

export const addVariable = (group: string, name: string): Added =>
  add('addVariable', name, variableAdded(variablesNow(), group, name));

/** With each `{{name}}` that takes it, on every sheet */
export const renameVariable = (at: VariablePlace, name: string): VariablesRefusal | null =>
  commit(
    'renameVariable',
    variableName(at),
    variableRenamed(variablesNow(), allSheets(), at, name)
  );

/** Why a variable can't get this name; `at`: the one that has another now */
export function variableNameWhy(name: string, at?: VariablePlace): VariablesRefusal | null {
  const read = variablesNow();
  if (!at) return canEditVariables(read) ? variableNameRefusal(read, name) : 'locked';
  const edited = variableRenamed(read, allSheets(), at, name);
  return 'refused' in edited ? edited.refused : null;
}

export const moveVariable = (at: VariablePlace, to: number): VariablesRefusal | null =>
  commit('moveVariable', variableName(at), variableMoved(variablesNow(), at, to));

export const removeVariable = (at: VariablePlace): VariablesRefusal | null =>
  commit('removeVariable', variableName(at), variableRemoved(variablesNow(), at));

export type ValuePlace = VariablePlace & EnvironmentPlace;

const placed = ({ group, variable, environment }: ValuePlace) => ({
  group,
  key: variableKey(group, variable),
  environment,
  chosenBy: group,
});

/** What the user types for a variable in one environment; null takes its value away */
export function setValue(at: ValuePlace, text: string | null): VariablesRefusal | null {
  const typed = text === null ? undefined : { ...placed(at), text };
  return commit('setVariable', variableName(at), valueSet(variablesNow(), at, text), typed);
}

/** The value is the secret's with this name, from now on; the variables have the name alone */
export function nameSecret(at: ValuePlace, secret: string): VariablesRefusal | null {
  const edited = valueSet(variablesNow(), at, { secret });
  return commit('nameVariableSecret', variableName(at), edited, { ...placed(at), secret });
}

export const addEnvironment = (group: string, name: string): Added =>
  add('addEnvironment', name, environmentAdded(variablesNow(), group, name));

export function copyEnvironment({ group, environment }: EnvironmentPlace, name: string): Added {
  const from = groupNow(group)?.environments.find(({ id }) => id === environment);
  const added = add(
    'copyEnvironment',
    name,
    environmentAdded(variablesNow(), group, name, environment)
  );
  if (from && 'id' in added)
    environmentCopied(
      Object.entries(from.values).flatMap(([variable, value]) => {
        const at = placed({ group, variable, environment });
        const secret = secretNamed(value);
        if (secret !== null) return { ...at, secret };
        return typeof value === 'string' ? { ...at, text: value } : [];
      }),
      added.id
    );
  return added;
}

export const renameEnvironment = (at: EnvironmentPlace, name: string): VariablesRefusal | null =>
  commit('renameEnvironment', environmentName(at), environmentRenamed(variablesNow(), at, name));

export const removeEnvironment = (at: EnvironmentPlace): VariablesRefusal | null =>
  commit('removeEnvironment', environmentName(at), environmentRemoved(variablesNow(), at));

/** The environment that the whole document uses. Nothing is sent by it */
export function pickEnvironment(at: EnvironmentPlace): VariablesRefusal | null {
  const edited = environmentPicked(variablesNow(), at);
  const refused = commit('pickEnvironment', environmentName(at), edited);
  if (refused === null) environmentChosen(at.group, at.environment);
  return refused;
}

/** A node of the sheet shown always shows this environment, or with null the picked one */
export function fixNode(id: string, environment: string | null): void {
  const { nodes } = useSheetStore.getState();
  const next = nodeFixed(nodes, id, environment);
  if (next === nodes) return;
  const edit: VariablesEdit = {
    variables: variablesNow(),
    onSheet: sheet => (sheet.nodes === nodes ? { ...sheet, nodes: next } : sheet),
  };
  commit('fixEnvironment', id, edit);
  if (environment !== null) environmentChosen(id, environment);
}

/** How often a group is used, or one variable of it, and on which sheets */
export const usesOf = (group: string, variable?: string): VariableUses =>
  variableUses(
    variablesNow(),
    allSheets().map(sheet => ({ ...sheet, place: sheet.displayName })),
    group,
    variable
  );
