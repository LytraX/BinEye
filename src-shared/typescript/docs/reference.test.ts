/** The line a list of pages has for an op */
import { firstSentence } from './reference';

it.each([
  ['Joins a list. With a separator.', 'Joins a list'],
  ['Turns text back into the bytes it encodes (RFC 4648. 2006): all of it.', /2006\)$/],
  ['Finds every place a run of bytes occurs: a signature, a key.', /occurs$/],
  ['Every shift of the alphabet tried and ranked — by the letters.', /ranked$/],
])('%s is cut where it has said what the op does', (description, line) => {
  expect(firstSentence(description)).toEqual(expect.stringMatching(line));
});

it.each([
  'BLAKE3: a hash, a keyed hash or a key derived from a context',
  'HKDF (RFC 5869) with HMAC: a key from a secret and a salt',
])('%s isn’t cut to a bare name', description => {
  expect(firstSentence(`${description}. More of it.`)).toBe(description);
});
