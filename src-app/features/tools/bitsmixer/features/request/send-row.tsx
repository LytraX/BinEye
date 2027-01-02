/**
 * Send, or Cancel while it is under way, and what came of it beside it: two lines in every state, so
 * that nothing under them moves. Under them, when it's sent, once another Request is in front.
 */
import { useTranslation } from 'react-i18next';
import cc from 'classcat';
import type { HttpReply } from '@shared/format/bitsmixer/request';
import type { RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import { formatSize } from '@shared/utils/format-size';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { namesText } from '@/bitsmixer/features/secrets/covers';
import { useRunClock } from '@/bitsmixer/features/nodes/status/use-run-clock';
import { isReplySaved } from '@/bitsmixer/features/document/kept-replies';
import { usePresses } from '@/bitsmixer/stores/presses';
import { useRequestFacts, type Sending } from '@/bitsmixer/stores/replies';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  errorText,
  lackText,
  orderText,
  replyDetails,
  statusText,
  stopText,
  tookText,
  unsentText,
  whenText,
} from './request-words';
import { RedirectsNote } from './redirects-note';
import { useLack } from './request-wires';
import { isSameRequest } from './send';
import { SendButton } from './send-button';
import { useSendPlan, type SendPlan } from './send-plan';
import { WhenRow } from './when-row';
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

/** What the two lines say while it isn't under way itself */
interface Said {
  tone: Tone;
  first: string;
  /** What has no room is left out, the last part first */
  second: readonly string[];
  /** All of it, in the hover */
  details?: () => string;
  isError?: boolean;
  /** It's of the last reply, which took so long where the second line doesn't say it */
  isReply?: boolean;
  took?: string;
}

function useSaid(node: RequestNode, off: string | null, waitsFor: readonly string[]): Said {
  const { t } = useTranslation();
  const { kept, saved, error, notSent } = useRequestFacts(node.id);
  const isChanged = useSheetStore(s => !!kept && !isSameRequest(kept.key, node, s));
  const reply = kept?.reply;
  const isSaved = !!kept && isReplySaved(node, kept);
  const when = reply && whenText(reply.sentAt, Date.now());
  const took = reply && tookText(reply.tookMs);
  const earlier = when && t(`${K}.earlier`, { took, when });
  if (waitsFor.length) {
    const first = t(`${K}.waitsFor`, { names: namesText(waitsFor) });
    const all = t(`${K}.waitsFor`, { names: orderText([waitsFor]) });
    return { tone: 'none', first, second: [earlier ?? t(`${K}.none`)], details: () => all };
  }
  if (notSent) {
    const first = unsentText(node, notSent);
    return { tone: 'none', first, second: [earlier ?? t(`${K}.notSent`)], details: () => first };
  }
  if (error) {
    const isCancelled = error.code === 'cancelled';
    const note = error.wasSent ? (isCancelled ? 'mayHave' : 'noReplyCame') : 'notSent';
    const first = errorText(node, error);
    return {
      ...{ tone: isCancelled ? 'none' : 'bad', isError: !isCancelled, first },
      second: [earlier ?? t(`${K}.${note}`)],
      ...(error.server && { details: () => first }),
    };
  }
  if (!reply) {
    const first = saved?.unread ? t(`${K}.saved.${saved.unread}`) : t(`${K}.none`);
    return { tone: 'none', first, second: off ? [off] : [] };
  }
  const [note] = [
    ...(isChanged ? [t(`${K}.changed`)] : []),
    ...stopText(reply),
    ...(isSaved ? [] : [t(`${K}.untilClose`)]),
  ];
  return {
    tone: toneOf(reply),
    isReply: true,
    first: statusText(reply),
    ...(note && { took }),
    second: note ? [note] : [formatSize(reply.size), `${took}`, `${when}`],
    details: () => replyDetails(reply, isSaved),
  };
}

/** "3 requests follow", and which they are */
function FollowNote({ plan }: { plan: SendPlan }) {
  const { t } = useTranslation();
  return (
    <span className={styles.follow} data-bm-request-follow={plan.followCount}>
      {t(`${K}.follow`, { count: plan.followCount })}
      <HoverHint kind="help" hint={() => orderText(plan.follow)} />
    </span>
  );
}

export function SendRow({ node }: { node: RequestNode }) {
  const { t } = useTranslation();
  const { id } = node;
  const { sending, kept } = useRequestFacts(id);
  const inPress = usePresses(({ byNode }) => byNode[id]);
  const plan = useSendPlan(id);
  const lack = useLack(node);
  const off = lack && lackText(node, lack);
  const waitsFor = inPress?.waitsFor ?? [];
  const said = useSaid(node, off, waitsFor);
  const isGoing = !!sending || !!inPress;
  const tone = sending ? 'going' : said.tone;
  const left = !waitsFor.length && inPress?.left;
  // On each text: the redirects beside them have a list of their own
  const details = said.details && <HoverHint kind="help" hint={said.details} />;
  const follow = plan.followCount > 0 && !off && !isGoing && <FollowNote plan={plan} />;
  // A reply has a line for it: the first where the second says something of its own, and otherwise
  // the second, where it goes before what the details say too
  const isBeside = follow && said.isReply && said.second.length === 1;
  const texts = left ? [t(`${K}.left`, { count: left })] : said.second;
  const parts = texts.map(text => (
    <>
      {text}
      {details}
    </>
  ));
  if (follow && !isBeside) parts.splice(texts.length > 1 ? 0 : texts.length, 0, follow);
  if (!parts.length) parts.push(<>{t(`${K}.noneNote`)}</>);

  return (
    <>
      <div className={styles.sendRow} data-bm-request-state={sending ? 'sending' : said.tone}>
        <SendButton
          id={id}
          plan={plan}
          isGoing={isGoing}
          off={off}
          isNowhere={lack?.kind === 'host'}
        />
        <span className={styles.dot} data-tone={tone} aria-hidden />
        <div className={styles.state} role="status">
          {sending ? (
            <Going {...sending} />
          ) : (
            <>
              <span className={styles.first}>
                <span className={cc([styles.line, said.isError && styles.bad])}>
                  {said.first}
                  {!isBeside && said.took && ` · ${said.took}`}
                  {details}
                </span>
                {isBeside && follow}
                {kept && said.isReply && <RedirectsNote reply={kept.reply} />}
              </span>
              <span className={cc([styles.line, styles.quiet, styles.parts])}>
                {parts.map((part, at) => (
                  <span key={at}>
                    {at > 0 && ' · '}
                    {part}
                  </span>
                ))}
              </span>
            </>
          )}
        </div>
      </div>
      <WhenRow node={node} front={plan.front} />
    </>
  );
}
