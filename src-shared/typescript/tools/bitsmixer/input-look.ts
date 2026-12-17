/** How an Input shows its bytes and reads what is typed: its source's mode, encoding and Enter */
import { DEFAULT_ENCODING, type EncodingId } from '@shared/tools/bitsmixer/encodings/encodings';
import type { SourceDoc } from '@shared/format/bitsmixer/schema';
import { isLineEnd, type LineEnd } from '@shared/tools/bitsmixer/line-ends';

export type InputMode = 'hex' | 'text';

export interface InputLook {
  mode: InputMode;
  encoding: EncodingId;
  /** The line end Enter types in Text mode, when one was chosen (else the text's own, or LF) */
  enter?: LineEnd;
}

/** The fields of a data source an older or newer document may have in any form */
export interface DataRef {
  kind?: unknown;
  mode?: unknown;
  form?: unknown;
  view?: unknown;
  encoding?: unknown;
  enter?: unknown;
  value?: unknown;
}

/**
 * The editor's mode, encoding and Enter of a data source (Hex and UTF-8 when it says nothing, and
 * no Enter chosen)
 */
export function lookOf(ref: SourceDoc | undefined): InputLook {
  const r = (ref ?? {}) as DataRef;
  const mode = (r.view ?? r.form) === 'text' ? 'text' : 'hex';
  const encoding = typeof r.encoding === 'string' ? r.encoding : DEFAULT_ENCODING;
  return isLineEnd(r.enter) ? { mode, encoding, enter: r.enter } : { mode, encoding };
}
