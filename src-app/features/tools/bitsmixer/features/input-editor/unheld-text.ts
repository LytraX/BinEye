/**
 * A text typed into an Input with a character its encoding can't hold (UI.md, "The Input node's
 * editor"). The value keeps its last good bytes, and the text is kept here for whichever field shows
 * the Input next, the node's or the sidebar's, until the encoding holds it or the value is another.
 * It's the session's: only the value is stored.
 */
import { create } from 'zustand';
import { encodingOrDefault, type EncodingId } from '@shared/tools/bitsmixer/encodings/encodings';
import { joinLineEnds, type LineEnd } from '@shared/tools/bitsmixer/line-ends';
import { sameBytes } from '@shared/utils/same-bytes';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';

export interface UnheldText {
  text: string;
  ends: readonly LineEnd[];
  encoding: EncodingId;
  /** The value it was typed over */
  over: Uint8Array;
  /** Source ids are used again in another document */
  documentLoad: number;
}

/** By source id */
const useUnheldTexts = create<Readonly<Record<string, UnheldText>>>(() => ({}));

export function keepUnheld(source: string, text: Omit<UnheldText, 'documentLoad'>): void {
  const { documentLoad } = useSheetsStore.getState();
  useUnheldTexts.setState({ [source]: { ...text, documentLoad } });
}

export function dropUnheld(source: string): void {
  if (!(source in useUnheldTexts.getState())) return;
  const { [source]: _gone, ...rest } = useUnheldTexts.getState();
  void _gone;
  useUnheldTexts.setState(rest, true);
}

/** The text kept for a source, while it's typed over the value there is */
function current(
  kept: UnheldText | undefined,
  encoding: EncodingId,
  bytes: () => Uint8Array | null | undefined
): UnheldText | null {
  if (kept?.encoding !== encoding) return null;
  if (kept.documentLoad !== useSheetsStore.getState().documentLoad) return null;
  const now = bytes();
  return now && sameBytes(now, kept.over) ? kept : null;
}

export function useUnheldText(
  source: string,
  encoding: EncodingId,
  bytes: () => Uint8Array | null | undefined
): UnheldText | null {
  return current(
    useUnheldTexts(s => s[source]),
    encoding,
    bytes
  );
}

/** The text in another encoding, for a source that is given one: its bytes there, or null */
export function unheldBytes({ text, ends }: UnheldText, encoding: EncodingId): Uint8Array | null {
  const r = encodingOrDefault(encoding).encode(joinLineEnds(text, ends, 'lf'));
  return r.ok ? r.bytes : null;
}

/** The first characters of a text that an encoding can't hold */
export function unheldChars({ text }: Pick<UnheldText, 'text'>, encoding: EncodingId): string {
  const r = encodingOrDefault(encoding).encode(text);
  return r.ok ? '' : [...new Set(r.unencodable.map(u => u.char))].slice(0, 5).join(' ');
}
