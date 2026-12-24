/**
 * A text typed into an Input with a character its encoding can't hold (UI.md, "The Input node's
 * editor"). The value keeps its last good bytes, and the text is kept here for whichever field shows
 * the Input next, the node's or the sidebar's, while the value is the one it was typed over and the
 * encoding can't hold it: an undo that brings both back shows it again. It's the session's: only the
 * value is stored.
 */
import { create } from 'zustand';
import { encodingOrDefault, type EncodingId } from '@shared/tools/bitsmixer/encodings/encodings';
import { joinLineEnds, type LineEnd } from '@shared/tools/bitsmixer/line-ends';
import { sameBytes } from '@shared/utils/same-bytes';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';

export interface UnheldText {
  text: string;
  ends: readonly LineEnd[];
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

/** The value `now` was typed: a text kept over the same one is given up */
export function dropUnheld(source: string, now: Uint8Array): void {
  const { [source]: kept } = useUnheldTexts.getState();
  if (!kept || !sameBytes(kept.over, now)) return;
  const { [source]: _gone, ...rest } = useUnheldTexts.getState();
  void _gone;
  useUnheldTexts.setState(rest, true);
}

/** Whether an encoding can hold a text, asked at every render */
const held = new WeakMap<UnheldText, Partial<Record<EncodingId, boolean>>>();
function holds(text: UnheldText, encoding: EncodingId): boolean {
  const known = held.get(text) ?? {};
  held.set(text, known);
  return (known[encoding] ??= unheldBytes(text, encoding) !== null);
}

/** The text kept for a source, while it's typed over the value there is */
function current(
  kept: UnheldText | undefined,
  encoding: EncodingId,
  bytes: () => Uint8Array | null | undefined
): UnheldText | null {
  if (!kept || kept.documentLoad !== useSheetsStore.getState().documentLoad) return null;
  const now = bytes();
  return now && sameBytes(now, kept.over) && !holds(kept, encoding) ? kept : null;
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
