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
import { isReplySaved } from '@/bitsmixer/features/document/kept-replies';
import { useRequestFacts, type Sending } from '@/bitsmixer/stores/replies';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  errorText,
  lackText,
  replyDetails,
  statusText,
  stopText,
  tookText,
  whenText,
} from './request-words';
import { RedirectsNote } from './redirects-note';
import { useLack } from './request-wires';
import { cancelSend, press } from './press';
import { isSameRequest } from './send';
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
  const { sending, kept, saved, error } = useRequestFacts(id);
  const isChanged = useSheetStore(s => !!kept && !isSameRequest(kept.key, node, s));
  const lack = useLack(node);
  const reply = kept?.reply;
  const isSaved = !!kept && isReplySaved(node, kept);
  const when = reply && whenText(reply.sentAt, Date.now());
  const took = reply && tookText(reply.tookMs);

  let tone: Tone = 'none';
  let first = t(`${K}.none`);
  let second: readonly string[] = [t(`${K}.noneNote`)];
  if (error) {
    tone = error.code === 'cancelled' ? 'none' : 'bad';
    first = errorText(node, error);
    if (when) second = [t(`${K}.earlier`, { took, when })];
    else if (error.code === 'cancelled')
      second = [t(`${K}.${error.wasSent ? 'mayHave' : 'notSent'}`)];
    else second = [t(`${K}.${error.wasSent ? 'noReplyCame' : 'notSent'}`)];
  } else if (reply) {
    tone = toneOf(reply);
    const said = [
      ...(isChanged ? [t(`${K}.changed`)] : []),
      ...stopText(reply).slice(0, 1),
      ...(isSaved ? [] : [t(`${K}.untilClose`)]),
    ].slice(0, 1);
    first = said.length ? `${statusText(reply)} · ${took}` : statusText(reply);
    second = said.length ? said : [formatSize(reply.size), ` · ${took}`, ` · ${when}`];
  } else if (saved?.unread) first = t(`${K}.saved.${saved.unread}`);
  const off = lack && lackText(node, lack);
  if (off && !error && !reply) second = [off];
  const isOff = !!off && !sending;
  // On each text: the redirects beside them have a list of their own
  const details = (
    <>
      {reply && !error && <HoverHint kind="help" hint={() => replyDetails(reply, isSaved)} />}
      {error?.server && <HoverHint kind="help" hint={() => first} />}
    </>
  );

  return (
    <div className={styles.sendRow} data-bm-request-state={sending ? 'sending' : tone}>
      <NodeActionButton
        className={cc([styles.send, sending && styles.cancel])}
        disabledReason={isOff ? off : null}
        data-bm-request-send={id}
        onClick={e => {
          if (!sending) void press(id, 'send', ownerWindowOf(e.currentTarget));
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
            <span className={styles.first}>
              <span className={cc([styles.line, tone === 'bad' && error && styles.bad])}>
                {first}
                {details}
              </span>
              {reply && !error && <RedirectsNote reply={reply} />}
            </span>
            <span className={cc([styles.line, styles.quiet, second.length > 1 && styles.parts])}>
              {second.length > 1 ? second.map(part => <span key={part}>{part}</span>) : second}
              {details}
            </span>
          </>
        )}
      </div>
    </div>
  );
}
