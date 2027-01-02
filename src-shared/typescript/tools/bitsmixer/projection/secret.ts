/** The Secret node: how its value is read, and what the engine's graph has of it */
import { SECRET_NAME, type SecretNodeDoc } from '../../../format/bitsmixer/schema';
import { variableSecrets } from '../../../format/bitsmixer/variables';
import { base64ToBytes } from '../../../utils/base64';
import { bytesToHex, hexToBytes, parseHexInput } from '../../../utils/hex';
import type { BmNode } from '../client/types';
import { variableTextId } from './hidden-ids';
import { isRequestNode, hasCookies } from './request';
import type { BmSheet, BmUiNode } from './sheet';
import { environmentOf, outputGiven, withNames } from './variables';

const SECRET_NAME_MAX = 64;

export type SecretForm = SecretNodeDoc['form'];
export const SECRET_FORMS: readonly SecretForm[] = ['text', 'hex', 'base64'];
/** A typed value by its secret's name; undefined for one that has none */
export type SecretOf = (name: string) => string | undefined;

/** The type a form gives */
export const secretType = (form: SecretForm): 'text' | 'bytes' =>
  form === 'text' ? 'text' : 'bytes';

/**
 * The name of each secret that a document has: of its Secret nodes, and of every environment of its
 * variables (`raw`, as the document has them), also of one that no sheet uses now. What keeps, saves
 * or offers the document's secrets goes by it
 */
export function secretNamesIn(
  nodes: Iterable<{ kind?: string; type?: string; name?: unknown }>,
  raw: unknown
): Set<string> {
  const names = new Set<string>();
  for (const { kind, type, name } of nodes)
    if ((kind ?? type) === 'secret' && typeof name === 'string') names.add(name);
  for (const { name } of variableSecrets(raw)) names.add(name);
  return names;
}

/** A secret on a sheet: its node, or the value that names it in an environment */
export interface SheetSecret {
  name: string;
  is: object;
}

const onSheets = new WeakMap<readonly BmUiNode[], ReadonlyMap<string, SheetSecret>>();

/**
 * A sheet's secrets by the ids that the engine has them by: its Secret nodes, what its Variables nodes
 * give, and what its texts take by name
 */
export function sheetSecrets(
  given: Pick<BmSheet, 'nodes' | 'edges' | 'variables'>
): ReadonlyMap<string, SheetSecret> {
  const { nodes } = withNames(given);
  const known = onSheets.get(nodes);
  if (known) return known;
  const found = new Map<string, SheetSecret>();
  onSheets.set(nodes, found);
  for (const node of nodes) {
    if (node.kind === 'secret') found.set(node.id, { name: node.name, is: node });
    if (node.kind !== 'variables' || !node.definition) continue;
    const environment = environmentOf(node.definition, node.environment);
    for (const { id } of node.definition.variables) {
      const value = outputGiven(node, id);
      if (!value || !('secret' in value)) continue;
      const is = Object(environment?.values[id]) as object;
      found.set(variableTextId(node.id, id), { name: value.secret, is });
    }
  }
  return found;
}

/**
 * The Secrets of a sheet, and every node that something made with one is wired into. So is a reply's
 * text with cookies in it, and all of a reply that a secret came back in (`isReplyCovered`)
 */
export function madeWithSecrets(
  given: Pick<BmSheet, 'nodes' | 'edges' | 'variables'>,
  isReplyCovered: (request: string) => boolean = () => false
): ReadonlySet<string> {
  const { nodes, edges } = withNames(given);
  const secrets = sheetSecrets(given);
  const requests = new Set(nodes.filter(isRequestNode).map(({ id }) => id));
  const made = new Set([
    ...nodes.filter(({ kind }) => kind === 'secret').map(({ id }) => id),
    ...[...requests].filter(isReplyCovered),
    ...edges
      .filter(
        ({ from }) =>
          (requests.has(from.node) && hasCookies(from.port)) ||
          secrets.has(variableTextId(from.node, from.port))
      )
      .map(({ to }) => to.node),
  ]);
  if (!made.size) return made;
  const into = new Map<string, string[]>();
  for (const { from, to } of edges) into.set(from.node, [...(into.get(from.node) ?? []), to.node]);
  // Those added meanwhile are gone through too
  for (const id of made) {
    // A reply isn't made of what was sent
    if (requests.has(id) && !isReplyCovered(id)) continue;
    for (const next of into.get(id) ?? []) made.add(next);
  }
  return made;
}

/** The bytes of a typed value, or null where its form doesn't read it; an empty one is no value */
export function secretBytes(form: SecretForm, typed: string): Uint8Array | null {
  const bytes = readAs(form, typed);
  return bytes?.length ? bytes : null;
}

function readAs(form: SecretForm, typed: string): Uint8Array | null {
  if (form === 'text') return new TextEncoder().encode(typed);
  if (form === 'hex') {
    const hex = parseHexInput(typed);
    return hex === null ? null : hexToBytes(hex);
  }
  // Keys are often in the form for addresses, and without the signs at the end
  const digits = typed.replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  return base64ToBytes(digits.padEnd(Math.ceil(digits.length / 4) * 4, '='));
}

/**
 * The engine's node. The value goes as hex: a JSON text that doesn't parse could be quoted in the
 * parser's message
 */
export function secretInput(
  { name, form }: { name: string; form: SecretForm },
  typed: string | undefined
): BmNode {
  const valueType = secretType(form);
  const bytes = typed === undefined ? null : secretBytes(form, typed);
  return {
    type: 'input',
    secret: true,
    value: bytes ? { hex: bytesToHex(bytes), valueType } : { missing: name, valueType },
  };
}

/** A secret's name out of another node's, as such names are written: "API key" is API_KEY */
export function secretNameFrom(name: string, isTaken: (name: string) => boolean): string {
  const words = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .toUpperCase();
  let base = words || 'SECRET';
  if (/^\d/.test(base)) base = `_${base}`;
  if (SECRET_NAME.test(name)) base = name;
  for (let k = 1; ; k++) {
    const end = k === 1 ? '' : `_${k}`;
    const made = base.slice(0, SECRET_NAME_MAX - end.length) + end;
    if (!isTaken(made)) return made;
  }
}

/** A new secret's name: one that no secret of the document has, as two with one name are one secret */
export function newSecretName(taken: ReadonlySet<string>): string {
  for (let k = 1; ; k++) {
    const name = k === 1 ? 'SECRET' : `SECRET_${k}`;
    if (!taken.has(name)) return name;
  }
}
