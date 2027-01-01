/** What the output Reply says: the reply and each redirect before it, with what was sent for it */
import type {
  HttpReply,
  ReplyHeader,
  ReplyStep,
  SentPart,
  SentRequest,
} from '../../format/bitsmixer/request';
import { slotWord } from './projection/text-slots';

type Headers = Record<string, string | string[]>;

/** In the place of a value that signs somebody in, also in a document */
export const COVERED_VALUE = '(covered)';

/** A name that came twice is a list */
export function headerRecord(
  headers: readonly Pick<ReplyHeader, 'name' | 'value' | 'isCovered'>[]
): Headers {
  const all = new Map<string, string[]>();
  for (const { name, value, isCovered } of headers)
    all.set(name, [...(all.get(name) ?? []), isCovered ? COVERED_VALUE : value]);
  return Object.fromEntries(
    [...all].map(([name, [first, ...more]]) => [name, more.length ? [first, ...more] : first])
  );
}

function sentText(part: SentPart): string {
  if ('text' in part) return part.text;
  if ('bytes' in part) return atob(part.bytes);
  return 'secrets' in part ? part.secrets.map(name => slotWord(name, 'mustache')).join('') : '';
}

const sentRecord = ({ method, address, headers }: SentRequest) => ({
  method,
  address,
  headers: headerRecord(
    headers.map(({ name, value }) => ({
      name,
      value: value.map(sentText).join(''),
      ...(value.some(part => 'cookies' in part) && { isCovered: true }),
    }))
  ),
});

function stepRecord({ status, reason, http, address, ip, ...step }: ReplyStep) {
  const { sentAt, tookMs, times, size, headers, request } = step;
  return {
    ...{ status, reason, http, address },
    ...(ip && { ip }),
    sentAt: new Date(sentAt).toISOString(),
    ...{ tookMs, times, size },
    headers: headerRecord(headers),
    request: sentRecord(request),
  };
}

/** One that a secret came back in, without all that could have it: the record isn't covered for it */
function bareRecord(step: ReplyStep) {
  const { status, http, sentAt, tookMs, times, size } = stepRecord(step);
  return { status, http, sentAt, tookMs, times, size };
}

export const replyRecord = ({ redirects, ...reply }: HttpReply) => ({
  ...stepRecord(reply),
  ...(redirects && {
    redirects: redirects.map(step =>
      step.covered === undefined ? stepRecord(step) : bareRecord(step)
    ),
  }),
});
