/**
 * The translation function as the tool's text helpers take it: a key built from parts (a case, a
 * code) and its values. `useTranslation`'s `t` only takes the keys it knows by type, so it's
 * converted here, once.
 */
export type Tr = (key: string, values?: Record<string, unknown>) => string;

/** `useTranslation`'s `t` (or i18next's) as a `Tr` */
export function asTr(t: (...args: never[]) => unknown): Tr {
  return t as unknown as Tr;
}
