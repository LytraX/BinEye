/**
 * `URL` for the program's engine, which has none: what a Report's links and a Request need of it, an
 * http, https or mailto address parsed and written as the URL Standard writes it. A host of other letters than
 * ASCII, which a browser writes in Punycode, isn't taken: the link stays text
 */

const SCHEME = /^([a-z][a-z\d+.-]*):/i;
const DEFAULT_PORT: Record<string, string> = { 'http:': '80', 'https:': '443' };
// The URL Standard's percent-encode sets: C0 controls and these, by part
const PATH = new Set([' ', '"', '#', '<', '>', '?', '`', '{', '}']);
const QUERY = new Set([' ', '"', '#', '<', '>']);
const FRAGMENT = new Set([' ', '"', '<', '>', '`']);
const OPAQUE = new Set<string>();

const utf8 = (char: string) =>
  [...new TextEncoder().encode(char)].map(b => `%${b.toString(16).toUpperCase().padStart(2, '0')}`);

function encoded(text: string, set: ReadonlySet<string>): string {
  let out = '';
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    out += code < 0x20 || code > 0x7e || set.has(char) ? utf8(char).join('') : char;
  }
  return out;
}

/** `.` and `..` segments resolved, as the standard does */
function pathOf(path: string): string {
  const out: string[] = [];
  const parts = path.split('/').slice(1);
  parts.forEach((part, i) => {
    const last = i === parts.length - 1;
    if (part === '..' || part.toLowerCase() === '%2e%2e') {
      out.pop();
      if (last) out.push('');
    } else if (part === '.' || part.toLowerCase() === '%2e') {
      if (last) out.push('');
    } else out.push(part);
  });
  return `/${out.join('/')}`;
}

/** A path, then its query and its fragment, each encoded by its own set */
function afterPath(text: string, pathSet: ReadonlySet<string>, hierarchical = false): string {
  const hash = text.indexOf('#');
  const fragment = hash < 0 ? null : text.slice(hash + 1);
  const before = hash < 0 ? text : text.slice(0, hash);
  const mark = before.indexOf('?');
  const query = mark < 0 ? null : before.slice(mark + 1);
  const path = mark < 0 ? before : before.slice(0, mark);
  return (
    (hierarchical
      ? encoded(pathOf(path.replace(/\\/g, '/') || '/'), pathSet)
      : encoded(path, pathSet)) +
    (query === null ? '' : `?${encoded(query, QUERY)}`) +
    (fragment === null ? '' : `#${encoded(fragment, FRAGMENT)}`)
  );
}

export class HostURL {
  readonly protocol: string;
  readonly href: string;
  readonly host: string = '';

  static canParse(input: string): boolean {
    try {
      new HostURL(input);
      return true;
    } catch {
      return false;
    }
  }

  constructor(input: string) {
    // Leading and trailing C0 controls and spaces go, as do tabs and line breaks anywhere
    const text = input.replace(/^[\0- ]+|[\0- ]+$/g, '').replace(/[\t\n\r]/g, '');
    const scheme = SCHEME.exec(text);
    if (!scheme) throw new TypeError('Invalid URL');
    this.protocol = `${scheme[1].toLowerCase()}:`;
    const rest = text.slice(scheme[0].length);
    if (!(this.protocol in DEFAULT_PORT)) {
      this.href = this.protocol + afterPath(rest, OPAQUE);
      return;
    }
    const after = rest.replace(/^[/\\]*/, '');
    const end = after.search(/[/\\?#]/);
    const authority = end < 0 ? after : after.slice(0, end);
    const tail = end < 0 ? '' : after.slice(end);
    const at = authority.lastIndexOf('@');
    const userInfo = at < 0 ? '' : authority.slice(0, at);
    const hostPort = at < 0 ? authority : authority.slice(at + 1);
    const port = /:(\d*)$/.exec(hostPort);
    const host = (port ? hostPort.slice(0, port.index) : hostPort).toLowerCase();
    if (!host || !/^(?:[\w.~!$&'()*+,;=-]|%[\da-f]{2})+$|^\[[\da-f:.]+\]$/.test(host))
      throw new TypeError('Invalid URL');
    const number = port?.[1] ? String(Number(port[1])) : '';
    if (number && Number(number) > 65535) throw new TypeError('Invalid URL');
    const shownPort = number && number !== DEFAULT_PORT[this.protocol] ? `:${number}` : '';
    const user = userInfo ? `${encoded(userInfo, PATH)}@` : '';
    this.host = host + shownPort;
    this.href = `${this.protocol}//${user}${this.host}${afterPath(tail, PATH, true)}`;
  }
}

/** A signal that is never aborted: the program runs one request at a time, to its end */
export const NEVER_ABORTED = {
  aborted: false,
  reason: undefined,
  throwIfAborted: () => undefined,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
} as unknown as AbortSignal;
