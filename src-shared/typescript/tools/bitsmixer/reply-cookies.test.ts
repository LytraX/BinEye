import type { ReplyCookie } from '../../format/bitsmixer/request';
import { areFor, cookieBytes, cookieDate, cookiesAfter, readCookieText } from './reply-cookies';

const NOW = Date.UTC(2027, 0, 1);
const SITE = 'https://api.example.com/login';
const from = (value: string, address = SITE): ReplyCookie => ({ value, address });
const textAfter = (came: string, ...set: string[]) =>
  new TextDecoder().decode(
    cookieBytes(
      cookiesAfter(
        readCookieText(came, 'api.example.com'),
        set.map(value => from(value)),
        NOW
      )
    )
  );

// The user agent's rules, RFC 6265, 5.2, and the examples of 3.1
describe('a Set-Cookie', () => {
  it.each([
    ['SID=31d4d96e407aad42', 'SID=31d4d96e407aad42'],
    ['SID=31d4d96e407aad42; Path=/; Secure; HttpOnly', 'SID=31d4d96e407aad42'],
    ['lang=en-US; Expires=Wed, 09 Jun 2027 10:18:14 GMT', 'lang=en-US'],
    ['  a =  b c ;x', 'a=b c'],
    ['a="quoted value"', 'a="quoted value"'],
    ['token=YWJj==; Path=/', 'token=YWJj=='],
    ['a=', 'a='],
    ['no equals', ''],
    ['=nameless', ''],
    ['a=b\x07', ''],
    ['', ''],
  ])('%j is %j', (set, sent) => {
    expect(textAfter('', set)).toBe(sent);
  });

  it('replaces the one of its name, whatever its path', () => {
    expect(textAfter('a=1; b=2', 'a=3; Path=/x', 'c=4')).toBe('b=2; a=3; c=4');
    expect(textAfter('', 'a=1; Path=/', 'a=2; Path=/x')).toBe('a=2');
    expect(textAfter('a=1', 'A=2')).toBe('a=1; A=2');
  });

  it.each([
    'a=; Max-Age=0',
    'a=x; max-age=-1',
    'a=x; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    'a=x; Max-Age=0; Expires=Wed, 09 Jun 2037 10:18:14 GMT',
  ])('takes one away when it’s over: %s', set => {
    expect(textAfter('a=1; b=2', set)).toBe('b=2');
  });

  it.each([
    'a=x; Max-Age=60; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    'a=x; Max-Age=soon',
    'a=x; Max-Age=0; Max-Age=5',
    'a=x; Expires=never',
  ])('and no other: %s', set => {
    expect(textAfter('a=1', set)).toBe('a=x');
  });
});

it('reads a date as browsers do', () => {
  const day = Date.UTC(1994, 10, 6, 8, 49, 37);
  expect(cookieDate('Sun, 06 Nov 1994 08:49:37 GMT')).toBe(day);
  expect(cookieDate('Sunday, 06-Nov-94 08:49:37 GMT')).toBe(day);
  expect(cookieDate('Sun Nov  6 08:49:37 1994')).toBe(day);
  expect(cookieDate('06 Nov 69 08:49:37')).toBe(Date.UTC(2069, 10, 6, 8, 49, 37));
  for (const no of ['', 'tomorrow', '31 Feb 2027 00:00:00', '1 Jan 2027 24:00:00', '1 Jan 2027'])
    expect(cookieDate(no)).toBeNull();
});

describe('where they are for', () => {
  const kept = (value: string, address?: string) => cookiesAfter([], [from(value, address)], NOW);

  it('is the host that set it alone, and with a Domain all under that', () => {
    expect(areFor(kept('a=1'), 'api.example.com')).toBe(true);
    expect(areFor(kept('a=1'), 'example.com')).toBe(false);
    for (const host of ['example.com', 'api.example.com', 'x.api.example.com'])
      expect(areFor(kept('a=1; Domain=.Example.com'), host)).toBe(true);
    expect(areFor(kept('a=1; Domain=example.com'), 'badexample.com')).toBe(false);
    expect(areFor([...kept('a=1'), ...kept('b=1; Domain=example.com')], 'example.com')).toBe(false);
  });

  it('a Domain that the host isn’t under, or has no dot, leaves it out', () => {
    expect(kept('a=1; Domain=other.example.net')).toEqual([]);
    expect(kept('a=1; Domain=com')).toEqual([]);
    expect(kept('a=1; Domain=example.com', 'http://127.0.0.1/')).toEqual([]);
    expect(kept('a=1; Domain=localhost', 'http://localhost:8080/')).toHaveLength(1);
  });
});

it('a value goes back in the bytes it came in', () => {
  const cookies = cookiesAfter(
    [],
    [{ value: 'a=\xe9', isLatin1: true, address: SITE }, from('b=é')]
  );
  expect([...cookieBytes(cookies)]).toEqual([97, 61, 0xe9, 59, 32, 98, 61, 0xc3, 0xa9]);
});
