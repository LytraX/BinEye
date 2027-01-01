/** "2 redirects" beside a reply's status, and each step of the way with what it answered */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { HttpReply } from '@shared/format/bitsmixer/request';
import { isPlainAddress } from '@shared/tools/bitsmixer/projection/request-build';
import { HoverNote } from '@/bitsmixer/features/nodes/hover-note';
import { lastTook, statusText, tookText } from './request-words';
import styles from './request.module.scss';

const K = 'tools.bitsmixer.nodes.request';

export function RedirectsNote({ reply }: { reply: HttpReply }) {
  const { t } = useTranslation();
  const [isOpen, setOpen] = useState(false);
  const { redirects = [] } = reply;
  if (!redirects.length) return null;
  const steps = [...redirects, { ...reply, tookMs: lastTook(reply) }];
  return (
    <HoverNote
      label={t(`${K}.redirects`, { count: redirects.length })}
      title={t(`${K}.redirectsTitle`)}
      isOpen={isOpen}
      onOpen={setOpen}
      className={styles.redirects}
      listClassName={styles.steps}
      marks={{ 'data-bm-request-redirects': redirects.length }}
      listMarks={{ 'data-bm-request-steps': steps.length }}
    >
      {steps.map((step, at) => (
        <div key={at} className={styles.step}>
          <span className={styles.stepStatus}>{statusText(step)}</span>
          <span className={styles.stepTook}>{tookText(step.tookMs)}</span>
          {step.covered === undefined ? (
            <span className={styles.stepAddress}>
              {isPlainAddress(step.address) && (
                <>
                  <span className={styles.plain}>{t(`${K}.holds.plain`)}</span>
                  {' · '}
                </>
              )}
              {step.address}
            </span>
          ) : (
            <span className={styles.stepAddress}>{t('tools.bitsmixer.covered.word')}</span>
          )}
        </div>
      ))}
    </HoverNote>
  );
}
