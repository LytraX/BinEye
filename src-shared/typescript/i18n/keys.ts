/** The keys of the texts, made of the English ones: a key that isn't there doesn't compile */
import type { en } from './languages/en/en';

// Generate nested key union
// (safe: no recursion explosion)
type Join<K extends string, P extends string> = `${K}${P}`;

type NestedKeys<T> = {
  [K in keyof T & string]: T[K] extends string
    ? K
    : T[K] extends Record<string, unknown>
      ? K | Join<K, `.${NestedKeys<T[K]>}`>
      : K;
}[keyof T & string];

/** Every translation key, in full (`tools.words.nodes.number`) */
export type TranslationKey = NestedKeys<typeof en>;

/** A text with a form for one and another for more, by its name without them */
export type PluralKey = TranslationKey extends infer Key
  ? Key extends `${infer Name}_other`
    ? Name
    : never
  : never;
