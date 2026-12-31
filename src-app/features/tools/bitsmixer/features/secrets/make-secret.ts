/**
 * *Make this a secret…* on an Input: its value is a secret's from then on, and what BinEye keeps of
 * the document has it nowhere any more (`leaveNothingOld`): no sheet, no step, no working copy,
 * and no part of the file after the next Save.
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
import { askFields } from '@features/secrets/ask-fields';
import { isTooLong } from '@features/secrets/device-dialogs';
import { documents } from '@/bitsmixer/features/document/document';
import { flushInputs } from '@/bitsmixer/features/document/input-flush';
import { readValue } from '@/bitsmixer/features/document/read-value';
import { dropCopyOf } from '@/bitsmixer/features/sheets/bitsmixer-sheet/taken-nodes';
import { editInNode } from '@/bitsmixer/features/sidebar/edit-input';
import {
  flushHistory,
  historySnapshot,
  markHistorySaved,
  resetHistory,
} from '@/bitsmixer/stores/history';
import { setSecret } from '@/bitsmixer/stores/secrets';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { makeInputsSecret, nodesOfOtherSheets } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';
import { canKeepOnDevice, keepOnDevice } from './device';

const K = 'tools.bitsmixer.nodes.secret.make';

/** Whether an Input's value can be a secret's: one that is there, and no longer than one may be */
export function canBeSecret(source: SourceRuntime | undefined): boolean {
  if (documents.host !== 'desktop' || !source?.value || !source.size) return false;
  const typed = lookOf(source.ref).mode === 'text' ? source.size : source.size * 2;
  return typed <= DEVICE_SECRET_MAX;
}

/** The bytes as a secret's typed value: text only where it gives the very same bytes */
function typedOf(bytes: Uint8Array, look: InputLook): { form: SecretForm; value: string } {
  const isText = look.mode === 'text' && look.encoding === DEFAULT_ENCODING;
  const text = isText ? exactText(bytes, look.encoding) : null;
  return text === null ? { form: 'hex', value: bytesToHex(bytes) } : { form: 'text', value: text };
}

async function valueOf(source: string) {
  flushInputs();
  flushHistory();
  const held = useSourceStore.getState().sources[source];
  const bytes = held?.size ? await readValue(held, held.size) : null;
  return bytes && typedOf(bytes, lookOf(held.ref));
}

const refusalOf = (name: string, id: string) =>
  newSecretRefusal(name, id, useSheetStore.getState().nodes, nodesOfOtherSheets());

function become(
  node: InputNode,
  name: string,
  { form, value }: { form: SecretForm; value: string }
) {
  editInNode(node.id);
  dropCopyOf(node.source);
  documents.forget(node.source);
  makeInputsSecret(node.source, name, form);
  setSecret(name, value);
  resetHistory();
  // The history keeps the last one it gave, which a save took
  historySnapshot();
  markHistorySaved(undefined);
  documents.changed();
  void documents.leaveNothingOld();
}

export async function makeSecret(node: InputNode): Promise<void> {
  const made = { name: '', value: '', isKept: false };
  await askFields<'name'>({
    title: i18n.t(`${K}.title`),
    fields: [
      {
        name: 'name',
        label: i18n.t(`${K}.name`),
        text: secretNameFrom(node.name ?? '', name => refusalOf(name, node.id) !== null),
      },
    ],
    ...(canKeepOnDevice() && { choice: { label: i18n.t(`${K}.keep`), isOn: true } }),
    note: i18n.t(`${K}.note`),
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
      become(node, name, value);
      Object.assign(made, { name, value: value.value, isKept });
      return null;
    },
  });
  if (made.isKept) await keepOnDevice(made.name, made.value);
}
