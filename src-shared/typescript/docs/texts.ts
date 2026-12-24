/**
 * The words the pages themselves need, in one language: the app's i18n has them
 * (src-app/i18n/languages/<language>/docs.ts), and the page builders get them handed over.
 */
import type { PARAM_TYPES } from '../tools/bitsmixer/op-spec';
import type { AppPage, InstallPage } from './address';
import type { KeyNames } from './keys';
import type { HeadlessPageTexts } from './headless-pages';
import type { SectionId } from './sections';
import type { SettingsPageTexts } from './settings-page';

export interface DocsPageTexts {
  home: { title: string; description: string; install: string };
  /** Each section's title, and what it's about in one line */
  sections: Record<SectionId, { title: string; line: string }>;
  installPages: Record<InstallPage, { title: string; line: string }>;
  /** The app's own pages under /help that *The app* leads to, each with its line */
  appPages: Record<AppPage, { title: string; line: string }>;
  guides: string;
  reference: string;
  referenceLine: string;
  op: {
    inputs: string;
    outputs: string;
    parameters: string;
    examples: string;
    /** In place of an example the VS Code extension doesn't carry; a link to the page follows it */
    exampleWithKey: string;
    exampleOnWeb: string;
    errors: string;
    more: string;
    alsoFoundAs: string;
    since: string;
    id: string;
  };
  facts: {
    default: string;
    empty: string;
    /** A value written in hex says so */
    hex: string;
    on: string;
    off: string;
    range: string;
    atLeast: string;
    atMost: string;
    length: string;
    optional: string;
    alsoTakes: string;
    multipleOf: string;
    width: string;
    alphabet: string;
    without: string;
    shownWhen: string;
    is: string;
    wired: string;
    moreOptions: string;
    follows: string;
    largestInput: string;
    values: string;
    /** "Slot 1 to Slot 256": inputs that differ only by their number */
    span: string;
    lengthBy: string;
    bytes: string;
    characters: string;
    or: string;
  };
  paramTypes: Record<(typeof PARAM_TYPES)[number], string>;
  drawing: {
    input: string;
    result: string;
    moreOutputs: string;
    moreInputs: string;
    emptyList: string;
    signed: string;
    unsigned: string;
  };
  /** A readable name for each value an error fills in; the rest are read from their own names */
  slots: Record<string, string>;
  /** An op's own names, by its id, for the values that `slots` would name wrongly there */
  opSlots: Record<string, Record<string, string>>;
  opsCount: string;
  opsCountOne: string;
  /** A node's settings, and what it takes at most */
  settings: string;
  limits: string;
  nodesCount: string;
  nodesCountOne: string;
  /** The keys and gestures that aren't called what the browser calls them */
  keyNames: KeyNames;
  settingsPage: SettingsPageTexts;
  headless: HeadlessPageTexts;
}

/** The texts of the app the pages use as they are */
export interface AppTexts {
  categories: Record<string, string>;
  categoryHints: Record<string, string>;
  types: Record<string, string>;
  /** "list of {{items}}", and each item type's plural */
  listOf: string;
  plural: Record<string, string>;
  /** An image's pixel formats, by `image-value.ts`'s names */
  pixelFormats: Record<string, string>;
}

/** An app's text by its key, as the app's own `t` finds it; a key without one throws */
export function textAt(texts: unknown, key: string): string {
  const text = key
    .split('.')
    .reduce<unknown>((at, name) => (at as Record<string, unknown> | undefined)?.[name], texts);
  if (typeof text !== 'string') throw new Error(`there is no text "${key}"`);
  return text;
}

/** Fills a text's `{{name}}` places */
export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (place, name: string) => String(values[name] ?? place));
}
