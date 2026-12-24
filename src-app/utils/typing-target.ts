import { isHTMLElement } from '@ui/owner-window';

/** Inputs that take no text: a checkbox keeps the focus after a click, with nothing to type in */
const TEXTLESS = new Set('button checkbox color file image radio range reset submit'.split(' '));

/** A field of a form, typed in or not: Space and the arrows are its own */
export function isField(target: EventTarget | null): boolean {
  if (!isHTMLElement(target)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}

/**
 * Whether a key pressed on it types: an input that takes text, a text area, a select or editable
 * text, in the page's window or another one
 */
export const isTyping = (target: EventTarget | null): boolean =>
  isField(target) && !TEXTLESS.has((target as HTMLInputElement).type);
