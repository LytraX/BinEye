/** The Secret node: how its value is read, and what the engine's graph has of it */
import { SECRET_NAME, type SecretNodeDoc } from '../../../format/bitsmixer/schema';
import { base64ToBytes } from '../../../utils/base64';
import { bytesToHex, hexToBytes, parseHexInput } from '../../../utils/hex';
import type { BmNode } from '../client/types';
import type { FlowSheet } from './ports';
import { hasCookies } from './request';
import type { BmUiNode } from './sheet';

const SECRET_NAME_MAX = 64;

export type SecretForm = SecretNodeDoc['form'];
export const SECRET_FORMS: readonly SecretForm[] = ['text', 'hex', 'base64'];
/** A typed value by its secret's name; undefined for one that has none */
export type SecretOf = (name: string) => string | undefined;

/** The type a form gives */
export const secretType = (form: SecretForm): 'text' | 'bytes' =>
  form === 'text' ? 'text' : 'bytes';

/**
 * The Secrets of a sheet, and every node that something made with one is wired into. So is a reply's
 * text with cookies in it, and all of a reply that a secret came back in (`isReplyCovered`)
 */
export function madeWithSecrets(
  { nodes, edges }: FlowSheet,
  isReplyCovered: (request: string) => boolean = () => false
): ReadonlySet<string> {
  const requests = new Set(nodes.filter(({ kind }) => kind === 'request').map(({ id }) => id));
  const made = new Set([
    ...nodes.filter(({ kind }) => kind === 'secret').map(({ id }) => id),
    ...[...requests].filter(isReplyCovered),
    ...edges
      .filter(({ from }) => requests.has(from.node) && hasCookies(from.port))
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

/** A new secret's name: one that no secret here has, as two with one name are one secret */
export function newSecretName(nodes: readonly BmUiNode[]): string {
  const taken = new Set(nodes.map(node => (node.kind === 'secret' ? node.name : '')));
  for (let k = 1; ; k++) {
    const name = k === 1 ? 'SECRET' : `SECRET_${k}`;
    if (!taken.has(name)) return name;
  }
}
