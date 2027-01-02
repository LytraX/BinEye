/**
 * The secrets kept on this device, as the document shown has them (DOCUMENT.md, "Security"). The
 * host keeps which ones it may use, beside the *Save to file* destinations, and gives the values of
 * those alone; they go into the secrets' store, which keeps the names in use. They are read when a
 * document has a Secret, when one has a new name, after each change in this window, and when the
 * window has the focus again. Nothing is asked of the user but by a press of theirs.
 */
import i18n from 'i18next';
import {
  hasDeviceSecrets,
  isRefused,
  type DeviceSecretsError,
  type DeviceSecretsList,
  type DeviceSecretsRefusal,
  type DeviceSecretsValues,
} from '@shared/tools/bitsmixer/device-secrets';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { ask } from '@shared/ui/dialog-system/ask';
import { focusedWindow } from '@ui/owner-window';
import { showSnack } from '@shared/ui/snack';
import {
  askPasswordInstead,
  deviceErrorText,
  isTooLong,
  openDevice,
  unlockDevice,
} from '@features/secrets/device-dialogs';
import {
  askDevice,
  changeDevice,
  onDeviceChange,
  readDeviceList,
  useDeviceSecrets,
} from '@features/secrets/device-store';
import {
  setDeviceReader,
  takeDeviceSecrets,
  typedSecret,
  untypeSecret,
  useSecrets,
  type DeviceSecrets,
} from '@/bitsmixer/stores/secrets';

/** The document shown; another object for another one */
interface Reader {
  doc: string;
  /** The document's file as the host has the choice by; "" while it has none */
  docPath: string;
  isWanted: boolean;
  /** The reading that runs. What is asked for meanwhile is read after it */
  reading?: Promise<void>;
}

let reader: Reader | null = null;

/** Whether this host keeps secrets, and gives them: in Restricted Mode VS Code doesn't */
const hasDevice = () => hasDeviceSecrets() && useDocStore.getState().isTrusted;

/** Whether one can be kept on this device now, or by what the user does for it */
export function canKeepOnDevice(list = useDeviceSecrets.getState().list): boolean {
  const { available = true, isOnlyWay } = list?.system ?? {};
  return hasDevice() && (available || !isOnlyWay);
}

export function useCanKeepOnDevice(): boolean {
  useDocStore(s => s.isTrusted);
  return useDeviceSecrets(s => canKeepOnDevice(s.list));
}

const place = ({ doc, docPath }: Reader) => ({ doc, docPath });

/** What the store has of it; `failed` when the host couldn't say */
function seenOf(
  list: DeviceSecretsList | null,
  reply: DeviceSecretsValues | DeviceSecretsRefusal
): DeviceSecrets {
  const ids = new Map(list?.secrets.map(({ name, id }) => [name, id]));
  const none = { ids, allowed: new Set<string>(), values: new Map<string, string>() };
  // A document that the host doesn't know yet may use none
  if (list && isRefused(reply) && reply.error === 'notApproved') return { ...none, state: 'ready' };
  if (!list || isRefused(reply)) return { ...none, state: 'failed' };
  return {
    state: reply.state === 'none' ? 'ready' : reply.state,
    ids,
    allowed: new Set(reply.allowed),
    values: new Map(Object.entries(reply.values)),
  };
}

async function readAll(of: Reader): Promise<void> {
  while (of.isWanted && reader === of) {
    of.isWanted = false;
    await readDeviceList();
    const reply = await askDevice({ op: 'read', ...place(of) });
    if (reader === of && !of.isWanted)
      takeDeviceSecrets(seenOf(useDeviceSecrets.getState().list, reply));
  }
}

async function read(): Promise<void> {
  const of = reader;
  if (!of || !hasDevice()) return;
  of.isWanted = true;
  of.reading ??= readAll(of).finally(() => (of.reading = undefined));
  await of.reading;
}

setDeviceReader(() => void read());
onDeviceChange(read);

/** Another document is shown; `hasSecrets`: one without any is read when it gets one */
export function openDeviceSecrets(doc: string, docPath: string, hasSecrets: boolean): void {
  reader = { doc, docPath, isWanted: false };
  if (hasSecrets) void read();
}

