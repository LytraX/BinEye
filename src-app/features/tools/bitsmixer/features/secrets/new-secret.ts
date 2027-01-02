/**
 * The dialog that makes a value that is there already a secret's: its name, and whether it's kept.
 * On this device it's kept there first, as the page alone may have the value afterwards; where the
 * host keeps none, the document can, with a password
 */
import i18n from 'i18next';
import type { newSecretRefusal } from '@shared/tools/bitsmixer/edit/node-name';
import { exactText } from '@shared/tools/bitsmixer/edit/input-value';
import { DEFAULT_ENCODING } from '@shared/tools/bitsmixer/encodings/encodings';
import type { SecretForm } from '@shared/tools/bitsmixer/projection/secret';
import { bytesToHex } from '@shared/utils/hex';
import { showSnack } from '@shared/ui/snack';
import { askFields } from '@features/secrets/ask-fields';
import { isTooLong } from '@features/secrets/device-dialogs';
import { canKeepOnDevice, checkDeviceSecrets, keepOnDevice, untypeKept } from './device';
import { keepInDocument } from './in-document';

const K = 'tools.bitsmixer.nodes.secret.make';

/** A value as a secret's is typed */
export interface TypedValue {
  form: SecretForm;
  value: string;
}

/** Text only where it gives the very same bytes */
export function typedValue(bytes: Uint8Array): TypedValue {
  const text = exactText(bytes, DEFAULT_ENCODING);
  return text === null ? { form: 'hex', value: bytesToHex(bytes) } : { form: 'text', value: text };
}

export interface NewSecret {
  title: string;
  /** The one that stands in the field at first */
  name: string;
  note: string;
  confirm: string;
  refusalOf: (name: string) => ReturnType<typeof newSecretRefusal>;
  /** As it is when this answers; words: why there is none */
  valueOf: () => Promise<TypedValue | string>;
  /** While the device's questions were open an agent, or the user, could change the document */
  isAsItWas: (name: string, kept: TypedValue) => Promise<boolean>;
  become: (name: string, typed: TypedValue) => void;
  /** What is said when it isn't as it was */
  onlyKept: (name: string) => string;
}

async function keepAndBecome(secret: NewSecret, name: string, typed: TypedValue): Promise<void> {
  if (!(await keepOnDevice(name, typed.value))) return;
  if (!(await secret.isAsItWas(name, typed))) {
    void showSnack(secret.onlyKept(name), { variant: 'warning' });
    return;
  }
  secret.become(name, typed);
  await checkDeviceSecrets();
  untypeKept(name, typed.value);
}

export async function askForNewSecret(secret: NewSecret): Promise<void> {
  let toKeep: { name: string; typed: TypedValue } | undefined;
  let inDocument: string | undefined;
  const canBeHere = canKeepOnDevice();
  // Without either it stays until the document is closed
  await askFields<'name'>({
    title: secret.title,
    fields: [{ name: 'name', label: i18n.t(`${K}.name`), text: secret.name }],
    choice: { label: i18n.t(`${K}.${canBeHere ? 'keep' : 'keepInDocument'}`), isOn: true },
    note: secret.note,
    confirm: secret.confirm,
    run: async (typed, isKept, signal) => {
      const problem = (text: string) => ({ field: 'name' as const, text });
      const name = typed.name.trim();
      const refused = secret.refusalOf(name);
      if (refused) return problem(i18n.t(refused.key, refused.values));
      const value = await secret.valueOf();
      if (signal.aborted) return null;
      if (typeof value === 'string') return problem(value);
      if (isTooLong(value.value)) return problem(i18n.t(`${K}.tooLong`));
      // What is asked to keep it takes the place of this dialog
      if (isKept && canBeHere) toKeep = { name, typed: value };
      else {
        secret.become(name, value);
        if (isKept) inDocument = name;
      }
      return null;
    },
  });
  if (toKeep) await keepAndBecome(secret, toKeep.name, toKeep.typed);
  if (inDocument !== undefined) await keepInDocument(inDocument);
}
