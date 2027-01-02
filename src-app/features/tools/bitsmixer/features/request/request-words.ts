/** What a Request's node and its editor say: the reply, what went wrong, and why it isn't sent */
import i18n from 'i18next';
import type { HttpReply, ReplyStep, ReplyTimes } from '@shared/format/bitsmixer/request';
import { portLabel } from '@shared/tools/bitsmixer/port-names';
import { portsOf } from '@shared/tools/bitsmixer/edit/wires';
import {
  isRequestNode,
  requestNames,
  type RequestInput,
  type RequestFields,
  type RequestRow,
} from '@shared/tools/bitsmixer/projection/request';
import { parametersOf } from '@shared/tools/bitsmixer/projection/request-address';
import { hasPart } from '@shared/tools/bitsmixer/projection/request-graph';
import type { RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import { templatePortId } from '@shared/tools/bitsmixer/projection/template';
import { slotWord } from '@shared/tools/bitsmixer/projection/text-slots';
import type { RequestError } from '@shared/tools/bitsmixer/requests';
import { formatSize } from '@shared/utils/format-size';
import { clockText, daysAgo } from '@utils/when';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { replyOf, type Lack, type NotSent } from '@/bitsmixer/stores/replies';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';

const K = 'tools.bitsmixer.nodes.request';

export const slotText = (name: string): string => slotWord(name, 'mustache');

/** "Today, 14:32", "Yesterday, 9:05", "3 days ago" */
export function whenText(at: number, now: number): string {
  const days = daysAgo(at, now);
  const time = clockText(at, i18n.language);
  if (days < 1) return i18n.t(`${K}.today`, { time });
  return days < 2 ? i18n.t(`${K}.yesterday`, { time }) : i18n.t(`${K}.daysAgo`, { count: days });
}

/** "212 ms", "1.42 s", "1 min 12 s" */
export function tookText(ms: number): string {
  if (ms < 1) return i18n.t(`${K}.underMillisecond`);
  const whole = Math.round(ms);
  if (whole < 1000) return i18n.t(`${K}.milliseconds`, { ms: whole });
  if (whole < 59_995) return i18n.t(`${K}.seconds`, { seconds: (whole / 1000).toFixed(2) });
  const seconds = Math.round(whole / 1000);
  return i18n.t(`${K}.minutes`, { minutes: Math.floor(seconds / 60), seconds: seconds % 60 });
}

/** "200 OK"; some servers say no word after it */
export const statusText = ({ status, reason }: ReplyStep): string =>
  `${status} ${reason}`.trimEnd();

const TIMES = ['proxy', 'name', 'connect', 'tls', 'send', 'wait', 'receive'] as const;

/** How long its own request took: `tookMs` is of the whole way, `times` of the last request alone */
export const lastTook = ({ times }: HttpReply): number =>
  TIMES.reduce((sum, of) => sum + (times[of] ?? 0), 0);

/** Where the time of a reply went, in the order it went there */
function timesText(reply: HttpReply): string[] {
  const { tookMs, times, redirects } = reply;
  const line = (of: keyof ReplyTimes | 'redirects', ms: number) =>
    i18n.t(`${K}.times.${of}`, { took: tookText(ms) });
  const known = TIMES.flatMap(of => {
    const ms = times[of];
    return ms === undefined ? [] : [{ of, ms }];
  });
  return [
    ...(redirects?.length ? [line('redirects', tookMs - lastTook(reply))] : []),
    ...known.map(({ of, ms }) => line(of, ms)),
  ];
}

/** The redirect that is the reply, and where it leads, which can have a secret that came back */
export function stopText({ stoppedAt, headers, covered }: HttpReply): string[] {
  if (!stoppedAt) return [];
  const to =
    covered === undefined && headers.find(({ name }) => name.toLowerCase() === 'location')?.value;
  return [i18n.t(`${K}.stops.${stoppedAt}`), ...(to ? [to] : [])];
}

/**
 * All that is known of when and where a reply came from, a line each. `isSaved`: the document has it
 * after the next Save
 */
export function replyDetails(reply: HttpReply, isSaved: boolean): string {
  const { sentAt, tookMs, address, ip, covered } = reply;
  const when = new Date(sentAt).toLocaleString(i18n.language, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
  return [
    ...stopText(reply),
    ...(isSaved ? [] : [i18n.t(`${K}.untilClose`)]),
    i18n.t(`${K}.sentAt`, { when }),
    i18n.t(`${K}.took`, { took: tookText(tookMs) }),
    ...timesText(reply),
    ...(covered === undefined ? [address] : []),
    ...(ip ? [ip] : []),
  ].join('\n');
}

/** What an error names: the header, the secrets, or the `{{name}}` that the value was for */
function subjectOf(node: RequestNode | undefined, error: RequestError): string {
  if (error.code === 'badMethod') return node?.method ?? '';
  if (error.secrets?.length) return error.secrets.join(', ');
  const slot = node && requestNames(node).find(name => error.node?.endsWith(`~slot~${name}`));
  if (slot) return slotText(slot);
  return error.place?.in === 'header' ? error.place.name : i18n.t(`${K}.inputs.body`);
}

/** Those that say which server it was, after a redirect */
const NAME_SERVER = [
  'unknownHost',
  'noConnection',
  'timeout',
  'timeoutConnecting',
  'tls',
  'certificate',
  'brokenOff',
  'badReply',
] as const;

/** What of a certificate isn't right, with the day where the system said it */
function faultText({ fault = 'other', faultAt }: RequestError): string {
  const date =
    faultAt !== undefined &&
    new Date(faultAt).toLocaleDateString(i18n.language, { dateStyle: 'medium' });
  if (!date || (fault !== 'expired' && fault !== 'notYetValid'))
    return i18n.t(`${K}.faults.${fault}`);
  return i18n.t(`${K}.faults.${fault}On`, { date });
}

export function errorText(node: RequestNode | undefined, error: RequestError): string {
  const { server } = error;
  const isConnecting = error.code === 'timeout' && error.isConnecting;
  const code = isConnecting ? 'timeoutConnecting' : error.code;
  const named = server !== undefined && NAME_SERVER.find(one => one === code);
  return i18n.t(named ? `${K}.errorsOf.${named}` : `${K}.errors.${code}`, {
    server,
    fault: faultText(error),
    name: subjectOf(node, error),
    seconds: Math.round((error.ms ?? 0) / 1000),
    size: formatSize(error.limit ?? 0),
  });
}

/** Why Send is off */
export function lackText(node: RequestNode, lack: Lack): string {
  if (lack.kind === 'address' || lack.kind === 'body' || lack.kind === 'host')
    return i18n.t(`${K}.off.${lack.kind}`);
  const at = lack.kind === 'slot' ? templatePortId(lack.name) : lack.port;
  const { nodes, edges } = useSheetStore.getState();
  const from = edges.find(({ to }) => to.node === node.id && to.port === at)?.from;
  const source = from && nodes.find(({ id }) => id === from.node);
  if (isRequestNode(source) && !hasPart(replyOf(source.id), from?.port))
    return i18n.t(`${K}.off.${from?.port === 'replyCookies' ? 'cookies' : 'first'}`, {
      name: nodeTitle(source),
    });
  const port = lack.kind !== 'slot' && portsOf(node).find(({ id }) => id === lack.port);
  const name = lack.kind === 'slot' ? slotText(lack.name) : port && portLabel(node, port);
  return i18n.t(`${K}.off.${lack.kind === 'covered' ? 'covered' : 'value'}`, { name });
}

/** Why one wasn't sent that a press would have sent */
export function unsentText(node: RequestNode, unsent: NotSent): string {
  if (unsent.why === 'lack') return lackText(node, unsent.lack);
  return i18n.t(`${K}.unsent.${unsent.why}`, { ...unsent });
}

/** "Login, then User details and Orders, then Invoice" */
export function orderText(groups: readonly (readonly string[])[]): string {
  return groups
    .map(names =>
      names.length < 2
        ? names.join()
        : i18n.t('tools.bitsmixer.covered.two', {
            first: names.slice(0, -1).join(', '),
            second: names[names.length - 1],
          })
    )
    .reduce((first, next) => i18n.t(`${K}.then`, { first, next }));
}

const utf8 = new TextEncoder();

/** What goes with the address, in a few words: "3 parameters · Bearer · JSON, 2.1 KiB" */
export function holdsText(fields: RequestFields, isWired: (port: RequestInput) => boolean): string {
  const { signIn, headers, body } = fields;
  const on = (rows: readonly RequestRow[]) => rows.filter(({ name, off }) => !off && name).length;
  const fromWire = (port: RequestInput) =>
    isWired(port) ? [i18n.t(`${K}.holds.wired`, { name: i18n.t(`${K}.inputs.${port}`) })] : [];
  const counted = (key: 'parameters' | 'headers', count: number) => [
    ...(count ? [i18n.t(`${K}.holds.${key}`, { count })] : []),
    ...fromWire(key),
  ];
  const parameters = parametersOf(fields).filter(({ name, off }) => !off && name);
  const parts = [
    ...counted('parameters', parameters.length),
    ...(signIn.kind === 'none' ? [] : [i18n.t(`${K}.signIns.${signIn.kind}`)]),
    ...counted('headers', on(headers)),
    ...fromWire('cookies'),
  ];
  if (isWired('body')) parts.push(...fromWire('body'));
  else if (body.kind === 'text')
    parts.push(
      i18n.t(`${K}.holds.text`, {
        kind: i18n.t(`${K}.bodies.kinds.${body.textAs}`),
        size: formatSize(utf8.encode(body.text).length),
      })
    );
  else if (body.kind === 'form') parts.push(i18n.t(`${K}.holds.fields`, { count: on(body.form) }));
  if (!isWired('body')) parts.push(...fromWire('fields'));
  return parts.length ? parts.join(' · ') : i18n.t(`${K}.holds.nothing`);
}
