/**
 * A port's glyph beside an entry: the library's mark (features/node-canvas/picker/port-marks.tsx)
 * with the shape of the port's type and the hover in the port's own words.
 */
import { PortMark, type PortMarkSpec } from '@features/node-canvas/picker/port-marks';
import type { SignaturePort } from '@/bitsmixer/features/nodes/port-hover';
import { portGlyph } from '../nodes/node-ports';

export function signatureMark({
  side,
  type,
  wholeList,
  items,
  hover,
}: SignaturePort): PortMarkSpec {
  return { side, ...portGlyph(type, wholeList, items), hover };
}

export function Glyph({ port }: { port: SignaturePort }) {
  return <PortMark port={signatureMark(port)} />;
}