/** Save As: what the document may use went along to its new file */
export function moveDeviceSecrets(docPath: string): void {
  if (reader) reader.docPath = docPath;
}

/** The window has the focus again: another one may have changed them */
export const checkDeviceSecrets = read;

function say(error: DeviceSecretsError): false {
  void showSnack(deviceErrorText(error), { variant: 'error' });
  return false;
}

/** Lets this document use a secret, and has it open for that */
export async function allowOnDocument(name: string): Promise<void> {
  const of = reader;
  await readDeviceList();
  const { list } = useDeviceSecrets.getState();
  const secret = list?.secrets.find(one => one.name === name);
  if (!of || !list) return void say('failed');
  if (!secret) return void (await read(), say('notThere'));
  const reply = await changeDevice({ op: 'allow', id: secret.id, ...place(of) });
  if (isRefused(reply)) return void say(reply.error);
  if (reply.state === 'locked') await unlockDevice();
}

export async function leaveOnDocument(name: string): Promise<void> {
  const of = reader;
  const secret = useDeviceSecrets.getState().list?.secrets.find(one => one.name === name);
  if (!of || !secret) return;
  const reply = await changeDevice({ op: 'leave', id: secret.id, ...place(of) });
  if (isRefused(reply)) say(reply.error);
}

const askToReplace = (name: string) =>
  ask({
    title: i18n.t('tools.bitsmixer.nodes.secret.device.replaceTitle', { name }),
    content: i18n.t('tools.bitsmixer.nodes.secret.device.replaceText', { name }),
    icon: 'warning',
    buttons: [{ label: i18n.t('tools.bitsmixer.nodes.secret.device.replaceConfirm'), value: true }],
    cancel: i18n.t('ui.cancel'),
    window: focusedWindow(),
  });

/** Makes or replaces the secret of a name. Its id; null when the user leaves it, or it failed */
async function keep(name: string, value: string): Promise<string | null> {
  if (!(await openDevice())) return null;
  let replaces: string | undefined;
  for (;;) {
    const reply = await changeDevice({
      op: 'keep',
      name,
      value,
      ...(replaces !== undefined && { replaces }),
    });
    if (!isRefused(reply)) return reply.id;
    if (reply.error === 'nameTaken' && reply.id !== undefined && reply.id !== replaces) {
      if (!(await askToReplace(name))) return null;
      replaces = reply.id;
    } else if (
      // Known only once it was tried
      reply.error === 'noSystem' &&
      useDeviceSecrets.getState().list?.state === 'none' &&
      canKeepOnDevice()
    ) {
      if (!(await askPasswordInstead())) return null;
    } else {
      say(reply.error);
      return null;
    }
  }
}

/**
 * What is typed for a name is no typed value any more once the page has it from the device: before,
 * the node would be without one. False, which is said, when the page hasn't got it
 */
export function untypeKept(name: string, value: string): boolean {
  if (typedSecret(name) !== value) return true;
  if (useSecrets.getState().device[name] !== 'ready') return say('failed');
  untypeSecret(name, value);
  return true;
}

/**
 * Keeps the value of a name on this device, and lets the document shown use it. It asks what there
 * is to ask, and says what fails. Whether it's kept: what was typed for the name is then no typed
 * value any more, and stays one otherwise. The document needs no Secret of the name yet
 */
export async function keepOnDevice(name: string, value: string): Promise<boolean> {
  const of = reader;
  if (!of) return say('failed');
  if (isTooLong(value)) {
    void showSnack(i18n.t('ui.secrets.errors.tooLong'), { variant: 'error' });
    return false;
  }
  const id = await keep(name, value);
  if (id === null) return false;
  const allowed = await changeDevice({ op: 'allow', id, ...place(of) });
  if (isRefused(allowed)) return say(allowed.error);
  return reader !== of || untypeKept(name, value);
}

/** *Keep on this device*, for what is typed now */
export async function keepTyped(name: string): Promise<void> {
  const value = typedSecret(name);
  if (value !== undefined) await keepOnDevice(name, value);
}
