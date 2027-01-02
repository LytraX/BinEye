/**
 * *Make this a secret…* on an Input: its value is a secret's from then on, and what BinEye keeps of
 * the document has it nowhere any more (`leaveNothingOld`): no sheet, no step, no working copy,
 * and no part of the file after the next Save. To be kept on this device it's kept there first: the
 * Input stays as it was unless that is done, as the page alone has the value afterwards. Where the
 * host keeps none, the document can, with a password.
 */
import i18n from 'i18next';
import { newSecretRefusal } from '@shared/tools/bitsmixer/edit/node-name';
import { DEFAULT_ENCODING } from '@shared/tools/bitsmixer/encodings/encodings';
import { DEVICE_SECRET_MAX } from '@shared/tools/bitsmixer/device-secrets';
import { lookOf, type InputLook } from '@shared/tools/bitsmixer/input-look';
import { isRequestNode } from '@shared/tools/bitsmixer/projection/request';
import { requestGoal, type RequestGoal } from '@shared/tools/bitsmixer/projection/request-own';
import { secretNameFrom } from '@shared/tools/bitsmixer/projection/secret';
import type { InputNode } from '@shared/tools/bitsmixer/projection/sheet';
import { bytesToHex } from '@shared/utils/hex';
import { documents } from '@/bitsmixer/features/document/document';
import { flushInputs } from '@/bitsmixer/features/document/input-flush';
import { readValue } from '@/bitsmixer/features/document/read-value';
import { dropCopyOf } from '@/bitsmixer/features/sheets/bitsmixer-sheet/taken-nodes';
import { editInNode } from '@/bitsmixer/features/sidebar/edit-input';
import { flushHistory, historySnapshot, resetHistory } from '@/bitsmixer/stores/history';
import { byUser } from '@/bitsmixer/stores/own-requests';
import { factsOf } from '@/bitsmixer/stores/replies';
import { setSecret } from '@/bitsmixer/stores/secrets';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { allSheets, makeInputsSecret, documentSecretNames } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';
import { canKeepOnDevice } from './device';
import { askForNewSecret, typedValue, type TypedValue } from './new-secret';

const K = 'tools.bitsmixer.nodes.secret.make';

/** Whether an Input's value can be a secret's: one that is there, and no longer than one may be */
export function canBeSecret(source: SourceRuntime | undefined): boolean {
  if (!source?.value || !source.size) return false;
  const typed = lookOf(source.ref).mode === 'text' ? source.size : source.size * 2;
  return typed <= DEVICE_SECRET_MAX;
}

/** As it's typed in the Input */
const typedOf = (bytes: Uint8Array, { mode, encoding }: InputLook): TypedValue =>
  mode === 'text' && encoding === DEFAULT_ENCODING
    ? typedValue(bytes)
    : { form: 'hex', value: bytesToHex(bytes) };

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
  newSecretRefusal(name, id, useSheetStore.getState().nodes, documentSecretNames());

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

/** What was sent has the value as it was, and what came back can have it too */
export function dropReplies(value: string, isMadeWith: (goal: RequestGoal) => boolean): void {
  for (const sheet of allSheets())
    for (const node of sheet.nodes.filter(isRequestNode)) {
      // Sent while it was wired
      const { reply } = factsOf(node.id).kept ?? {};
      const wasSent = JSON.stringify(reply?.request ?? '').includes(
        JSON.stringify(value).slice(1, -1)
      );
      if (wasSent || isMadeWith(requestGoal(sheet, node))) documents.neverSaveReply(node.id);
    }
}

/** What the document had is in no step any more, nor in the working copy, and the next Save's file */
export function forgetOldSteps(): void {
  resetHistory();
  // The history keeps the last one it gave, which a save took
  historySnapshot();
  documents.stepsGone();
  documents.changedForGood(true);
}

function become(node: InputNode, name: string, { form, value }: TypedValue): void {
  flushHistory();
  dropReplies(value, ({ sources }) => sources.some(({ source }) => source === node.source));
  editInNode(node.id);
  dropCopyOf(node.source);
  documents.forget(node.source);
  byUser(
    () => useSheetStore.getState(),
    () => makeInputsSecret(node.source, name, form)
  );
  setSecret(name, value);
  forgetOldSteps();
}

export async function makeSecret(node: InputNode): Promise<void> {
  await askForNewSecret({
    title: i18n.t(`${K}.title`),
    name: secretNameFrom(node.name ?? '', name => refusalOf(name, node.id) !== null),
    note: i18n.t(`${K}.${canKeepOnDevice() ? 'note' : 'noteInDocument'}`),
    confirm: i18n.t(`${K}.confirm`),
    refusalOf: name => refusalOf(name, node.id),
    valueOf: async () => (await valueOf(node.source)) ?? i18n.t(`${K}.unread`),
    isAsItWas: (name, typed) => isAsItWas(node, name, typed),
    become: (name, typed) => become(node, name, typed),
    onlyKept: name => i18n.t(`${K}.onlyKept`, { name }),
  });
}
