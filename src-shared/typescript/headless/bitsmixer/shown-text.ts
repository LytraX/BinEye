/** The text a Text view shows for bytes */
import { loadEncoding } from '../../tools/bitsmixer/encodings/encodings';
import { TEXT_AUTO, type BmUiNode } from '../../tools/bitsmixer/projection/sheet';
import { hexToBytes } from '../../utils/hex';
import type { OutputValue } from '../output';

/** The most bytes of one character, in any encoding */
const CHARACTER_MAX = 4;

/** What no text has, and what a terminal would obey */
const CONTROL = /[^\P{Cc}\t\n\v\f\r]/u;

/**
 * The bytes wired into a Text view as text in its encoding: nothing for another value, nor for
 * bytes that aren't all text. The app's Auto also finds encodings other than UTF-8; here their
 * bytes stay hex
 */
export async function shownText(
  view: BmUiNode,
  { type, hex, cut }: Partial<OutputValue>
): Promise<Pick<OutputValue, 'text'>> {
  if (view.kind !== 'monitor.text' || type !== 'bytes' || hex === undefined) return {};
  const encoding = await loadEncoding(view.encoding === TEXT_AUTO ? 'utf-8' : view.encoding);
  if (!encoding) return {};
  const { text, segments } = encoding.decode(hexToBytes(hex));
  const bad = segments.filter(({ kind }) => kind === 'bad');
  if (!bad.length) return CONTROL.test(text) ? {} : { text };
  // The cut may be inside a character
  const last = segments.at(-1);
  if (!cut || bad.length > 1 || bad[0] !== last || last.end - last.start >= CHARACTER_MAX)
    return {};
  const whole = segments.map(segment => (segment.kind === 'text' ? segment.text : '')).join('');
  return CONTROL.test(whole) ? {} : { text: whole };
}
