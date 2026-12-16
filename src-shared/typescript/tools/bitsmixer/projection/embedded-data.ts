import type { EmbeddedSourceDoc, SourceDoc } from '../../../format/bitsmixer/schema';
import type { BmInputValue, BmPatchPiece } from '../client/types';

/** An embedded value's patch (none: empty) */
export function patchOfRef(ref: SourceDoc | undefined): BmPatchPiece[] {
  const r = ref as { kind?: unknown; mode?: unknown; patch?: unknown } | undefined;
  if (!r || r.kind !== 'data' || r.mode !== 'embedded' || !Array.isArray(r.patch)) return [];
  return r.patch as BmPatchPiece[];
}

/** An embedded source's value, read in place from the container open under `doc` */
export function embeddedValue(src: EmbeddedSourceDoc, doc: string): BmInputValue {
  const value = { entry: { doc, name: src.entry, mask: src.masking?.seed ?? null } };
  // An Input's edits since the entry was written: read in place by the engine
  const patch = patchOfRef(src);
  return patch.length ? { ...value, patch } : value;
}
