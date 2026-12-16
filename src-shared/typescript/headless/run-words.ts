import { parseDocument, type DocumentReadError, type NumberSheetV2 } from '../format/words';
import type { CalculatorNode } from '../tools/words/domain/nodes';
import { givenName } from '../tools/words/domain/node-names';
import {
  computeNodeValues,
  getNodeValue,
  type ComputedValue,
} from '@/words/features/calculator/hooks/use-node-values';
import { FLOAT_FORMATS } from '@utils/float/formats';
import { floatText } from '@utils/float/text';
import {
  DocumentError,
  jsonFloat,
  jsonInteger,
  type OutputValue,
  type RunError,
  type RunOutput,
} from './output';

/** What a monitor with nothing on its input says */
const NO_INPUT = 'tools.words.nodes.monitorEmpty.noValue';

function valueFields({ value, bits, signed, float }: NonNullable<ComputedValue>): OutputValue {
  const hex = value.toString(16).padStart(Math.ceil(bits / 4), '0');
  if (!float) {
    const number = jsonInteger(signed ? BigInt.asIntN(bits, value) : value);
    return { type: 'number', number, bits, signed, hex };
  }
  const { text } = floatText(value, FLOAT_FORMATS[float]);
  // A wider format than a JSON number keeps its digits as text
  const number = bits <= 64 ? jsonFloat(Number(text)) : text;
  return { type: 'number', number, bits, float, hex };
}

/** The key and values of the sentence the app shows */
function readingError(error: DocumentReadError): RunError {
  const key = (name: string) => `messages.document.load.${name}`;
  if (error.code === 'newerVersion')
    return { key: key(error.code), values: { version: String(error.version) } };
  if (error.code !== 'invalidValue') return { key: key(error.code) };
  const { sheet, node } = error;
  return node === undefined
    ? { key: key('invalidSheetValue'), values: { sheet: sheet.displayName } }
    : { key: key('invalidNodeValue'), values: { sheet: sheet.displayName, node }, node };
}

/** Every named monitor's value */
export function runWords(json: string): RunOutput[] {
  const parsed = parseDocument(json);
  if (!parsed.success) throw new DocumentError(readingError(parsed.error));
  const { sheets } = parsed.document;
  const numbers = new Map(
    sheets.flatMap((sheet): [string, NumberSheetV2][] =>
      sheet.type === 'number' ? [[sheet.id, sheet]] : []
    )
  );
  return sheets.flatMap(sheet => {
    if (sheet.type !== 'calculator') return [];
    const nodes = sheet.nodes as CalculatorNode[];
    const monitors = nodes.flatMap(node => {
      const name = node.type === 'monitor' ? givenName(node) : undefined;
      return name === undefined ? [] : [{ node, name }];
    });
    if (!monitors.length) return [];
    const { ports } = computeNodeValues(nodes, sheet.edges, numbers);
    return monitors.map(({ node, name }): RunOutput => {
      const value = getNodeValue(node, ports.get(node.id));
      return {
        sheet: sheet.displayName,
        sheetId: sheet.id,
        name,
        id: node.id,
        ...(value ? valueFields(value) : { error: { key: NO_INPUT, node: node.id } }),
      };
    });
  });
}
