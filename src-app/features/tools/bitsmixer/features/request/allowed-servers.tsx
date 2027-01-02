/**
 * Where the document may send without a question, in the popover of its name: each server with the
 * secrets and the linked files that may go there, and Remove
 */
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from 'i18next';
import type { RequestApproval, SecretUse } from '@shared/tools/bitsmixer/requests';
import listStyles from '@/bitsmixer/features/sheets/bitsmixer-sheet/bitsmixer-sheet.module.scss';
import { placeText } from './ask-to-send';
import { allowedNow, forgetAllowed, serverOf, type Allowed } from './tell-own';
import styles from './request.module.scss';

const K = 'tools.bitsmixer.nodes.request.allowed';

function useText({ secret: name, place }: SecretUse): string {
  if (place.in === 'body' && place.for) return i18n.t(`${K}.bodyFor`, { name, ...place.for });
  // The host keeps a header's name in small letters
  const shown =
    place.in === 'header'
      ? { ...place, name: place.name.replace(/\b[a-z]/g, first => first.toUpperCase()) }
      : place;
  return i18n.t(`${K}.secret`, { name, place: placeText(shown) });
}

const goesText = ({ secrets, files }: RequestApproval): string[] => [
  ...secrets.map(useText),
  ...files.map(name => i18n.t(`${K}.file`, { name })),
];

function AllowedServers({ first }: { first: Allowed }) {
  const { t } = useTranslation();
  const [{ approvals, fromValues }, setAllowed] = useState(first);
  const rows = [
    ...approvals.map(one => ({
      server: serverOf(one.target),
      goes: goesText(one),
      target: one.target,
    })),
    ...(fromValues
      ? [{ server: t(`${K}.fromValues`), goes: [], target: 'fromValues' as const }]
      : []),
  ];
  if (!rows.length) return null;
  return (
    <div className={styles.allowed} data-bm-allowed-servers>
      <div className={listStyles.reviewTitle}>{t(`${K}.title`)}</div>
      {rows.map(({ server, goes, target }) => (
        <div key={server} className={listStyles.reviewRow}>
          <div className={styles.allowedServer}>
            <div className={styles.allowedName}>{server}</div>
            {goes.map(line => (
              <div key={line} className={listStyles.attentionWhy}>
                {line}
              </div>
            ))}
          </div>
          <button
            type="button"
            className={listStyles.noticeAction}
            aria-label={t(`${K}.remove`, { server })}
            onClick={() => void forgetAllowed(target).then(setAllowed)}
          >
            {t('ui.remove')}
          </button>
        </div>
      ))}
    </div>
  );
}

/** Null when nothing is allowed, as where no host sends */
export async function allowedServers(): Promise<ReactNode> {
  const allowed = await allowedNow();
  if (!allowed.approvals.length && !allowed.fromValues) return null;
  return <AllowedServers key={JSON.stringify(allowed)} first={allowed} />;
}
