/**
 * When an Input value's patch is folded into a new entry (DOCUMENT.md).
 */
import { INLINE_MAX_BYTES } from '@shared/format/bitsmixer';
import { patchByteCount, type PatchPiece } from '@/bitsmixer/features/input-editor/patched-bytes';

/** A patch is folded into a new entry past this many bytes (the line of inline typed bytes) */
export const FOLD_BYTES = INLINE_MAX_BYTES;
/** ... or past this many pieces (deletes alone add no bytes, but each piece is manifest text) */
export const FOLD_PIECES = 1024;

/** Whether a patch is due to be folded at the document's next write */
export function foldDue(patch: readonly PatchPiece[]): boolean {
  return patchByteCount(patch) > FOLD_BYTES || patch.length > FOLD_PIECES;
}
