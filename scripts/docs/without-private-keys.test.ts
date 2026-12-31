/** @jest-environment node */
import type { Block } from '../../src-shared/typescript/docs/body';
import { docsSite } from '../jest/bineye-docs-site';
import { withoutPrivateKeys } from './without-private-keys';

const elsewhere = (address: string): Block => ({ kind: 'paragraph', children: [address] });
// Cut in two, so this file has no key in it
const keyOf = (inside: string) =>
  ['-----BEGIN ', 'PRIVATE KEY-----\n', inside, '\n-----END ', 'PRIVATE KEY-----\n'].join('');

const site = docsSite();
const lean = withoutPrivateKeys(site, elsewhere);

it('leaves out the examples with a private key, and says where they are', () => {
  const changed = lean.pages.filter((page, i) => page !== site.pages[i]);
  expect(changed.map(page => page.search.id).sort()).toEqual([
    'pki.key.open',
    'pki.key.public',
    'token.jwt.sign',
  ]);
  for (const page of changed) expect(page.body).toContainEqual(elsewhere(page.address));
  const gone = Object.keys(site.documents).filter(name => !(name in lean.documents));
  expect(gone.sort()).toEqual([
    'pki/key-open#public-key',
    'pki/public-key#ed25519-private',
    'token/jwt-sign#round-trip',
  ]);
});

it('keeps every other page, example and text', () => {
  expect(lean.pages).toHaveLength(site.pages.length);
  const sign = lean.pages.find(page => page.search.id === 'token.jwt.sign');
  expect(JSON.stringify(sign)).toContain('token/jwt-sign#hs256');
});

it('refuses a key that is no example’s', () => {
  const [page] = site.pages;
  const body: Block[] = [{ kind: 'code', text: keyOf('A'.repeat(64)) }];
  expect(() =>
    withoutPrivateKeys({ pages: [{ ...page, body }], documents: {} }, elsewhere)
  ).toThrow(page.address);
});
