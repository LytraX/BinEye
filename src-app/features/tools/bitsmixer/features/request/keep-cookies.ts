/**
 * *Keep as a secret…* on a reply's cookies, which the document itself never keeps: a Secret beside the
 * Request has them from then on, and is wired to what they were wired to
 */
import i18n from 'i18next';
import { BESIDE_GAP } from '@shared/domain/placement';
import { newSecretRefusal } from '@shared/tools/bitsmixer/edit/node-name';
import { secretNameFrom } from '@shared/tools/bitsmixer/projection/secret';
import { FILE_OUT, type RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import { cookieBytes } from '@shared/tools/bitsmixer/reply-cookies';
import {
  askForNewSecret,
  typedValue,
  type TypedValue,
} from '@/bitsmixer/features/secrets/new-secret';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { flushHistory } from '@/bitsmixer/stores/history';
import { sheetNodeSize } from '@/bitsmixer/stores/node-size';
import { factsOf } from '@/bitsmixer/stores/replies';
import { setSecret } from '@/bitsmixer/stores/secrets';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { documentSecretNames } from '@/bitsmixer/stores/sheets-store';
import { freePlaceAt } from './free-place';

const K = 'tools.bitsmixer.nodes.request.keepCookies';

const refusalOf = (name: string) =>
  newSecretRefusal(name, '', useSheetStore.getState().nodes, documentSecretNames());

function become({ id }: RequestNode, name: string, { form, value }: TypedValue): void {
  flushHistory();
  const store = useSheetStore.getState();
  const request = store.nodes.find(n => n.id === id);
  if (!request) return;
  const secret = { kind: 'secret', name, form } as const;
  const size = sheetNodeSize({ ...secret, id: '', x: 0, y: 0 });
  const under = { x: request.x, y: request.y + sheetNodeSize(request).height + BESIDE_GAP };
  const node = store.addNode(secret, freePlaceAt(size, under));
  setSecret(name, value);
  for (const { from, to } of store.edges)
    if (from.node === id && from.port === 'replyCookies')
      store.connect({ node, port: FILE_OUT }, to);
  flushHistory();
}

export async function keepCookies(request: RequestNode): Promise<void> {
  const typed = (): TypedValue | null => {
    const kept = factsOf(request.id).kept?.cookies ?? [];
    return kept.length ? typedValue(cookieBytes(kept)) : null;
  };
  await askForNewSecret({
    title: i18n.t(`${K}.title`),
    name: secretNameFrom(`${nodeTitle(request)} cookies`, name => refusalOf(name) !== null),
    note: i18n.t(`${K}.note`),
    confirm: i18n.t(`${K}.confirm`),
    refusalOf,
    valueOf: () => Promise.resolve(typed() ?? i18n.t(`${K}.gone`)),
    isAsItWas: (name, { value }) =>
      Promise.resolve(
        typed()?.value === value &&
          useSheetStore.getState().nodes.some(n => n.id === request.id) &&
          !refusalOf(name)
      ),
    become: (name, value) => become(request, name, value),
    onlyKept: name => i18n.t(`${K}.onlyKept`, { name }),
  });
}
