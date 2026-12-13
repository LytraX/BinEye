/**
 * A port's hover in words, the sentences every tool's ports share: what the port takes or gives
 * ("A number in.", "B: a number in.") and whether it's wired, from or to what ("Wired from Add.",
 * "Wired to Hex view and Text view."). What it carries is the tool's own words ("a number").
 */
import i18n from 'i18next';

type Words =
  | 'in'
  | 'out'
  | 'named'
  | 'free'
  | 'wiredFrom'
  | 'wiredTo'
  | 'more'
  | 'comma'
  | 'or'
  | 'and';

function tr(key: Words, values: Record<string, unknown> = {}): string {
  return i18n.t(`ui.ports.${key}`, values);
}

/** The first letter in capitals (a sentence that starts with a type's words) */
export function sentence(s: string): string {
  return s.charAt(0).toLocaleUpperCase(i18n.language) + s.slice(1);
}

/** Words in a list: "a", "a or b", "a, b or c" (`or`), or with "and" */
export function listed(words: readonly string[], last: 'or' | 'and'): string {
  if (words.length < 2) return words[0] ?? '';
  return tr(last, { list: words.slice(0, -1).join(tr('comma')), last: words[words.length - 1] });
}

/** A list of names, "Hex view, Text view and 2 more" */
function names(list: readonly string[]): string {
  const shown =
    list.length > 3 ? [...list.slice(0, 2), tr('more', { count: list.length - 2 })] : list;
  return listed(shown, 'and');
}

/** What a port carries and its side: "a number in" */
export function portSide(side: 'in' | 'out', types: string): string {
  return tr(side, { types });
}

/**
 * The hover's first sentence, from what the port carries and its side (`portSide`), after the
 * port's name when it's one of several on its side
 */
export function portSentence(core: string, label?: string): string {
  return `${label ? tr('named', { label, sentence: core }) : sentence(core)}.`;
}

/** The hover's second sentence: not wired, or wired from a node or to some, by their names */
export function portWires(wired: { from: string } | { to: readonly string[] } | null): string {
  if (!wired) return tr('free');
  return 'from' in wired
    ? tr('wiredFrom', { source: wired.from })
    : tr('wiredTo', { targets: names(wired.to) });
}
