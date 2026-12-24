/** A value type's shape in a port: on the nodes, in the picker and in the documentation's drawings */
import type { PortGlyph } from '@shared/domain/ports';
import { itemOf } from '@shared/tools/bitsmixer/list-types';

/**
 * A value type's glyph in its port's dot (4.1): `bytes` a filled square, `text` a hollow one (a ring
 * in the port's colour, the node's ground inside), `record` the ring with a filled square inside
 * (a box of fields), `image` the ring with its lower half filled, `bool` a diamond
 */
export function glyphOf(type: string): PortGlyph | undefined {
  // A list: its item type's glyph, stacked (portGlyph)
  const item = itemOf(type);
  if (item) return glyphOf(item);
  if (type === 'bytes') return 'square';
  if (type === 'text') return 'hollowSquare';
  if (type === 'record') return 'framedSquare';
  if (type === 'image') return 'halfSquare';
  if (type === 'bool') return 'diamond';
  return undefined;
}

/**
 * A port's glyph and whether it's stacked: a list wire's or a list port's (Join's,
 * Count's: its item type's glyph, a circle when it takes any), else its type's
 */
export function portGlyph(type: string, wholeList = false, items?: readonly string[]) {
  if (wholeList) {
    return { glyph: items?.length === 1 ? glyphOf(items[0]) : undefined, stacked: true };
  }
  return { glyph: glyphOf(type), stacked: itemOf(type) !== null };
}
