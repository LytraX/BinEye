/**
 * Send, or Cancel while it is under way, and what came of it beside it: two lines in every state, so
 * that nothing under them moves.
 */
import { useTranslation } from 'react-i18next';
import cc from 'classcat';
import type { HttpReply } from '@shared/format/bitsmixer/request';
import type { RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import { formatSize } from '@shared/utils/format-size';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { ownerWindowOf } from '@ui/owner-window';
import { NodeActionButton } from '@/bitsmixer/features/nodes/node-action-button';
import { useRunClock } from '@/bitsmixer/features/nodes/status/use-run-clock';
import { useRequestFacts, type Sending } from '@/bitsmixer/stores/replies';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { errorText, lackText, replyDetails, statusText, tookText, whenText } from './request-words';
import { useLack } from './request-wires';
import { cancelSend, requestKey, send } from './send';
import styles from './request.module.scss';

const K = 'tools.bitsmixer.nodes.request';

type Tone = 'none' | 'going' | 'good' | 'moved' | 'bad';

function toneOf({ status }: HttpReply): Tone {
  if (status < 300) return 'good';
  return status < 400 ? 'moved' : 'bad';
}

/** How long it takes, and how much of it is here */
function Going({ state, done, total, since }: Sending) {
  const { t } = useTranslation();
  const now = useRunClock(since);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  const size = total ? `${formatSize(done)} / ${formatSize(total)}` : done ? formatSize(done) : '';
  return (
    <>
      <span className={styles.line}>{t(`${K}.states.${state}`)}</span>
      <span className={cc([styles.line, styles.quiet])}>
        {state === 'asking'
          ? t(`${K}.notSent`)
          : [t(`${K}.seconds`, { seconds }), size].filter(Boolean).join(' · ')}
      </span>
    </>
  );
}

export function SendRow({ node }: { node: RequestNode }) {
  const { t } = useTranslation();
  const { id } = node;
  const { sending, kept, error } = useRequestFacts(id);
  const edges = useSheetStore(s => s.edges);
  const lack = useLack(node);
  const reply = kept?.reply;
  const when = reply && whenText(reply.sentAt, Date.now());
  const took = reply && tookText(reply.tookMs);

  let tone: Tone = 'none';
  let first = t(`${K}.none`);
  let second: string | readonly string[] = t(`${K}.noneNote`);
  if (error) {
    tone = error.code === 'cancelled' ? 'none' : 'bad';
    first = errorText(node, error);
    if (when) second = t(`${K}.earlier`, { took, when });
    else if (error.code === 'cancelled')
      second = t(`${K}.${error.wasSent ? 'mayHave' : 'notSent'}`);
    else second = t(`${K}.${error.wasSent ? 'noReplyCame' : 'notSent'}`);
  } else if (reply) {
    tone = toneOf(reply);
    const isSame = requestKey(node, edges) === kept.key;
    first = isSame ? statusText(reply) : `${statusText(reply)} · ${took}`;
    second = isSame ? [formatSize(reply.size), ` · ${took}`, ` · ${when}`] : t(`${K}.changed`);
  }
  const off = lack && lackText(node, lack);
  if (off && !error && !reply) second = off;
  const isOff = !!off && !sending;

  return (
    <div className={styles.sendRow} data-bm-request-state={sending ? 'sending' : tone}>
      <NodeActionButton
        className={cc([styles.send, sending && styles.cancel])}
        disabledReason={isOff ? off : null}
        data-bm-request-send={id}
        onClick={e => {
          if (!sending) void send(id, ownerWindowOf(e.currentTarget));
          // The second press of a double click is no Cancel
          else if (e.detail < 2) cancelSend(id);
        }}
      >
        {t(`${K}.${sending ? 'cancel' : 'send'}`)}
      </NodeActionButton>
      <span className={styles.dot} data-tone={sending ? 'going' : tone} aria-hidden />
      <div className={styles.state} role="status">
        {sending ? (
          <Going {...sending} />
        ) : (
          <>
            <span className={cc([styles.line, tone === 'bad' && error && styles.bad])}>
              {first}
            </span>
            <span
              className={cc([
                styles.line,
                styles.quiet,
                typeof second !== 'string' && styles.parts,
              ])}
            >
              {typeof second === 'string'
                ? second
                : second.map(part => <span key={part}>{part}</span>)}
            </span>
          </>
        )}
        {!sending && reply && !error && <HoverHint kind="help" hint={() => replyDetails(reply)} />}
        {!sending && error?.server && <HoverHint kind="help" hint={() => first} />}
      </div>
    </div>
  );
}
