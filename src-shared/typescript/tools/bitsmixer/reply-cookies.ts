/**
 * The cookies of a reply for the next request: a `Set-Cookie` is read as a browser reads it
 * (RFC 6265, 5.2), and as the host reads one for a redirect. One of a name that is there replaces
 * it, whatever its path: the wire says where they go.
 */
import type { ReplyCookie } from '../../format/bitsmixer/request';

export interface KeptCookie {
  name: string;
  value: string;
  /** The bytes of both are these letters, as Latin-1 */
  isLatin1?: true;
  /** Where it's from. With `isWide` it's for all hosts under this one too */
  host: string;
  isWide?: true;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A cookie's date, in milliseconds since 1970 (RFC 6265, 5.1.1); null when it isn't one */
export function cookieDate(text: string): number | null {
  let time: number[] | undefined;
  let day: number | undefined;
  let month: number | undefined;
  let year: number | undefined;
  for (const token of text.split(/[\t -/;-@[-`{-~]+/)) {
    const clock = /^(\d{1,2}):(\d{1,2}):(\d{1,2})(?!\d)/.exec(token);
    const [, two] = /^(\d{1,2})(?!\d)/.exec(token) ?? [];
    const [, four] = /^(\d{2,4})(?!\d)/.exec(token) ?? [];
    const named = MONTHS.indexOf(token.slice(0, 3).toLowerCase());
    if (!time && clock) time = clock.slice(1).map(Number);
    else if (day === undefined && two) day = Number(two);
    else if (month === undefined && named >= 0) month = named;
    else if (year === undefined && four) year = Number(four);
  }
  if (!time || day === undefined || month === undefined || year === undefined) return null;
  if (year < 70) year += 2000;
  else if (year < 100) year += 1900;
  const [hours, minutes, seconds] = time;
  const at = Date.UTC(year, month, day, hours, minutes, seconds);
  const isDay = new Date(Date.UTC(year, month, day)).getUTCDate() === day;
  return isDay && day && year >= 1601 && hours < 24 && minutes < 60 && seconds < 60 ? at : null;
}

const SPACES = /^[ \t]+|[ \t]+$/g;
const trimmed = (text: string): string => text.replace(SPACES, '');

function pairOf(text: string): [name: string, value: string] {
  const mark = text.indexOf('=');
  if (mark < 0) return [trimmed(text), ''];
  return [trimmed(text.slice(0, mark)), trimmed(text.slice(mark + 1))];
}

const isNumbers = (host: string): boolean => /^[\d.]+$|:/.test(host);

/** Whether `host` is the domain or under it (RFC 6265, 5.1.3) */
const isUnder = (host: string, domain: string): boolean =>
  host === domain || (host.endsWith(`.${domain}`) && !isNumbers(host));

/** `isOver`: it takes the one of its name away. Null for one that a browser doesn't take */
export function readSetCookie(
  { value: text, isLatin1, address }: ReplyCookie,
  now: number
): { cookie: KeptCookie; isOver: boolean } | null {
  const [pair, ...attributes] = text.split(';');
  const [name, value] = pairOf(pair);
  // eslint-disable-next-line no-control-regex
  if (!pair.includes('=') || !name || /[\x00-\x1f\x7f]/.test(pair)) return null;
  const from = new URL(address).hostname;
  let ofAge: boolean | undefined;
  let ofDay = false;
  let domain = '';
  for (const attribute of attributes) {
    const [what, its] = pairOf(attribute);
    const key = what.toLowerCase();
    if (key === 'max-age' && /^-?\d+$/.test(its)) ofAge = Number(its) <= 0;
    if (key === 'expires') {
      const at = cookieDate(its);
      ofDay = at !== null && at <= now;
    }
    if (key === 'domain') domain = its.toLowerCase().replace(/^\./, '');
  }
  // One without a dot would be all of `com`
  const isWide = domain.includes('.') && !isNumbers(domain);
  if (domain && domain !== from && !(isWide && isUnder(from, domain))) return null;
  const cookie: KeptCookie = {
    ...{ name, value, host: isWide ? domain : from },
    ...(isLatin1 && { isLatin1 }),
    ...(isWide && { isWide }),
  };
  return { cookie, isOver: ofAge ?? ofDay };
}

/** What a request has for the next one: the cookies it came with, and what its reply changed */
export function cookiesAfter(
  came: readonly KeptCookie[],
  set: readonly ReplyCookie[] = [],
  now = Date.now()
): KeptCookie[] {
  const all = new Map(came.map(cookie => [cookie.name, cookie]));
  for (const one of set) {
    const read = readSetCookie(one, now);
    if (!read) continue;
    all.delete(read.cookie.name);
    if (!read.isOver) all.set(read.cookie.name, read.cookie);
  }
  return [...all.values()];
}

/** Whether a browser would send each of them to this host */
export const areFor = (cookies: readonly KeptCookie[], host: string): boolean =>
  cookies.every(({ host: its, isWide }) => (isWide ? isUnder(host, its) : host === its));

const pairText = ({ name, value }: Pick<KeptCookie, 'name' | 'value'>): string =>
  name ? `${name}=${value}` : value;

const latin1 = (text: string): Uint8Array => Uint8Array.from(text, c => c.charCodeAt(0));

/** As the `Cookie` header has them, each in the bytes it came in */
export function cookieBytes(cookies: readonly KeptCookie[]): Uint8Array {
  const utf8 = new TextEncoder();
  const parts = cookies.map(({ isLatin1, ...cookie }, at) => {
    const text = (at ? '; ' : '') + pairText(cookie);
    return isLatin1 ? latin1(text) : utf8.encode(text);
  });
  return Uint8Array.from(parts.flatMap(part => [...part]));
}

/** A `Cookie` header's text, for the server it's sent to: nothing says where they are from */
export const readCookieText = (text: string, host: string): KeptCookie[] =>
  text
    .split(';')
    .filter(part => trimmed(part))
    .map(part => {
      const [name, value] = part.includes('=') ? pairOf(part) : ['', trimmed(part)];
      return { name, value, host };
    });

/** The names in the texts of a `Cookie` header */
export const cookieNames = (texts: readonly string[]): string[] =>
  texts.flatMap(text => readCookieText(text, '').flatMap(({ name }) => (name ? [name] : [])));
