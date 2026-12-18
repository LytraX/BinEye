/** A BitsMixer input given a value as if it were typed into it */
import { isEmbedded, type SourceDoc } from '../../format/bitsmixer/schema';
import type { BmInputValue } from '../../tools/bitsmixer/client/types';
import { loadEncoding } from '../../tools/bitsmixer/encodings/encodings';
import { parseHexPaste } from '../../tools/bitsmixer/hex-paste';
import { lookOf } from '../../tools/bitsmixer/input-look';
import { joinLineEnds, splitLineEnds } from '../../tools/bitsmixer/line-ends';
import {
  adaptedInteger,
  floatText,
  isFloatText,
  numberInputInteger,
} from '../../tools/bitsmixer/projection/number-input';
import type { BmUiNode, NumberInputNode } from '../../tools/bitsmixer/projection/sheet';
import { bytesToHex } from '../../utils/hex';
import { validateFloatNumber } from '@shared/utils/float/validate';
import { ValueProblem, type GivenValue, type SavedValue } from '../document';
import { readInteger } from '../integer';
import { typedNumber } from '../number-text';
import { say } from '../texts';

export type InputNode = Extract<
  BmUiNode,
  { kind: 'input' | 'input.number' | 'input.list' | 'file' }
>;

export function isInput(node: BmUiNode): node is InputNode {
  return (
    node.kind === 'input' ||
    node.kind === 'input.number' ||
    node.kind === 'input.list' ||
    node.kind === 'file'
  );
}

/** Text as an Input in Text mode takes it: in its encoding, with the line end its Enter types */
export async function typedText(text: string, ref: SourceDoc | undefined): Promise<Uint8Array> {
  const { encoding: id, enter } = lookOf(ref);
  const encoding = await loadEncoding(id);
  if (!encoding) throw new ValueProblem(say('cli.input.encoding', { encoding: id }));
  const typed = enter ? joinLineEnds(splitLineEnds(text).text, [], enter) : text;
  const encoded = encoding.encode(typed);
  if (encoded.ok) return encoded.bytes;
  const chars = [...new Set(encoded.unencodable.map(({ char }) => char))].slice(0, 5).join(' ');
  throw new ValueProblem(say('cli.input.cantHold', { encoding: encoding.name, chars }));
}

async function typedBytes(
  text: string,
  ref: SourceDoc | undefined,
  plain?: true
): Promise<Uint8Array> {
  if (lookOf(ref).mode === 'text') return typedText(text, ref);
  if (plain) return new TextEncoder().encode(text);
  const bytes = text.trim() ? parseHexPaste(text) : new Uint8Array();
  if (!bytes) throw new ValueProblem(`${say('controls.bytesField.notHex')}.`);
  return bytes;
}

/** A Number input with a number typed into its field, as its kind, width and reading take it */
export function typedIntoNumber(node: NumberInputNode, given: GivenValue): NumberInputNode {
  const text = typedNumber(given);
  if (isFloatText(node.text)) {
    const typed = validateFloatNumber(text, { bits: 64, standard: 'IEEE754' });
    if (!typed.isValid) throw new ValueProblem(say('cli.input.float'));
    return { ...node, text: floatText(typed.encoded) };
  }
  const { bits, signed, widthChosen } = node;
  const value = readInteger(text, widthChosen ? { bits } : undefined);
  if (!widthChosen) return { ...node, text: value.toString(), ...adaptedInteger(value) };
  // A number that its sign can't hold changes the sign, as in the app's field
  const keeps = signed ? value < 1n << BigInt(bits - 1) : value >= 0n;
  return { ...node, text: value.toString(), signed: keeps ? signed : !signed };
}

/** What an input gets in place of the value in the document: a node, and its source's value */
export async function givenInput(
  node: InputNode,
  ref: SourceDoc | undefined,
  given: GivenValue
): Promise<{ node: InputNode; value?: BmInputValue }> {
  if (node.kind === 'input.number') return { node: typedIntoNumber(node, given) };
  if ('file' in given) return { node, value: { file: given.file } };
  if (node.kind === 'file') throw new Error('a File takes a file');
  const bytes =
    node.kind === 'input'
      ? await typedBytes(given.text, ref, given.plain)
      : new TextEncoder().encode(given.text);
  return { node, value: { hex: bytesToHex(bytes) } };
}

/** The value an input has in the document; null for one with none */
export function savedValue(node: InputNode, ref: SourceDoc | undefined): SavedValue | null {
  if (node.kind === 'input.number')
    return {
      text: isFloatText(node.text) ? node.text.trim() : numberInputInteger(node).toString(),
    };
  if (!ref) return null;
  const { name, size, form, value } = ref as {
    name?: unknown;
    size?: unknown;
    form?: unknown;
    value?: unknown;
  };
  const about = {
    ...(typeof name === 'string' ? { file: name } : {}),
    ...(typeof size === 'number' ? { size } : {}),
  };
  if (ref.kind !== 'data' || isEmbedded(ref) || typeof value !== 'string') return about;
  // Bytes that aren't text in an Input that shows text are kept as hex
  const asRead = node.kind === 'input' ? lookOf(ref).mode : 'text';
  return { text: value, ...(form === asRead ? {} : { form: String(form) }) };
}
