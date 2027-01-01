/**
 * The engine's commands for the secrets a document keeps, for tests: a block names what was sealed
 * into it, which only this has, so a value found in a file wasn't put there by them
 */
import type {
  DocumentSecretsBlock,
  OpenedSecrets,
  OpenSecrets,
  SealedSecrets,
  SealSecrets,
} from '@shared/tools/bitsmixer/document-secrets';
import { isPlainObject } from '@shared/utils/object';

/** By a block's `values`: which password opens it, and to what */
const sealed = new Map<string, { password: string; values: Record<string, string> }>();
const passwords = new Map<string, string>();
/** The salt of the block that is open: the engine's key, which another engine hasn't got */
export const secretsKey = { salt: null as string | null };
/** What the engine was asked to seal, in order */
export const seals: SealSecrets[] = [];
let made = 0;

const saltOf = ({ key }: DocumentSecretsBlock) => (key as { salt: string }).salt;

export const secretsCommands = {
  secretsSeal: (request: SealSecrets): Promise<SealedSecrets> => {
    const { values, password, old } = request;
    seals.push(request);
    if (old && saltOf(old) !== secretsKey.salt) return Promise.resolve({ error: 'locked' });
    if (password !== undefined) {
      secretsKey.salt = `salt-${++made}`;
      passwords.set(secretsKey.salt, password);
    }
    const { salt } = secretsKey;
    if (salt === null) return Promise.resolve({ error: 'locked' });
    const id = `sealed-${++made}`;
    sealed.set(id, {
      password: passwords.get(salt) ?? '',
      values: Object.fromEntries(values.map(({ name, value }) => [name, value])),
    });
    const names = values.map(({ name }) => name);
    const block = { version: 1, key: { salt }, names, nonce: `${made}`, values: id };
    return Promise.resolve({ block });
  },
  secretsOpen: ({ block, password }: OpenSecrets): Promise<OpenedSecrets> => {
    const found = isPlainObject(block) && sealed.get(String(block.values));
    if (!found) return Promise.resolve({ error: 'damaged' });
    if (found.password !== password) return Promise.resolve({ error: 'wrongPassword' });
    secretsKey.salt = saltOf(block);
    return Promise.resolve({ values: found.values });
  },
  secretsLock: () => {
    secretsKey.salt = null;
    return Promise.resolve();
  },
};
