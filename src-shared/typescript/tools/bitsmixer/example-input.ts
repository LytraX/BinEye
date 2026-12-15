/**
 * An example's inputs as the app's input nodes hold them: what *Open in BitsMixer* writes in the
 * List node, and which values no input node can give, so that `checkOpExamples` refuses them.
 */
import { bytesToHex, hexToBytes } from '../../utils/hex';
import { numberValueText, readNumber } from './number-value';

type Item = { text: string } | { hex: string };
interface ExampleList {
  type: string;
  items: readonly Item[];
}
type ExampleInput = (Item & { valueType?: string }) | { list: ExampleList };

/** A list is drawn either as texts or as hex */
export const mixesForms = ({ items }: ExampleList): boolean =>
  items.some(item => 'hex' in item) && items.some(item => 'text' in item);

/** An item's line in the List node, as `list.make.lines` reads it */
function itemLine(type: string, item: Item): string {
  if (type === 'bytes')
    return 'hex' in item ? item.hex : bytesToHex(new TextEncoder().encode(item.text));
  if ('text' in item) return item.text;
  if (type === 'bool') return item.hex === '00' ? 'false' : 'true';
  return numberValueText(hexToBytes(item.hex)) ?? '';
}

/** A list's text in the List node, an item a line */
export function listInputText({ type, items }: ExampleList): string {
  const lines = items.map(item => itemLine(type, item));
  // The node reads no item after a line break at the end, so an empty last item needs its own
  return lines.join('\n') + (lines.at(-1) === '' ? '\n' : '');
}

function numberProblem(hex: string, inList: boolean): string | null {
  const number = readNumber(hexToBytes(hex));
  if (!number || number.kind === 'unknownKind') return `${hex} isn't a number value`;
  if (!inList) return null;
  if (number.kind === 'integer')
    return number.widthChosen ? "a List node's numbers have no width of their own" : null;
  return Number.isFinite(number.value) ? null : 'a List node takes finite numbers only';
}

function listProblem(list: ExampleList): string | null {
  if (mixesForms(list)) return 'a list has its items all as text or all as hex';
  const { type, items } = list;
  for (const item of items) {
    if (type === 'text') {
      if ('hex' in item) return 'a list of texts has its items as text';
      if (/[\r\n]/.test(item.text))
        return 'a List node has an item a line, so none has a line break';
      continue;
    }
    if (type === 'bytes') continue;
    if ('text' in item) return `a list of ${type}s has its items as hex, the engine's bytes`;
    if (type === 'bool') {
      if (!/^0[01]$/.test(item.hex)) return `${item.hex} isn't a bool: 00 or 01`;
      continue;
    }
    const problem = numberProblem(item.hex, true);
    if (problem) return problem;
  }
  return null;
}

/** Why no input node can give this value, or null when one can */
export function exampleInputProblem(value: ExampleInput): string | null {
  if ('list' in value) return listProblem(value.list);
  const { valueType } = value;
  if (valueType === 'bool')
    return 'no input node gives a single true or false: give a list of them, or make it with an op';
  if (valueType !== 'number') return null;
  return 'hex' in value
    ? numberProblem(value.hex, false)
    : "a number is given as the engine's bytes";
}
