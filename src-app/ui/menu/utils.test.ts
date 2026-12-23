import { formatShortcut } from './utils';

it.each([
  [['Ctrl', 'Shift', 'z'], 'Ctrl+Shift+Z', '⌘⇧Z'],
  [['Shift'], 'Shift', '⇧'],
  [['Control', 'Alt'], 'Ctrl+Alt', '⌃⌥'],
])('%s, as each system writes it', (keys, windows, macos) => {
  expect(formatShortcut(keys, undefined, 'windows')).toBe(windows);
  expect(formatShortcut(keys, undefined, 'macos')).toBe(macos);
});
