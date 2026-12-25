import { isField, isTyping } from './typing-target';

const FIELDS =
  '<input /><input type="search" /><textarea></textarea><select></select>' +
  '<input type="checkbox" /><input type="range" /><button>x</button><p>x</p>';

it.each(['the page', 'another window'])('a key types in a field of %s, and in nothing else', of => {
  document.body.innerHTML = of === 'the page' ? FIELDS : '<iframe></iframe>';
  // An iframe's elements have classes of its own, as a second window's have
  const other = document.querySelector('iframe')?.contentDocument;
  if (other) other.body.innerHTML = FIELDS;
  const at = (selector: string) => (other ?? document).querySelector(selector);
  for (const field of ['input', '[type="search"]', 'textarea', 'select']) {
    expect(isTyping(at(field))).toBe(true);
    expect(isField(at(field))).toBe(true);
  }
  for (const field of ['[type="checkbox"]', '[type="range"]']) {
    expect(isTyping(at(field))).toBe(false);
    expect(isField(at(field))).toBe(true);
  }
  // (jsdom says nothing of contenteditable)
  for (const none of ['button', 'p']) expect(isField(at(none)) || isTyping(at(none))).toBeFalsy();
  expect(isTyping(null)).toBe(false);
  expect(isTyping(window)).toBe(false);
});
