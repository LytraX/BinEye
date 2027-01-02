/**
 * The document's variables (docs/en/architecture/bitsmixer/DOCUMENT.md, "Variables"): groups of
 * names with a text for each, in one or more environments of which one is picked. The value is read
 * here and never changed by a read: what this build doesn't know, or can't use, is written back as
 * it came.
 */
import {
  array,
  literal,
  looseObject,
  optional,
  record,
  string,
  unknown,
  type infer as zInfer,
} from 'zod/mini';
import { isPlainObject } from '../../utils/object';
import { ID_PATTERN, SECRET_NAME } from './schema';

export const VARIABLES_VERSION = 1;

/** As a request's `{{name}}` and a Template's slots are written, so that each can be one */
export const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
export const VARIABLE_NAME_MAX = 64;

const VariableSchema = looseObject({ id: string(), name: string() });
const VariableEnvironmentSchema = looseObject({
  id: string(),
  name: string(),
  /**
   * By the variable's id: a text, a secret by its name (`secretNamed`), or another object, of a newer
   * BinEye. One that isn't there has none
   */
  values: record(string(), unknown()),
});
const VariableGroupSchema = looseObject({
  id: string(),
  name: string(),
  picked: optional(string()),
  variables: array(VariableSchema),
  environments: array(VariableEnvironmentSchema),
});
const VariablesSchema = looseObject({
  version: literal(VARIABLES_VERSION),
  groups: array(unknown()),
});

export type Variable = zInfer<typeof VariableSchema>;
export type VariableEnvironment = zInfer<typeof VariableEnvironmentSchema>;
export type VariableGroup = zInfer<typeof VariableGroupSchema>;
export type VariablesDoc = zInfer<typeof VariablesSchema>;

/** A value that is a secret's: its name alone, as what the secret is never goes into the variables */
export interface SecretValue {
  secret: string;
}

/** The secret that a value names; null for a text, and for what this build doesn't know */
export function secretNamed(value: unknown): string | null {
  if (!isPlainObject(value)) return null;
  const { secret } = value;
  return typeof secret === 'string' && SECRET_NAME.test(secret) ? secret : null;
}

/** A place in the variables that names a secret */
export interface NamedSecret {
  name: string;
  /** The value itself: the same object for as long as nothing changes it */
  value: object;
  /** Where it is, by the ids on the way to it */
  at: string;
}

const NO_SECRETS: readonly NamedSecret[] = [];
const secretsOf = new WeakMap<object, readonly NamedSecret[]>();

/**
 * Every secret that the variables name, in every environment, picked or not. Also where this build
 * can't use what is around it: a secret that isn't counted is lost at the next save
 */
export function variableSecrets(raw: unknown): readonly NamedSecret[] {
  if (typeof raw !== 'object' || raw === null) return NO_SECRETS;
  const known = secretsOf.get(raw);
  if (known) return known;
  const found: NamedSecret[] = [];
  const open: { value: object; at: string }[] = [{ value: raw, at: '' }];
  for (const { value, at } of open) {
    const name = secretNamed(value);
    if (name !== null) found.push({ name, value, at });
    for (const [key, inner] of Object.entries(value)) {
      if (typeof inner !== 'object' || inner === null) continue;
      const id: unknown = Array.isArray(value) && 'id' in inner ? inner.id : key;
      open.push({ value: inner, at: `${at}/${typeof id === 'string' ? id : key}` });
    }
  }
  const secrets = found.length ? found : NO_SECRETS;
  secretsOf.set(raw, secrets);
  return secrets;
}

export interface VariablesRead {
  /** `newer` and `damaged`: nothing of it can be used or changed here */
  state: 'none' | 'known' | 'newer' | 'damaged';
  /** As the document has it, or gets it */
  raw: unknown;
  /** Those this build can use, in the document's order */
  groups: readonly VariableGroup[];
  /** How many of its groups it can't: they stay in their places */
  unreadable: number;
}

