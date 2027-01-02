/**
 * The secrets that the document keeps itself, with a password (DOCUMENT.md, "Security"; the block's
 * format is DOCUMENT_SECRETS.md). The engine makes and opens the block, and has its key once the user
 * gave the password; here are the block that the next write puts into the manifest, and what is in
 * it. The values go into the secrets' store, where each is its node's. The block follows them just
 * before a write (`isBlockOld`, `renewBlock`), so it has nothing that no node has. While it's locked
 * it's written as it is.
 *
 * Another engine, after a stop, has no key: the values stay, and what the block hasn't got yet is
 * as a typed one until the password is given again.
 */
import i18n from 'i18next';
import {
  DOCUMENT_SECRETS_MAX,
  readSecretsBlock,
  type DocumentSecretsBlock,
  type DocumentSecretsError,
} from '@shared/tools/bitsmixer/document-secrets';
import { ask } from '@shared/ui/dialog-system/ask';
import { focusedWindow } from '@ui/owner-window';
import { showSnack } from '@shared/ui/snack';
import {
  askPasswordTwice,
  askThePassword,
  askToChangePassword,
} from '@features/secrets/password-dialogs';
import {
  documentSecrets,
  keepDocumentSecret,
  openDocumentSecrets,
  sealedDocumentSecrets,
  secretNamesInUse,
  takeDocumentSecrets,
  takeOutOfDocument,
  untieFromDocument,
  useSecrets,
  type DocumentSecret,
} from '@/bitsmixer/stores/secrets';
import { runtime } from '@/bitsmixer/engine/runtime';

const K = 'tools.bitsmixer.nodes.secret.document';

/** What the document shown keeps. Another object for another document */
interface Held {
  /** As the next write has it. Not always one that can be read; null for none */
  block: DocumentSecretsBlock | null;
  /** The values in the block, by name, once it was opened */
  inBlock: ReadonlyMap<string, string> | null;
  /** The engine has the block's key */
  hasKey: boolean;
}

const nothing = (): Held => ({ block: null, inBlock: null, hasKey: false });
let held = nothing();

/** Hears of each change of the document made here. `isOldGone`: what the file has must not stay */
let onChange: (isOldGone: boolean) => void = () => undefined;
export const onDocumentSecrets = (listener: typeof onChange): void => void (onChange = listener);

/** One at a time: a block made with a key that another password has just replaced would open with neither */
let turn: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const done = turn.then(work, work);
  turn = done.catch(() => undefined);
  return done;
}

const lock = (): void =>
  void inTurn(async () => (await runtime.ensureClient()).secretsLock()).catch((error: unknown) =>
    console.warn('bitsmixer: the key of the document’s secrets', error)
  );

/**
 * Another document is shown, or this one read from its file again: `block` is what its manifest has.
 * Before its sheets are, as their nodes take what there is for them
 */
export function showDocumentSecrets(block: unknown, isReadAgain = false): void {
  const isAsItWas = JSON.stringify(block ?? null) === JSON.stringify(held.block);
  if (isReadAgain && isAsItWas) return;
  if (held.hasKey) lock();
  // One that is damaged can be anything, and is written again as it is
  const isNone = block === undefined || block === null;
  held = { ...nothing(), block: isNone ? null : (block as DocumentSecretsBlock) };
  takeRead();
}

/** What can be read of the block without its password, for the nodes */
function takeRead(damaged = false): void {
  const read = readSecretsBlock(held.block ?? undefined);
  const state = read?.state === 'ok' ? 'locked' : read?.state;
  takeDocumentSecrets(
    read && state ? { state: damaged ? 'damaged' : state, names: new Set(read.names) } : null
  );
}

/** The block as the manifest is to have it */
export const secretsBlock = (): DocumentSecretsBlock | null => held.block;

const isLocked = () => held.block !== null && !held.hasKey;

/** Whether the block isn't what the nodes have now, or the nodes have what can't get into it */
export function isBlockOld(): boolean {
  const { inBlock, hasKey } = held;
  if (!inBlock) return false;
  const now = documentSecrets();
  if (now.some(({ name, value }) => inBlock.get(name) !== value)) return true;
  return hasKey && now.length !== inBlock.size;
}

