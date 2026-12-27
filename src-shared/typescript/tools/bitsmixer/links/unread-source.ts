/**
 * Why a source has no value, as the sentence that says it: its key under
 * `tools.bitsmixer.sources`, and the values it takes
 */
import type { SourceDoc } from '../../../format/bitsmixer/schema';
import { encodingOf } from '../encodings/encodings';

export interface UnreadSource {
  ref: SourceDoc;
  state: 'missing' | 'unsupported-here' | 'blocked' | 'entryMissing';
  /** The rule that stopped it (links/rules.ts, `why`), or what this build lacks */
  why?: string;
  /** The path that was tried */
  path?: string;
}

export interface SourceLine {
  key: string;
  values: Record<string, string | number>;
}

/** The fields a line names, which only some kinds of source have */
interface Named {
  name?: unknown;
  encoding?: unknown;
  path?: { relative?: string | null; absolute?: string | null };
}

export function sourceName(ref: SourceDoc): string {
  const { name } = ref as Named;
  return typeof name === 'string' ? name : ref.id;
}

/** As the encoding picker calls it; one that this build doesn't have, as the document does */
export const encodingName = (id: string): string => encodingOf(id)?.name ?? id;

export function unreadSourceLine({ ref, state, why, path }: UnreadSource): SourceLine {
  const name = sourceName(ref);
  const { path: at, encoding } = ref as Named;
  switch (state) {
    case 'missing': {
      const tried = [at?.relative, at?.absolute].filter(Boolean).join(' or ');
      return tried
        ? { key: 'missing', values: { name, tried } }
        : { key: 'missingNowhere', values: { name } };
    }
    case 'unsupported-here':
      return {
        key: `unsupported.${why ?? (ref.kind === 'file' ? 'noPath' : 'newer')}`,
        values: {
          name,
          path: path ?? at?.absolute ?? at?.relative ?? name,
          encoding: typeof encoding === 'string' ? encodingName(encoding) : '',
        },
      };
    case 'blocked': {
      const known = why === 'virus' || why === 'locked' || why === 'uncHost';
      return { key: `blocked.${known ? why : 'denied'}`, values: { name } };
    }
    case 'entryMissing':
      return { key: 'entryMissing', values: {} };
  }
}

/**
 * Why typed bytes can't be read: this build doesn't have the text's encoding, which a newer document
 * can name, or couldn't load its tables, or it doesn't know their form
 */
export function unreadDataReason(ref: SourceDoc): 'encoding' | 'text' | 'newer' {
  const { encoding } = ref as Named;
  const text = (ref as { form?: unknown }).form === 'text';
  if (!text || typeof encoding !== 'string' || encodingOf(encoding)?.ready) return 'newer';
  return unreadTextReason(encoding);
}

/** Which sentence says that a text in `encoding` can't be read: this build may not have it at all */
export function unreadTextReason(encoding: string): 'encoding' | 'text' {
  return encodingOf(encoding) ? 'text' : 'encoding';
}
