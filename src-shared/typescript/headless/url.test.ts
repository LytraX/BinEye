/**
 * @jest-environment node
 */
import { HostURL } from './url';

// Node's own URL, the URL Standard's, gives each expected value
const ADDRESSES = [
  'https://Example.COM',
  'HTTP://example.com:80/a/./b/../c?q=a b#frag ment',
  'https://example.com:8443/path with space/<x>?a="b"&c=`d`#`e`',
  'https://user:pa ss@example.com/',
  'http://example.com/é/ü?é#é',
  'https://example.com/a/b/..',
  'https://example.com/%2e/x/.',
  'mailto:Someone@Example.com?subject=Hi there',
  '  https://example.com/\tpath\n  ',
  'https://[::1]:8080/',
  'https:\\\\example.com\\a\\b',
  'http://my_service:8080/items',
  "http://a~!$&'()*+,;=b.example/",
];

it('writes http, https and mailto addresses as the URL Standard does', () => {
  for (const address of ADDRESSES) {
    const own = new URL(address);
    expect([address, new HostURL(address).href]).toEqual([address, own.href]);
    expect(new HostURL(address).protocol).toBe(own.protocol);
    expect(new HostURL(address).host).toBe(own.host);
    expect(HostURL.canParse(address)).toBe(true);
  }
});

it('refuses what isn’t an address', () => {
  for (const text of ['example.com', 'https://', 'https://exa mple.com/', 'https://h:99999/']) {
    expect(() => new HostURL(text)).toThrow(TypeError);
    expect(HostURL.canParse(text)).toBe(false);
  }
});