export const NO_VARIABLES: VariablesRead = {
  state: 'none',
  raw: undefined,
  groups: [],
  unreadable: 0,
};

const areIds = (ids: readonly string[]): boolean =>
  new Set(ids).size === ids.length && ids.every(id => ID_PATTERN.test(id));

const readGroups = new WeakMap<object, VariableGroup | null>();

/** The same object for the same entry: a group that didn't change is known by it */
function groupIn(entry: unknown): VariableGroup | null {
  if (!isPlainObject(entry)) return null;
  const known = readGroups.get(entry);
  if (known !== undefined) return known;
  const { success, data } = VariableGroupSchema.safeParse(entry);
  const isSound =
    success &&
    ID_PATTERN.test(data.id) &&
    data.environments.length > 0 &&
    areIds(data.variables.map(({ id }) => id)) &&
    areIds(data.environments.map(({ id }) => id));
  const group = isSound ? data : null;
  readGroups.set(entry, group);
  return group;
}

const reads = new WeakMap<object, VariablesRead>();

/** The manifest's `variables`. The same value gives the same answer, by identity */
export function variablesOf(raw: unknown): VariablesRead {
  if (raw === undefined) return NO_VARIABLES;
  if (!isPlainObject(raw)) return { ...NO_VARIABLES, state: 'damaged', raw };
  let read = reads.get(raw);
  if (!read) reads.set(raw, (read = readVariables(raw)));
  return read;
}

function readVariables(raw: Record<string, unknown>): VariablesRead {
  const { version } = raw;
  if (Number.isSafeInteger(version) && Number(version) > VARIABLES_VERSION)
    return { ...NO_VARIABLES, state: 'newer', raw };
  const known = VariablesSchema.safeParse(raw);
  if (!known.success) return { ...NO_VARIABLES, state: 'damaged', raw };
  const groups = new Map<string, VariableGroup>();
  for (const entry of known.data.groups) {
    const group = groupIn(entry);
    // Of two with one id the first is the group
    if (group && !groups.has(group.id)) groups.set(group.id, group);
  }
  return {
    state: 'known',
    raw,
    groups: [...groups.values()],
    unreadable: known.data.groups.length - groups.size,
  };
}

/** Whether this build may change the document's variables */
export const canEditVariables = ({ state }: VariablesRead): boolean =>
  state === 'none' || state === 'known';

/**
 * The variables with one group changed (`change` gives null to take it away), or with one more at
 * the end: every other entry stays the object it was. Null where they can't be changed
 */
export function withGroup(
  read: VariablesRead,
  id: string,
  change: (group: VariableGroup) => VariableGroup | null
): VariablesRead | null {
  const at = entriesOf(read).findIndex(entry => groupIn(entry)?.id === id);
  const group = groupIn(entriesOf(read)[at]);
  if (!canEditVariables(read) || !group) return null;
  const next = change(group);
  if (next === group) return read;
  const entries: unknown[] = [...entriesOf(read)];
  entries.splice(at, 1, ...(next ? [next] : []));
  return withEntries(read, entries);
}

export function withNewGroup(read: VariablesRead, group: VariableGroup): VariablesRead | null {
  if (!canEditVariables(read) || read.groups.some(({ id }) => id === group.id)) return null;
  return withEntries(read, [...entriesOf(read), group]);
}

function entriesOf({ raw }: VariablesRead): readonly unknown[] {
  return isPlainObject(raw) && Array.isArray(raw.groups) ? raw.groups : [];
}

function withEntries({ raw }: VariablesRead, groups: unknown[]): VariablesRead {
  const more = isPlainObject(raw) ? raw : {};
  const hasMore = Object.keys(more).some(key => key !== 'version' && key !== 'groups');
  // The key goes with the last group, unless it has more than this build knows
  if (!groups.length && !hasMore) return NO_VARIABLES;
  return variablesOf({ ...more, version: VARIABLES_VERSION, groups });
}
