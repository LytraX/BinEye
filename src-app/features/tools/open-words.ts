/**
 * The Words document open in this window, as another tool reads it: its values as they are now,
 * saved or not, and the way to one of them. Words gives it (`words/open-values.ts`); nothing here
 * can change the document
 */
import type { DocumentValues, ValueAddress } from '@shared/tools/words/document-values';

export interface OpenWords {
  name: string;
  /** Null until it's saved */
  path: string | null;
  /** The same object while no sheet changes */
  values: DocumentValues;
  /** Brings a value's sheet and node into view; false when the document hasn't them */
  show: (place: ValueAddress) => boolean;
}

interface OpenWordsSource {
  read: () => OpenWords | null;
  /** `changed` whenever `read` may give something else */
  subscribe: (changed: () => void) => void;
}

let source: OpenWordsSource | null = null;
const listeners = new Set<() => void>();

export function provideOpenWords(given: OpenWordsSource): void {
  source = given;
  given.subscribe(() => listeners.forEach(fn => fn()));
}

/** Null while Words has no document, or a new one that nobody touched */
export const openWords = (): OpenWords | null => source?.read() ?? null;

export function onOpenWords(changed: () => void): () => void {
  listeners.add(changed);
  return () => listeners.delete(changed);
}
