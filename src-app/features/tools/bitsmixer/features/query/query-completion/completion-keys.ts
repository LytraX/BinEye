/**
 * What the keys do to the completion, and whether it opens again after one is accepted.
 */

/**
 * What a key does to the completion: with the list shown, Up and Down move, Enter and
 * Tab accept the highlighted option, Escape closes the list (the text as it is); with no list
 * shown, nothing (null): the field's own keys (Enter confirms and leaves, Escape puts the value
 * back)
 */
export function completionKeyAction(
  key: string,
  shown: boolean
): 'down' | 'up' | 'accept' | 'close' | null {
  if (!shown) return null;
  switch (key) {
    case 'ArrowDown':
      return 'down';
    case 'ArrowUp':
      return 'up';
    case 'Enter':
    case 'Tab':
      return 'accept';
    case 'Escape':
      return 'close';
    default:
      return null;
  }
}

/**
 * Whether the list opens again after an option is accepted: only on a new context
 * that starts at the caret with nothing typed in it (`$.users[?@.` then a member, `child::` then
 * a name), never on the name just put in
 */
export function reopensAfterAccept(ctx: { partial: string } | null): boolean {
  return !!ctx && ctx.partial === '';
}
