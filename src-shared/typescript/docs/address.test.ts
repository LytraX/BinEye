/** The documentation's addresses: which are pages, which lead to one, and which are the app's own */
import { docAddress, helpTarget } from './address';

it.each(['/help', '/help/'])('%s leads to the first page', path => {
  expect(helpTarget(path)).toEqual({ kind: 'moved', address: '/help/en/' });
});

it.each([
  ['windows', 'windows'],
  ['windows-install', 'windows'],
  ['macos', 'macos'],
  ['macos-install', 'macos'],
  ['linux', 'linux'],
  ['linux-install', 'linux'],
  ['pwa', 'pwa'],
  ['pwa-install', 'pwa'],
  ['vscode', 'vscode'],
  ['vscode-install', 'vscode'],
  ['cli', 'cli'],
  ['cli-install', 'cli'],
])('/help/%s, which released versions link, leads to its install notes', (name, page) => {
  expect(helpTarget(`/help/${name}`)).toEqual({
    kind: 'moved',
    address: `/help/en/install/${page}`,
  });
});

it.each(['whats-new', 'license', 'third-party'])('/help/%s stays the app’s own page', page => {
  expect(helpTarget(`/help/${page}`)).toEqual({ kind: 'app', page });
});

it('a page of the documentation has its language first', () => {
  expect(helpTarget('/help/en/install/linux')).toEqual({
    kind: 'page',
    language: 'en',
    address: '/help/en/install/linux',
  });
  // The first page's has a slash at its end, every other's hasn't
  expect(helpTarget('/help/en')).toMatchObject({ address: docAddress('en') });
});

it('a language BinEye hasn’t is no language: the address is an unknown page', () => {
  expect(helpTarget('/help/xx/install/linux')).toMatchObject({ kind: 'page', language: 'en' });
});