/** The block has these from now on. Whether a value that it had is gone */
function taken(block: DocumentSecretsBlock | null, values: readonly DocumentSecret[]): boolean {
  const kept = new Set(values.map(({ value }) => value));
  const isLess = [...(held.inBlock?.values() ?? [])].some(value => !kept.has(value));
  held.block = block;
  held.inBlock = new Map(values.map(({ name, value }) => [name, value]));
  held.hasKey = true;
  sealedDocumentSecrets(values);
  return isLess;
}

/** The block made as the nodes have it now. Whether a value that it had is gone */
export function renewBlock(): Promise<boolean> {
  return inTurn(async () => {
    const of = held;
    const { block: old, inBlock, hasKey } = of;
    if (!isBlockOld()) return false;
    const isInBlock = (name: string, value: string) => inBlock?.get(name) === value;
    if (!hasKey) return (untieFromDocument(isInBlock), false);
    const values = documentSecrets();
    if (!values.length) return taken(null, values);
    const client = await runtime.ensureClient();
    const reply = await client.secretsSeal({ values, ...(old && { old }) });
    if (held !== of) return false;
    if ('block' in reply) return taken(reply.block, values);
    of.hasKey = false;
    untieFromDocument(isInBlock);
    return false;
  });
}

/** The names it keeps that no node has, where they can't be left out: it's locked */
export function lockedLeftovers(): string[] {
  const { block, hasKey } = held;
  const read = readSecretsBlock(block ?? undefined);
  if (hasKey || read?.state !== 'ok') return [];
  const inUse = secretNamesInUse();
  return read.names.filter(name => !inUse.has(name));
}

function errorText(error: DocumentSecretsError): string {
  switch (error) {
    case 'wrongPassword':
    case 'damaged':
    case 'newer':
    case 'noMemory':
    case 'tooLarge':
      return i18n.t(`${K}.errors.${error}`, { size: DOCUMENT_SECRETS_MAX / 1024 });
    default:
      return i18n.t(`${K}.errors.failed`);
  }
}

function say(text: string): void {
  void showSnack(text, { variant: 'error' });
}

/** Opens the block with a password; what is wrong, or null */
async function open(password: string, signal: AbortSignal): Promise<string | null> {
  const of = held;
  const { block } = of;
  if (!block) return errorText('locked');
  const client = await runtime.ensureClient();
  const reply = await client.secretsOpen({ block, password }, { signal });
  if (held !== of || of.block !== block) return errorText('locked');
  if ('error' in reply) {
    if (reply.error === 'damaged') takeRead(true);
    return errorText(reply.error);
  }
  const values = new Map(Object.entries(reply.values));
  of.inBlock = values;
  of.hasKey = true;
  openDocumentSecrets(values);
  return null;
}

/**
 * For a forgotten password: without it no value can be left out alone, but the whole block can. A
 * value that the page has already stays, as a typed one
 */
async function removeAll(): Promise<void> {
  const of = held;
  const yes = await ask({
    title: i18n.t(`${K}.removeAllTitle`),
    content: i18n.t(`${K}.removeAllText`),
    icon: 'warning',
    buttons: [{ label: i18n.t(`${K}.removeAllConfirm`), value: true, color: 'danger' }],
    cancel: i18n.t('ui.cancel'),
    window: focusedWindow(),
  });
  if (!yes || held !== of) return;
  held = nothing();
  takeRead();
  lock();
  onChange(true);
}

/** Asks for the password. Whether the secrets are open: not when all are removed instead */
export async function unlockDocument(): Promise<boolean> {
  let isRemoving = false;
  const isOpen = await askThePassword({
    title: i18n.t(`${K}.unlockTitle`),
    label: i18n.t(`${K}.password`),
    confirm: i18n.t('ui.secrets.unlock.confirm'),
    other: { label: i18n.t(`${K}.removeAll`), onChoose: () => (isRemoving = true) },
    run: (password, signal) => inTurn(() => open(password, signal)),
  });
  if (isRemoving) await removeAll();
  // The next Save leaves out what no node has: the document isn't as its file any more
  if (isOpen && isBlockOld()) onChange(false);
  return isOpen;
}

