import { breaksAtSpaces } from './field-text';

it('a text breaks at the spaces between its words, not at one that begins an alphabet', () => {
  expect(breaksAtSpaces('a few words')).toBe(true);
  expect(breaksAtSpaces(' !"#$%&0123456789ABCDEF')).toBe(false);
  expect(breaksAtSpaces('ABCDEF')).toBe(false);
});
