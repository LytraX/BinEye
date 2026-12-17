/** What a view's Auto encoding reads bytes in, from the detector's answer */
import { encodingOf } from './encodings';

export type AutoEncoding =
  /** Not answered yet: nothing is laid out, so the view never shows one reading, then another */
  | { state: 'pending' }
  /** The detector's encoding, one this view decodes */
  | { state: 'detected'; id: string }
  /** No encoding: UTF-8 */
  | { state: 'nothing' }
  /** An encoding this view can't decode: UTF-8 */
  | { state: 'unreadable'; id: string };

/** What Auto reads the bytes in, from the detector's Found and Encoding */
export function autoFrom(found: boolean, encoding: string): AutoEncoding {
  if (!found) return { state: 'nothing' };
  const e = encodingOf(encoding);
  return e ? { state: 'detected', id: e.id } : { state: 'unreadable', id: encoding };
}

/** The encoding Auto reads the bytes in: the one detected, else UTF-8 */
export function autoEncodingId(auto: AutoEncoding): string {
  return auto.state === 'detected' ? auto.id : 'utf-8';
}
