import type { BmRepeat } from '../client/types';
import type { RepeatMode } from './sheet';
import { extraOf } from '../../../format/common/extra-fields';

/** The engine's default pass limit (2.7: 64 rounds) */
export const REPEAT_MAX = 64;
/** The largest pass limit a document may ask for (the engine's kRepeatMaxPasses) */
export const REPEAT_MAX_LIMIT = 1_000_000;

export const DEFAULT_REPEAT: RepeatMode = {
  until: 'fails',
  max: REPEAT_MAX,
  text: false,
  pass: 'last',
};

/** The largest size limit a document may ask for (the engine's kRepeatSizeLimit, 2^50) */
export const REPEAT_SIZE_LIMIT = 2 ** 50;
/** The smallest one (graph_form.cpp: `maxSize` is a whole number of bytes from 1) */
export const REPEAT_SIZE_MIN = 1;
/** The size limit's default floor (the engine's kRepeatDefaultSize): 64 MiB, or 4 times the input */
export const REPEAT_DEFAULT_SIZE = 64 * 2 ** 20;

/** The binary units a size limit is typed and shown in (features/nodes/repeat-size.ts) */
export const SIZE_UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'] as const;
export type SizeUnit = (typeof SIZE_UNITS)[number];
/** How the size limit is shown: digits, hex, or a unit */
export type SizeForm = 'dec' | 'hex' | SizeUnit;
const SIZE_FORMS: readonly string[] = ['dec', 'hex', ...SIZE_UNITS];

const FIELDS = ['until', 'max', 'text', 'pass', 'maxSize', 'sizeForm'];

/** A mode read from a document or a hand edit: each field checked, the default where it's wrong */
export function readRepeat(raw: unknown): RepeatMode | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const count = (v: unknown): number | null =>
    typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= REPEAT_MAX_LIMIT ? v : null;
  const until = r.until === 'same' || r.until === 'count' ? r.until : 'fails';
  const maxSize =
    typeof r.maxSize === 'number' &&
    Number.isInteger(r.maxSize) &&
    r.maxSize >= REPEAT_SIZE_MIN &&
    r.maxSize <= REPEAT_SIZE_LIMIT
      ? r.maxSize
      : undefined;
  const extra = extraOf(r, FIELDS);
  return {
    until,
    max: count(r.max) ?? REPEAT_MAX,
    text: r.text === true,
    pass: r.pass === 'last' ? 'last' : (count(r.pass) ?? 'last'),
    ...(maxSize !== undefined ? { maxSize } : {}),
    // How the size limit is shown, only with one
    ...(maxSize !== undefined && typeof r.sizeForm === 'string' && SIZE_FORMS.includes(r.sizeForm)
      ? { sizeForm: r.sizeForm as SizeForm }
      : {}),
    ...(extra ? { extra } : {}),
  };
}

/**
 * The manifest's form of a mode: the engine's, and how the size limit is shown (`sizeForm`, the
 * page's alone: the engine never gets it, so changing it runs nothing), with the fields this build
 * doesn't know
 */
export function manifestRepeat(m: RepeatMode): BmRepeat & { sizeForm?: SizeForm } {
  return {
    ...m.extra,
    ...engineRepeat(m),
    ...(m.maxSize !== undefined && m.sizeForm !== undefined ? { sizeForm: m.sizeForm } : {}),
  };
}

/** The engine's form of a mode (graph_form.h): every field, as the manifest writes it too */
export function engineRepeat(m: RepeatMode): BmRepeat {
  return {
    until: m.until,
    max: m.max,
    text: m.text,
    pass: m.pass,
    ...(m.maxSize !== undefined ? { maxSize: m.maxSize } : {}),
  };
}
