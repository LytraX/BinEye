/**
 * The regex templates (task 132; ENGINE.md, "The templates"): one data file,
 * `src-shared/regex/templates.json`, shared by the pattern's menu on the page and the tests (the
 * engine's regex_tests.cpp runs every template's texts through RE2, regex-oracle.py through
 * Python's re). A template fills in a pattern and its flags; the user sees it and can edit it.
 */
import data from '../../../regex/templates.json';

export type RegexFlag = 'ignoreCase' | 'multiLine' | 'dotAll';

export interface RegexTemplate {
  id: string;
  group: 'comments' | 'data';
  title: string;
  /** What it finds and where it's simpler than its format's spec */
  hover: string;
  pattern: string;
  flags: Partial<Record<RegexFlag, boolean>>;
  /** Texts it must match: « and » mark the spans, by hand */
  match: string[];
  /** Texts where it must find nothing */
  noMatch: string[];
  /**
   * It needs Unicode (a class like \pL, a character past U+00FF): not offered on bytes, where each
   * byte is a character (task 135). None of today's needs it: they're ASCII
   */
  textOnly?: boolean;
}

/** The templates a pattern's menu offers: on bytes, not the text-only ones */
export function templatesFor(bytes: boolean): readonly RegexTemplate[] {
  return bytes ? REGEX_TEMPLATES.filter(t => !t.textOnly) : REGEX_TEMPLATES;
}

export const REGEX_TEMPLATES: readonly RegexTemplate[] = (
  data as unknown as { templates: RegexTemplate[] }
).templates;

export const REGEX_FLAGS: readonly RegexFlag[] = ['ignoreCase', 'multiLine', 'dotAll'];
