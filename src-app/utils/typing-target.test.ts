import { isTyping } from './typing-target';

const FIELDS = '<input /><textarea></textarea><select></select><button>x</button><p>x</p>';

it.each(['the page', 'another window'])('a key types in a field of %s, and in nothing else', of => {
  document.body.innerHTML = of === 'the page' ? FIELDS : '<iframe></iframe>';
  // An iframe's elements have classes of its own, as a second window's have
  const other = document.querySelector('iframe')?.contentDocument;
  if (other) other.body.innerHTML = FIELDS;
  const at = (selector: string) => (other ?? document).querySelector(selector);
  for (const field of ['input', 'textarea', 'select']) expect(isTyping(at(field))).toBe(true);
  // (jsdom says nothing of contenteditable)
  for (const none of ['button', 'p']) expect(isTyping(at(none))).toBeFalsy();
  expect(isTyping(null)).toBe(false);
  expect(isTyping(window)).toBe(false);
});
