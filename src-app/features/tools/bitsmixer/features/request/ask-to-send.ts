/** The host's question before something is sent that isn't the user's own: what goes, and where to */
import i18n from 'i18next';
import type {
  RequestAnswer,
  RequestPlace,
  RequestQuestion,
} from '@shared/tools/bitsmixer/requests';
import { ask } from '@shared/ui/dialog-system/ask';
import { formatSize } from '@shared/utils/format-size';

const K = 'tools.bitsmixer.nodes.request.ask';

export const placeText = (place: RequestPlace): string =>
  i18n.t(`${K}.places.${place.in}`, { name: place.in === 'header' ? place.name : '' });

/** In `window`, where Send was pressed. Null: not sent */
export function askToSend(
  question: RequestQuestion,
  /** The names in it that are of a reply's cookies, each with its Request's */
  cookies: ReadonlyMap<string, string>,
  window: Window
): Promise<RequestAnswer | null> {
  const { target, method, address, size, secrets, files, asks } = question;
  const lines = [
    `${method} ${address}`,
    ...(size === undefined ? [] : [i18n.t(`${K}.size`, { size: formatSize(size) })]),
    ...secrets.map(({ secret, place }) =>
      i18n.t(`${K}.${cookies.has(secret) ? 'cookies' : 'secret'}`, {
        name: cookies.get(secret) ?? secret,
        place: placeText(place),
      })
    ),
    ...files.map(name => i18n.t(`${K}.file`, { name })),
  ];
  return ask<RequestAnswer>({
    title: i18n.t(`${K}.titles.${asks.near?.place ?? 'host'}`, { host: target.host }),
    content: lines.join('\n'),
    icon: 'prompt',
    buttons: [
      { label: i18n.t(`${K}.once`), value: 'once' },
      { label: i18n.t(`${K}.always`), value: 'always' },
    ],
    cancel: i18n.t('ui.cancel'),
    window,
  });
}
