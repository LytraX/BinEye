/** What is asked about the secrets on this device: the master password, and a secret's value */
import i18n from 'i18next';
import { ask } from '@shared/ui/dialog-system/ask';
import {
  DEVICE_SECRET_MAX,
  isDeviceSecretName,
  isRefused,
  type DeviceSecret,
  type DeviceSecretsError,
} from '@shared/tools/bitsmixer/device-secrets';
import { askFields, type FieldProblem } from './ask-fields';
import { changeDevice, readDeviceList, useDeviceSecrets } from './device-store';

const K = 'ui.secrets';

/** Why the secrets can't be opened, or what was asked wasn't done */
export function deviceErrorText(error: DeviceSecretsError): string {
  switch (error) {
    case 'noSystem':
    case 'keyLost':
    case 'damaged':
    case 'newer':
    case 'notThere':
    case 'locked':
      return i18n.t(`${K}.errors.${error}`);
    default:
      return i18n.t(`${K}.errors.failed`);
  }
}

/** Why this computer can't keep the key, or null when it can */
export function noSystemText(): string | null {
  const system = useDeviceSecrets.getState().list?.system;
  if (!system || system.available) return null;
  return i18n.t(`${K}.why.${system.why ?? 'noService'}`);
}

const passwordProblem = (error: DeviceSecretsError): string =>
  error === 'wrongPassword' ? i18n.t(`${K}.unlock.wrong`) : deviceErrorText(error);

const isByPassword = () => useDeviceSecrets.getState().list?.by === 'password';

/** Asks for the password that opens them. Whether they are open */
export function askPassword(): Promise<boolean> {
  return askFields({
    title: i18n.t(`${K}.unlock.title`),
    fields: [{ name: 'password', label: i18n.t(`${K}.password`), isSecret: true }],
    confirm: i18n.t(`${K}.unlock.confirm`),
    run: async ({ password }) => {
      const reply = await changeDevice({ op: 'unlock', password });
      return isRefused(reply) ? { field: 'password', text: passwordProblem(reply.error) } : null;
    },
  });
}

/** Opens them as they are kept: with the password, or by the system's own question */
export async function unlockDevice(): Promise<boolean> {
  if (isByPassword()) return askPassword();
  const reply = await changeDevice({ op: 'unlock' });
  return !isRefused(reply) && reply.state === 'ready';
}

/**
 * Has them open for what comes next, or a first file made with a password where this computer can't
 * keep its key. False when the user leaves it
 */
export async function openDevice(): Promise<boolean> {
  await readDeviceList();
  const { list } = useDeviceSecrets.getState();
  if (list?.state === 'locked') return unlockDevice();
  if (list?.state === 'none' && !list.system.available) return askPasswordInstead();
  return true;
}

/** This computer can't keep the key, and there is no file yet: a password can */
export function askPasswordInstead(): Promise<boolean> {
  const why = noSystemText() ?? i18n.t(`${K}.why.noService`);
  return askNewPassword(`${why} ${i18n.t(`${K}.passwordInstead`)}`);
}

/** A new master password in the place of the system's key. Whether it's set */
export function askNewPassword(about?: string): Promise<boolean> {
  return askFields({
    title: i18n.t(`${K}.newPassword.title`),
    about,
    fields: [
      { name: 'password', label: i18n.t(`${K}.newPassword.password`), isSecret: true },
      { name: 'again', label: i18n.t(`${K}.again`), isSecret: true },
    ],
    note: i18n.t(`${K}.forgotten`),
    confirm: i18n.t(`${K}.newPassword.confirm`),
    run: async ({ password, again }) => {
      if (password !== again) return { field: 'again', text: i18n.t(`${K}.notSame`) };
      const reply = await changeDevice({ op: 'protect', by: 'password', password });
      return isRefused(reply) ? { field: 'password', text: deviceErrorText(reply.error) } : null;
    },
  });
}

const currentField = () =>
  ({
    name: 'current',
    label: i18n.t(`${K}.changePassword.current`),
    isSecret: true,
  }) as const;

