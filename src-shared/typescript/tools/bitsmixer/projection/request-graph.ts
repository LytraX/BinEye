/** What the engine's graph has of a Request: the reply it got, and the texts that it would send */
import type { BmInputValue, BmNode, BmWire } from '../client/types';
import { replyPartId, requestTextId } from './hidden-ids';
import type { OpLookup } from './ports';
import { FILE_OUT, type BmEdge } from './sheet';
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
  body: BmInputValue;
  status: number;
  /** As JSON texts: the engine makes records of them */
  headers: string;
  reply: string;
  /** All of it as it came, from the status line on */
  raw: BmInputValue;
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
  { body, status, headers, reply, raw }: ReplyValues,
  specOf: OpLookup
): void {
  nodes[request] = { type: 'input', value: body };
  nodes[replyPartId(request, 'raw')] = { type: 'input', value: raw };
  nodes[replyPartId(request, 'status')] = {
    type: 'input',
    value: { text: String(status), valueType: 'number' },
  };
  for (const [part, text] of [
    ['replyHeaders', headers],
    ['reply', reply],
  ]) {
    const id = replyPartId(request, part);
    nodes[`${id}~text`] = { type: 'input', value: { text, valueType: 'bytes' } };
    nodes[id] = op(PARSE_JSON_OP, {}, specOf);
    wires.push({ from: `${id}~text.${FILE_OUT}`, to: `${id}.in` });
  }
}

const TEXT = {
  template: slotWord('value'),
  slots: slotsParam([{ name: 'value', bytes: 'text' }]),
};

/** A number or bytes as the text that stands in its place, by the op that writes a Template's */
export function addSentTexts(
  nodes: Nodes,
  wires: BmWire[],
  wired: readonly BmEdge[],
  startOf: (edge: BmEdge) => string | null,
  specOf: OpLookup
): void {
  for (const edge of wired) {
    const { node, port } = edge.to;
    const from = port === 'address' || templateSlotOf(port) !== null ? startOf(edge) : null;
    if (!from) continue;
    const id = requestTextId(node, port);
    nodes[id] = op(TEMPLATE_OP, TEXT, specOf);
    wires.push({ from, to: `${id}.${templateEnginePort(TEXT, templatePortId('value'))}` });
  }
}
