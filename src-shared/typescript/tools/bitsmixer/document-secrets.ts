/**
 * The secrets that a document keeps with a password (docs/en/architecture/formats/DOCUMENT_SECRETS.md):
 * what its manifest's `secrets` tells without the password, and what the engine is asked and answers.
 * The engine makes the block and opens it; here it's an object to keep as it is.
 */
import { SECRET_NAME } from '../../format/bitsmixer/schema';

/** As the engine gave it, or a manifest has it: written again whole, with what this version doesn't know */
export type DocumentSecretsBlock = Record<string, unknown>;

/** What a block tells without its password */
export interface DocumentSecretsRead {
  /**
   * `ok`: it can be tried with a password, which may still say `damaged`. `newer`: written by a newer
   * BinEye, and left as it is
   */
  state: 'ok' | 'newer' | 'damaged';
  /** The secrets it keeps; none where they can't be read */
  names: string[];
}

/** The version this BinEye reads and writes */
const VERSION = 1;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function namesOf(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const names = value.filter(
    (name): name is string => typeof name === 'string' && SECRET_NAME.test(name)
  );
  return names.length === value.length && new Set(names).size === names.length ? names : null;
}

/** A manifest's `secrets`: null when it has none */
export function readSecretsBlock(value: unknown): DocumentSecretsRead | null {
  if (value === undefined) return null;
  if (!isObject(value)) return { state: 'damaged', names: [] };
  const { version, key, names: listed, nonce, values } = value;
  const names = namesOf(listed);
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1)
    return { state: 'damaged', names: names ?? [] };
  if (version > VERSION) return { state: 'newer', names: names ?? [] };
  const isWhole =
    names !== null && isObject(key) && typeof nonce === 'string' && typeof values === 'string';
  return { state: isWhole ? 'ok' : 'damaged', names: names ?? [] };
}

/** The most that one value, and that all of them have, in UTF-8 bytes */
export const DOCUMENT_SECRET_MAX = 1 << 20;
export const DOCUMENT_SECRETS_MAX = 4 << 20;

export interface SealedValue {
  name: string;
  value: string;
  /** The name it has in `old`, when it has another one now */
  was?: string;
}

export interface SealSecrets {
  /** All that the block is to keep: what isn't here is taken out */
  values: readonly SealedValue[];
  /** A new password, and with it a new key. Without one the key of the block that was opened or made last */
  password?: string;
  /**
   * The block there was, for what this version doesn't know in it. It has to be open: another password
   * is given once `secretsOpen` took the current one
   */
  old?: DocumentSecretsBlock;
}

export interface OpenSecrets {
  block: DocumentSecretsBlock;
  password: string;
}

export type DocumentSecretsError =
  /** The engine has no key, or another block's: it was never opened, locked, or another engine runs now */
  | 'locked'
  | 'wrongPassword'
  | 'damaged'
  /** Written by a newer BinEye */
  | 'newer'
  /** The 64 MiB that a password's key takes can't be had */
  | 'noMemory'
  /** Past DOCUMENT_SECRET_MAX or DOCUMENT_SECRETS_MAX */
  | 'tooLarge'
  /** By the signal, or by `secretsLock` */
  | 'cancelled';

export interface SecretsRefusal {
  error: DocumentSecretsError;
}

export type SealedSecrets = { block: DocumentSecretsBlock } | SecretsRefusal;
export type OpenedSecrets = { values: Record<string, string> } | SecretsRefusal;
