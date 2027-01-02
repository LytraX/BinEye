/**
 * The request headers that are offered as one is typed, and the usual values of some. The names are
 * of the IANA registry of HTTP field names, the values of RFC 9110 (content negotiation, sections
 * 8.4 and 12.5), RFC 9111 (5.2.1, `Cache-Control`) and RFC 7240 (`Prefer`). What BinEye writes itself
 * isn't here: `Connection`, `Content-Length` and `Transfer-Encoding`.
 */
const TYPES = [
  'application/json',
  'application/xml',
  'application/x-www-form-urlencoded',
  'application/octet-stream',
  'text/plain; charset=utf-8',
  'text/html; charset=utf-8',
  'text/csv; charset=utf-8',
];

const HEADERS: Readonly<Record<string, readonly string[]>> = {
  Accept: ['*/*', 'application/json', 'application/xml', 'text/html', 'text/plain', 'image/*'],
  'Accept-Encoding': ['gzip', 'gzip, deflate', 'gzip, deflate, br', 'identity'],
  'Accept-Language': ['en', 'en-US, en;q=0.9', '*'],
  Authorization: [],
  'Cache-Control': ['no-cache', 'no-store', 'max-age=0', 'no-transform', 'only-if-cached'],
  // The usual one before the others that begin as it does
  'Content-Type': TYPES,
  'Content-Disposition': [],
  'Content-Encoding': ['gzip', 'deflate', 'br'],
  'Content-Language': ['en'],
  Cookie: [],
  Date: [],
  Forwarded: [],
  From: [],
  Host: [],
  'If-Match': ['*'],
  'If-Modified-Since': [],
  'If-None-Match': ['*'],
  'If-Range': [],
  'If-Unmodified-Since': [],
  Origin: [],
  Prefer: ['return=minimal', 'return=representation', 'respond-async'],
  Range: ['bytes=0-1023'],
  Referer: [],
  'User-Agent': [],
};

const NAMES = Object.keys(HEADERS);

/** Those that begin with what is typed, then those that have it in them; all without a text */
function matching(all: readonly string[], typed: string): string[] {
  const part = typed.trim().toLowerCase();
  const at = (text: string) => text.toLowerCase().indexOf(part);
  const found = all.filter(text => at(text) >= 0);
  return [...found.filter(text => at(text) === 0), ...found.filter(text => at(text) > 0)];
}

export const headerNames = (typed = ''): string[] => matching(NAMES, typed);

/** The usual values of a header; none for one that isn't known */
export function headerValues(name: string, typed = ''): string[] {
  const known = NAMES.find(one => one.toLowerCase() === name.trim().toLowerCase());
  return known ? matching(HEADERS[known], typed) : [];
}