/** A block of these values, which `then` hears of with it; what is wrong, or null */
async function seal(
  values: readonly DocumentSecret[],
  then: (isOldGone: boolean) => void,
  password?: string,
  signal?: AbortSignal
): Promise<string | null> {
  const of = held;
  const isNew = password !== undefined;
  // Only a damaged one is there when a first password is set
  const isOldGone = isNew && of.block !== null;
  const client = await runtime.ensureClient();
  const request = { values, ...(isNew ? { password } : of.block && { old: of.block }) };
  const reply = await client.secretsSeal(request, { signal });
  if (held !== of) return errorText('locked');
  if ('error' in reply) {
    // The engine is another one since
    if (reply.error === 'locked') of.hasKey = false;
    return errorText(reply.error);
  }
  const isLess = taken(reply.block, values);
  then(isLess || isOldGone);
  return null;
}

/** The value of a name put into the block; what is wrong, or null */
function put(name: string, value: string, password?: string, signal?: AbortSignal) {
  const others = documentSecrets();
  const was = others.find(one => one.name === name)?.was;
  const values = [
    ...others.filter(one => one.name !== name),
    { name, value, ...(was !== undefined && { was }) },
  ];
  const then = (isOldGone: boolean) => {
    keepDocumentSecret(name, value);
    onChange(isOldGone);
  };
  return seal(values, then, password, signal);
}

/** *Keep in this document…*, for the value that the name has now, wherever it's from */
export async function keepInDocument(name: string): Promise<void> {
  const value = useSecrets.getState().values[name];
  if (value === undefined) return;
  const read = readSecretsBlock(held.block ?? undefined);
  const isDamaged = useSecrets.getState().document[name] === 'damaged' || read?.state === 'damaged';
  if (isLocked() && !isDamaged && !(await unlockDocument())) return;
  if (held.hasKey) {
    const wrong = await inTurn(() => put(name, value));
    if (wrong !== null && isLocked()) return keepInDocument(name);
    if (wrong !== null) say(wrong);
    return;
  }
  await askPasswordTwice({
    title: i18n.t(`${K}.setTitle`),
    about: isDamaged ? i18n.t(`${K}.replacesDamaged`) : undefined,
    label: i18n.t(`${K}.password`),
    confirm: i18n.t(`${K}.setConfirm`),
    run: (password, signal) => inTurn(() => put(name, value, password, signal)),
  });
}

/** *Take it out of the document…*. With the last one its password goes, too */
export async function takeOut(name: string): Promise<void> {
  const yes = await ask({
    title: i18n.t(`${K}.takeTitle`, { name }),
    content: i18n.t(`${K}.takeText`),
    icon: 'warning',
    buttons: [{ label: i18n.t(`${K}.takeConfirm`), value: true }],
    cancel: i18n.t('ui.cancel'),
    window: focusedWindow(),
  });
  if (yes) await leaveOut(name);
}

async function leaveOut(name: string): Promise<void> {
  if (isLocked() && !(await unlockDocument())) return;
  const rest = documentSecrets().filter(one => one.name !== name);
  if (!rest.length) {
    takeOutOfDocument(name);
    held = nothing();
    lock();
    return onChange(true);
  }
  const then = () => {
    takeOutOfDocument(name);
    onChange(true);
  };
  const wrong = await inTurn(() => seal(rest, then));
  if (wrong !== null && isLocked()) return leaveOut(name);
  if (wrong !== null) say(wrong);
}

/** *Change the document's password…*: the current one is asked for, open or not */
export async function changeDocumentPassword(): Promise<void> {
  const change = async (current: string, password: string, signal: AbortSignal) => {
    const of = held;
    const wrong = await open(current, signal);
    if (wrong !== null) return wrong;
    const values = documentSecrets();
    const old = of.block ?? undefined;
    const client = await runtime.ensureClient();
    const reply = await client.secretsSeal({ values, password, old }, { signal });
    if (held !== of) return errorText('locked');
    if ('error' in reply) {
      // The engine can have the new password's key by now
      const { block } = of;
      const again = block && (await client.secretsOpen({ block, password: current }));
      of.hasKey = !!again && 'values' in again;
      return errorText(reply.error);
    }
    taken(reply.block, values);
    onChange(true);
    return null;
  };
  await askToChangePassword({
    title: i18n.t(`${K}.changePasswordTitle`),
    run: (...typed) => inTurn(() => change(...typed)),
  });
}
