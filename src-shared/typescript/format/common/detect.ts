/**
 * Which tool a file is for, from its first bytes (bitsmixer-sources.md 5.3): a ZIP whose first
 * entry is `mimetype` holding BitsMixer's type is a BitsMixer document (as EPUB and ODF name
 * theirs); a JSON object (`{`, after whitespace or a UTF-8 BOM) is a Words document. Anything else
 * is neither, and the app's Open says so.
 */
import type { Tool } from '../../domain/tools';
import { BITSMIXER_MIMETYPE } from '../bitsmixer/schema';

/** Bytes enough to tell: the local header (30), "mimetype" (8) and the type (30) */
export const DETECT_BYTES = 30 + 8 + BITSMIXER_MIMETYPE.length;

export type FileKind = Tool | 'unknown';

export function detectFileKind(head: Uint8Array): FileKind {
  if (head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4) {
    if (head.length < DETECT_BYTES) return 'unknown';
    const nameLen = head[26] | (head[27] << 8);
    const extraLen = head[28] | (head[29] << 8);
    const name = String.fromCharCode(...head.subarray(30, 38));
    if (nameLen !== 8 || name !== 'mimetype' || extraLen !== 0) return 'unknown';
    const type = String.fromCharCode(...head.subarray(38, 38 + BITSMIXER_MIMETYPE.length));
    return type === BITSMIXER_MIMETYPE ? 'bitsmixer' : 'unknown';
  }
  let i = 0;
  if (head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) i = 3;
  while (
    i < head.length &&
    (head[i] === 0x20 || head[i] === 0x09 || head[i] === 0x0a || head[i] === 0x0d)
  )
    i++;
  return head[i] === 0x7b ? 'words' : 'unknown';
}
