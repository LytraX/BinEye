/**
 * *Make this a secret…* on an Input: its value is a secret's from then on, and what BinEye keeps of
 * the document has it nowhere any more (`leaveNothingOld`): no sheet, no step, no working copy,
 * and no part of the file after the next Save. To be kept on this device it's kept there first: the
 * Input stays as it was unless that is done, as the page alone has the value afterwards. Where the
 * host keeps none, the document can, with a password.
 */
import i18n from 'i18next';
import { newSecretRefusal } from '@shared/tools/bitsmixer/edit/node-name';
import { exactText } from '@shared/tools/bitsmixer/edit/input-value';
import { DEFAULT_ENCODING } from '@shared/tools/bitsmixer/encodings/encodings';
import { DEVICE_SECRET_MAX } from '@shared/tools/bitsmixer/device-secrets';
import { lookOf, type InputLook } from '@shared/tools/bitsmixer/input-look';
import { secretNameFrom, type SecretForm } from '@shared/tools/bitsmixer/projection/secret';
import type { InputNode } from '@shared/tools/bitsmixer/projection/sheet';
import { bytesToHex } from '@shared/utils/hex';
import { showSnack } from '@shared/ui/snack';
import { askFields } from '@features/secrets/ask-fields';
import { isTooLong } from '@features/secrets/device-dialogs';
import { documents } from '@/bitsmixer/features/document/document';
import { flushInputs } from '@/bitsmixer/features/document/input-flush';
import { readValue } from '@/bitsmixer/features/document/read-value';
import { dropCopyOf } from '@/bitsmixer/features/sheets/bitsmixer-sheet/taken-nodes';
import { editInNode } from '@/bitsmixer/features/sidebar/edit-input';
import { flushHistory, historySnapshot, resetHistory } from '@/bitsmixer/stores/history';
import { byUser } from '@/bitsmixer/stores/own-requests';
import { setSecret } from '@/bitsmixer/stores/secrets';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { makeInputsSecret, nodesOfOtherSheets } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';
import { canKeepOnDevice, checkDeviceSecrets, keepOnDevice, untypeKept } from './device';
import { keepInDocument } from './in-document';

const K = 'tools.bitsmixer.nodes.secret.make';

/** Whether an Input's value can be a secret's: one that is there, and no longer than one may be */
export function canBeSecret(source: SourceRuntime | undefined): boolean {
  if (!source?.value || !source.size) return false;
  const typed = lookOf(source.ref).mode === 'text' ? source.size : source.size * 2;
  return typed <= DEVICE_SECRET_MAX;
}

interface TypedValue {
  form: SecretForm;
  value: string;
}

/** The bytes as a secret's typed value: text only where it gives the very same bytes */
function typedOf(bytes: Uint8Array, look: InputLook): TypedValue {
  const isText = look.mode === 'text' && look.encoding === DEFAULT_ENCODING;
  const text = isText ? exactText(bytes, look.encoding) : null;
  return text === null ? { form: 'hex', value: bytesToHex(bytes) } : { form: 'text', value: text };
}

/** What an Input's source has at the moment this answers; null when it can't be read */
async function valueOf(source: string): Promise<TypedValue | null> {
  const now = () => {
    flushInputs();
    return useSourceStore.getState().sources[source];
  };
  for (;;) {
    const held = now();
    const bytes = held?.size ? await readValue(held, held.size) : null;
    if (now()?.value === held?.value) return bytes && typedOf(bytes, lookOf(held.ref));
  }
}

const refusalOf = (name: string, id: string) =>
  newSecretRefusal(name, id, useSheetStore.getState().nodes, nodesOfOtherSheets());

/** While the device's questions were open an agent, or the user, could change the document */
async function isAsItWas(node: InputNode, name: string, kept: TypedValue): Promise<boolean> {
  const now = await valueOf(node.source);
  const { nodes } = useSheetStore.getState();
  return (
    now?.value === kept.value &&
    now.form === kept.form &&
    nodes.some(n => n.id === node.id && n.kind === 'input' && n.source === node.source) &&
    !refusalOf(name, node.id)
  );
}

function become(node: InputNode, name: string, { form, value }: TypedValue): void {
  flushHistory();
  editInNode(node.id);
  dropCopyOf(node.source);
  documents.forget(node.source);
  byUser(
    () => useSheetStore.getState(),
    () => makeInputsSecret(node.source, name, form)
  );
  setSecret(name, value);
  resetHistory();
  // The history keeps the last one it gave, which a save took
  historySnapshot();
  documents.stepsGone();
  documents.changedForGood(true);
}

async function keepAndBecome(node: InputNode, name: string, typed: TypedValue): Promise<void> {
  if (!(await keepOnDevice(name, typed.value))) return;
  if (!(await isAsItWas(node, name, typed))) {
    void showSnack(i18n.t(`${K}.onlyKept`, { name }), { variant: 'warning' });
    return;
  }
  become(node, name, typed);
  await checkDeviceSecrets();
  untypeKept(name, typed.value);
}

export async function makeSecret(node: InputNode): Promise<void> {
  let toKeep: { name: string; typed: TypedValue } | undefined;
  let inDocument: string | undefined;
  const canBeHere = canKeepOnDevice();
  // Without either it stays until the document is closed
  await askFields<'name'>({
    title: i18n.t(`${K}.title`),
    fields: [
      {
        name: 'name',
        label: i18n.t(`${K}.name`),
        text: secretNameFrom(node.name ?? '', name => refusalOf(name, node.id) !== null),
      },
    ],
    choice: { label: i18n.t(`${K}.${canBeHere ? 'keep' : 'keepInDocument'}`), isOn: true },
    note: i18n.t(`${K}.${canBeHere ? 'note' : 'noteInDocument'}`),
    confirm: i18n.t(`${K}.confirm`),
    run: async (typed, isKept, signal) => {
      const problem = (text: string) => ({ field: 'name' as const, text });
      const name = typed.name.trim();
      const refused = refusalOf(name, node.id);
      if (refused) return problem(i18n.t(refused.key, refused.values));
      const value = await valueOf(node.source);
      if (signal.aborted) return null;
      if (!value) return problem(i18n.t(`${K}.unread`));
      if (isTooLong(value.value)) return problem(i18n.t(`${K}.tooLong`));
      // What is asked to keep it takes the place of this dialog
      if (isKept && canBeHere) toKeep = { name, typed: value };
      else {
        become(node, name, value);
        if (isKept) inDocument = name;
      }
      return null;
    },
  });
  if (toKeep) await keepAndBecome(node, toKeep.name, toKeep.typed);
  if (inDocument !== undefined) await keepInDocument(inDocument);
}
