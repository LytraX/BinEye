/** A text of a Request put into a Secret: the Secret is beside the node, wired, and the text names it */
import { newSecretRefusal } from '@shared/tools/bitsmixer/edit/node-name';
import { sheetNodeSize } from '@/bitsmixer/stores/node-size';
import { requestNames, type RequestFields } from '@shared/tools/bitsmixer/projection/request';
import { secretNameFrom } from '@shared/tools/bitsmixer/projection/secret';
import type { SecretNode } from '@shared/tools/bitsmixer/projection/sheet';
import { FILE_OUT } from '@shared/tools/bitsmixer/projection/sheet';
import { templatePortId } from '@shared/tools/bitsmixer/projection/template';
import { BESIDE_GAP } from '@shared/domain/placement';
import { documents } from '@/bitsmixer/features/document/document';
import { flushHistory } from '@/bitsmixer/stores/history';
import { setSecret } from '@/bitsmixer/stores/secrets';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { documentSecretNames } from '@/bitsmixer/stores/sheets-store';
import { freePlaceAt } from './free-place';
import { slotText } from './request-words';

const SECRET = { kind: 'secret' } as const;

export const secretsHere = (): SecretNode[] =>
  useSheetStore.getState().nodes.filter(n => n.kind === 'secret');

/** A Secret left of the Request, where nothing is; its name is made of what the text is for */
function newSecret(request: string, meant: string): SecretNode | undefined {
  const store = useSheetStore.getState();
  const beside = store.nodes.find(n => n.id === request);
  if (!beside) return undefined;
  const isTaken = (name: string) =>
    newSecretRefusal(name, '', store.nodes, documentSecretNames()) !== null;
  const size = sheetNodeSize({ ...SECRET, id: '', x: 0, y: 0, name: '', form: 'text' });
  const at = { x: beside.x - size.width - BESIDE_GAP, y: beside.y };
  const id = store.addNode(
    { ...SECRET, name: secretNameFrom(meant, isTaken) },
    freePlaceAt(size, at)
  );
  return secretsHere().find(n => n.id === id);
}

/** Without a `secret` a new one, which has the text that was typed as its value */
export function putInSecret({
  request,
  secret,
  meant,
  typed,
  change,
}: {
  request: string;
  secret?: SecretNode;
  /** What the text is for: a header's name */
  meant: string;
  typed: string;
  change: (text: string) => Partial<RequestFields>;
}): void {
  flushHistory();
  const used = secret ?? newSecret(request, meant);
  const store = useSheetStore.getState();
  const node = store.nodes.find(n => n.id === request);
  if (!used || node?.kind !== 'request.http') return;
  if (!secret && typed) setSecret(used.name, typed);
  // What was sent has the text as it was typed
  if (typed) documents.neverSaveReply(request);
  const names = requestNames(node);
  const from = { node: used.id, port: FILE_OUT };
  const wireOf = (name: string) =>
    store.edges.find(e => e.to.node === request && e.to.port === templatePortId(name));
  // A name that is in its texts already may have another value: then this one is numbered
  let name = used.name;
  for (let k = 2; names.includes(name) && wireOf(name)?.from.node !== used.id; k++)
    name = `${used.name}_${k}`;
  store.editRequest(request, change(slotText(name)));
  if (wireOf(name)?.from.node !== used.id)
    store.connect(from, { node: request, port: templatePortId(name) });
  flushHistory();
}