/** Another master password for the one there is, which is asked for whether they're open or not */
export function askOtherPassword(): Promise<boolean> {
  type Field = 'current' | 'password' | 'again';
  const run = async (typed: Record<Field, string>): Promise<FieldProblem<Field> | null> => {
    const { current, password, again } = typed;
    if (password !== again) return { field: 'again', text: i18n.t(`${K}.notSame`) };
    const reply = await changeDevice({ op: 'protect', by: 'password', password, current });
    return isRefused(reply) ? { field: 'current', text: passwordProblem(reply.error) } : null;
  };
  return askFields<Field>({
    title: i18n.t(`${K}.changePassword.title`),
    fields: [
      currentField(),
      { name: 'password', label: i18n.t(`${K}.changePassword.password`), isSecret: true },
      { name: 'again', label: i18n.t(`${K}.changePassword.again`), isSecret: true },
    ],
    note: i18n.t(`${K}.forgotten`),
    confirm: i18n.t(`${K}.changePassword.confirm`),
    run,
  });
}

/** Gives the key to this computer in the place of the master password, which is asked for */
export function askToStopPassword(): Promise<boolean> {
  return askFields({
    title: i18n.t(`${K}.noPassword.title`),
    about: i18n.t(`${K}.noPassword.text`),
    fields: [currentField()],
    confirm: i18n.t(`${K}.noPassword.confirm`),
    run: async ({ current }) => {
      const reply = await changeDevice({ op: 'protect', by: 'system', current });
      return isRefused(reply) ? { field: 'current', text: passwordProblem(reply.error) } : null;
    },
  });
}

/** A secret for the list, or another value for one that is in it */
export function askSecret(old?: DeviceSecret): Promise<boolean> {
  const value = {
    name: 'value',
    label: i18n.t(`${K}.value`),
    isSecret: true,
    lines: true,
  } as const;
  type Field = 'name' | 'value';
  const run = async (typed: Record<Field, string>): Promise<FieldProblem<Field> | null> => {
    const name = old?.name ?? typed.name.trim();
    if (!isDeviceSecretName(name)) return { field: 'name', text: i18n.t('ui.names.secretName') };
    if (isTooLong(typed.value)) return { field: 'value', text: i18n.t(`${K}.errors.tooLong`) };
    const reply = await changeDevice({
      op: 'keep',
      name,
      value: typed.value,
      ...(old && { replaces: old.id }),
    });
    if (!isRefused(reply)) return null;
    if (reply.error === 'nameTaken')
      return { field: 'name', text: i18n.t(`${K}.add.taken`, { name }) };
    return { field: 'value', text: deviceErrorText(reply.error) };
  };
  return askFields<Field>({
    title: old ? i18n.t(`${K}.change.title`, { name: old.name }) : i18n.t(`${K}.add.title`),
    fields: old ? [value] : [{ name: 'name', label: i18n.t(`${K}.name`) }, value],
    confirm: i18n.t(old ? `${K}.change.confirm` : `${K}.add.confirm`),
    run,
  });
}

export const isTooLong = (value: string): boolean =>
  new TextEncoder().encode(value).length > DEVICE_SECRET_MAX;

export async function askToDelete({ name }: DeviceSecret): Promise<boolean> {
  const yes = await ask({
    title: i18n.t(`${K}.delete.title`, { name }),
    content: i18n.t(`${K}.delete.text`),
    icon: 'warning',
    buttons: [{ label: i18n.t(`${K}.delete.confirm`), value: true, color: 'danger' }],
    cancel: i18n.t('ui.cancel'),
  });
  return yes === true;
}

export async function askToStartEmpty(): Promise<boolean> {
  const yes = await ask({
    title: i18n.t(`${K}.startEmpty.title`),
    content: i18n.t(`${K}.startEmpty.text`),
    icon: 'warning',
    buttons: [{ label: i18n.t(`${K}.startEmpty.confirm`), value: true, color: 'danger' }],
    cancel: i18n.t('ui.cancel'),
  });
  return yes === true;
}
