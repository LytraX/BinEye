import type { BmChain, BmInputValue, BmParam, BmWire } from '../client/types';
import { listTextId } from './hidden-ids';

export const LIST_LINES_OP = 'list.make.lines';

/** Adds the text and the op that parses its lines, returning the list's output. */
export function addListProducer(
  nodes: BmChain['nodes'],
  wires: BmWire[],
  {
    owner,
    producer,
    value,
    params,
    version,
  }: {
    owner: string;
    producer: string;
    value: BmInputValue;
    params: Record<string, BmParam>;
    version?: number;
  }
): string {
  const text = listTextId(owner);
  nodes[text] = { type: 'input', value: { ...value, valueType: 'text' } };
  nodes[producer] = {
    type: 'op',
    op: LIST_LINES_OP,
    ...(version !== undefined ? { opVersion: version } : {}),
    params,
  };
  wires.push({ from: `${text}.out`, to: `${producer}.in` });
  return `${producer}.out`;
}
