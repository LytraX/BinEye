/** The host's question before something is sent where it never was: what goes, and where to */
import i18n from 'i18next';
import type { RequestAnswer, RequestQuestion } from '@shared/tools/bitsmixer/requests';
import { ask } from '@shared/ui/dialog-system/ask';
import { formatSize } from '@shared/utils/format-size';

const K = 'tools.bitsmixer.nodes.request.ask';

function titleOf({ near, isNewHost, secrets, isPlain }: RequestQuestion['asks']) {
  if (near) return near.place;
  return isPlain && !isNewHost && !secrets ? 'plain' : 'host';
}

/** In `window`, where Send was pressed. Null: not sent */
export function askToSend(
  question: RequestQuestion,
  window: Window
): Promise<RequestAnswer | null> {
  const { target, method, address, size, secrets, asks, canAlways } = question;
  const lines = [
    `${method} ${address}`,
    ...(size === undefined ? [] : [i18n.t(`${K}.size`, { size: formatSize(size) })]),
    ...secrets.map(({ secret, place }) =>
      i18n.t(`${K}.secret`, { name: secret, place: i18n.t(`${K}.places.${place.in}`) })
    ),
    ...(asks.isPlain ? [i18n.t(`${K}.plain`)] : []),
  ];
  return ask<RequestAnswer>({
    title: i18n.t(`${K}.titles.${titleOf(asks)}`, { host: target.host }),
    content: lines.join('\n'),
    icon: 'prompt',
    buttons: [
      { label: i18n.t(`${K}.once`), value: 'once' },
      ...(canAlways ? [{ label: i18n.t(`${K}.always`), value: 'always' as const }] : []),
    ],
    cancel: i18n.t('ui.cancel'),
    window,
  });
}
