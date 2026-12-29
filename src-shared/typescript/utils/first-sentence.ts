/**
 * The first sentence of a text: up to a full stop that ends a word, before a space. Other marks end
 * nothing, since the texts name them as characters: "from ! to ~", "? and / in the query".
 */
export function firstSentence(text: string): string {
  const end = /[^\s.]\.(\s|$)/.exec(text);
  return end ? text.slice(0, end.index + 2) : text;
}
