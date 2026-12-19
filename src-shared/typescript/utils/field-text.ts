/** What the text and bytes fields (src-app/ui/controls/) draw of a long value at rest */

/** The most characters a text field draws; a longer value ends in an ellipsis */
export const SHOWN_CHARS = 80;
/** The most bytes a bytes field draws */
export const SHOWN_BYTES = 64;

/** A value as a text field draws it at rest: line breaks and tabs visible */
export function shownText(value: string): string {
  return Array.from(value.slice(0, SHOWN_CHARS * 2))
    .slice(0, SHOWN_CHARS)
    .map(c => (c === '\n' ? '⏎' : c === '\t' ? '→' : c === '\r' ? '' : c))
    .join('');
}

/**
 * Whether a text field breaks a text between its words: not one whose only spaces are at its ends,
 * such as an alphabet that begins with one, whose first line would hold that space alone
 */
export const breaksAtSpaces = (text: string): boolean => text.trim().includes(' ');
