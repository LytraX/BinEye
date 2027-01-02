/** What the engine's graph has of a Request: the reply it got, and the texts that it would send */
import type { BmInputValue, BmNode, BmWire } from '../client/types';
import { OTHER_COOKIES, replyPartId, requestTextId } from './hidden-ids';
import { LIST_LINES_OP } from './list-producer';
import type { OpLookup } from './ports';
import { typedCookies } from './request';
import { FILE_OUT, type BmEdge, type RequestNode } from './sheet';
import {
  slotsParam,
  TEMPLATE_OP,
  templateEnginePort,
  templatePortId,
  templateSlotOf,
} from './template';
import { slotWord } from './text-slots';

const PARSE_JSON_OP = 'parse.json.parse';

export interface ReplyValues {
  /** Absent when it's covered and too large to be held in the graph */
  body?: BmInputValue;
  status: number;
  /** As JSON texts: the engine makes records of them */
  headers: string;
  reply: string;
  /** As the `Cookie` header has them, for the next request. Absent where a document doesn't keep them */
  cookies?: BmInputValue;
  /** All of it as it came, from the status line on. Absent when it's too large for that */
  raw?: BmInputValue;
  /** Each redirect as it came, in hex, a line for each. Absent when they are too large for that */
  redirects?: string;
  /** Those of it that are covered as a Secret's value is: all of it when a secret came back */
  covered: readonly ('body' | 'headers' | 'reply' | 'cookies' | 'raw' | 'redirects')[];
}

/** Whether a reply has a value for an output of its Request; by no port, for its body's */
export function hasPart(reply: ReplyValues | undefined, port: string = FILE_OUT): boolean {
  if (!reply) return false;
  if (port === FILE_OUT) return reply.body !== undefined;
  if (port === 'raw' || port === 'redirects') return reply[port] !== undefined;
  return port !== 'replyCookies' || reply.cookies !== undefined;
}

type Nodes = Record<string, BmNode>;

function op(id: string, params: Record<string, string>, specOf: OpLookup): BmNode {
  const spec = specOf(id);
  return { type: 'op', op: id, ...(spec ? { opVersion: spec.version } : {}), params };
}

/** The reply's body is the node's own value, as a file's is, and its other parts hidden nodes */
export function addReply(
  nodes: Nodes,
  wires: BmWire[],
  request: string,
  { body, status, headers, reply, cookies, raw, redirects, covered }: ReplyValues,
  specOf: OpLookup
): void {
  const input = (value: BmInputValue, part: ReplyValues['covered'][number]): BmNode => ({
    type: 'input',
    value,
    ...(covered.includes(part) && { secret: true }),
  });
  if (body) nodes[request] = input(body, 'body');
  if (cookies) nodes[replyPartId(request, 'replyCookies')] = input(cookies, 'cookies');
  if (raw) nodes[replyPartId(request, 'raw')] = input(raw, 'raw');
  nodes[replyPartId(request, 'status')] = {
    type: 'input',
    value: { text: String(status), valueType: 'number' },
  };
  if (redirects !== undefined) {
    const id = replyPartId(request, 'redirects');
    nodes[`${id}~text`] = input({ text: redirects, valueType: 'text' }, 'redirects');
    nodes[id] = op(LIST_LINES_OP, { itemType: 'bytes' }, specOf);
    wires.push({ from: `${id}~text.${FILE_OUT}`, to: `${id}.in` });
  }
  for (const [part, text, of] of [
    ['replyHeaders', headers, 'headers'],
    ['reply', reply, 'reply'],
  ] as const) {
    const id = replyPartId(request, part);
    nodes[`${id}~text`] = input({ text, valueType: 'bytes' }, of);
    nodes[id] = op(PARSE_JSON_OP, {}, specOf);
    wires.push({ from: `${id}~text.${FILE_OUT}`, to: `${id}.in` });
  }
}

const textOp = (template: string) => ({
  template,
  slots: slotsParam([{ name: 'value', bytes: 'text' }]),
});
const TEXT = textOp(slotWord('value'));
const AFTER_OTHERS = textOp(`; ${slotWord('value')}`);

const REPLACE_OP = 'text.regex.replace';
const escaped = (name: string) => name.replace(/[!-/:-@[-^`{-~]/g, '\\$&');

/** A number or bytes as the text that stands in its place, by the op that writes a Template's */
export function addSentTexts(
  nodes: Nodes,
  wires: BmWire[],
  request: RequestNode,
  wired: readonly BmEdge[],
  isRecord: (edge: BmEdge) => boolean,
  startOf: (edge: BmEdge) => string | null,
  specOf: OpLookup
): void {
  const write = (id: string, from: string, params: typeof TEXT) => {
    nodes[id] = op(TEMPLATE_OP, params, specOf);
    wires.push({ from, to: `${id}.${templateEnginePort(params, templatePortId('value'))}` });
  };
  for (const edge of wired) {
    const { port } = edge.to;
    const isText = port === 'address' || port === 'cookies' || templateSlotOf(port) !== null;
    const from = isText && !isRecord(edge) ? startOf(edge) : null;
    if (!from) continue;
    write(requestTextId(request.id, port), from, TEXT);
    const typed = port === 'cookies' ? typedCookies(request) : null;
    if (!typed) continue;
    const id = requestTextId(request.id, OTHER_COOKIES);
    write(`${id}~all`, from, AFTER_OTHERS);
    const names = typed.map(escaped).join('|');
    const pattern = names ? `; *(?:${names}) *=[^;]*|; *$` : '; *$';
    nodes[id] = op(REPLACE_OP, { pattern, with: '' }, specOf);
    wires.push({ from: `${id}~all.${FILE_OUT}`, to: `${id}.in` });
  }
}
