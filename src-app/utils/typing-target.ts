import { isHTMLElement } from '@ui/owner-window';

/**
 * Whether a key pressed on it types: an input, a text area, a select or editable text, in the page's
 * window or another one
 */
export function isTyping(target: EventTarget | null): boolean {
  if (!isHTMLElement(target)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}
