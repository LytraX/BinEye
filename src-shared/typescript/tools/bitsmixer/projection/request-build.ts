/**
 * A Request's fields as what its host is asked to send (`HttpRequest`). What is wired in is named,
 * and the host reads it from the engine; each is written as its place wants it: percent-encoded in
 * the address, escaped in a string of JSON.
 */
import { clamp } from '../../../domain/twin-places';
import type { PortRef } from '../../../format/words';
import type { HttpRequest, RequestHeader, RequestPiece } from '../requests';
import { OTHER_COOKIES, requestTextId } from './hidden-ids';
import {
  BODY_TEXTS,
  REQUEST_INPUTS,
  LARGEST_MIB,
  LIMIT_SECONDS,
  sentNames,
  typedCookies,
  type BodyText,
  type RequestFields,
  type RequestRow,
  type SignIn,
} from './request';
import { requestSlots } from './request-slots';
import { FILE_OUT, type RequestNode } from './sheet';
import { templatePortId } from './template';

/** The ports that take a whole table, as names and values */
export type RowsPort = 'parameters' | 'headers' | 'cookies' | 'fields';
export type WiredRows = readonly (readonly [name: string, value: string])[];

export interface RequestWires {
  /** What is wired into a port has a value */
  has: (port: string) => boolean;
  isWired: (port: string) => boolean;
  /** The body's place in the engine */
  body: PortRef | null;
  rows: Partial<Record<RowsPort, WiredRows>>;
  /** The text wired into Cookies has none */
  hasNoCookies?: boolean;
}

/** What is still missing: a slot's or an input's port, or the address */
export type RequestLack =
  | { kind: 'address' }
  | { kind: 'body' }
  | { kind: 'slot'; name: string }
  | { kind: 'port'; port: string };

export function requestLack(
  fields: RequestFields,
  { has, isWired }: Pick<RequestWires, 'has' | 'isWired'>
): RequestLack | null {
  if (!isWired('address') && !fields.address.trim()) return { kind: 'address' };
  const typed = isWired('address') ? { ...fields, address: '' } : fields;
  const sent = isWired('body') ? { ...typed, body: { ...fields.body, text: '', form: [] } } : typed;
  const name = sentNames(sent).find(slot => !has(templatePortId(slot)));
  if (name !== undefined) return { kind: 'slot', name };
  const port = REQUEST_INPUTS.find(id => isWired(id) && !has(id));
  if (port) return { kind: 'port', port };
  return fields.body.kind === 'bytes' && !isWired('body') ? { kind: 'body' } : null;
}

type Written = Extract<RequestPiece, { as: string }>['as'];

/** A text with its slots; `as` says how the one after `before` is written, null for as it is */
function pieces(
  node: string,
  text: string,
  as: (before: string) => Written | null = () => null
): RequestPiece[] {
  const out: RequestPiece[] = [];
  let at = 0;
  for (const { name, start, end } of requestSlots(text)) {
    if (start > at) out.push({ text: text.slice(at, start) });
    const wired = { node: requestTextId(node, templatePortId(name)), port: FILE_OUT };
    const how = as(text.slice(0, start));
    out.push(how ? { as: how, of: [wired] } : wired);
    at = end;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

const NOT_ASCII = /[^\x21-\x7e]+/g;

/** What an address may have as it is stays; its host in its `xn--` form */
function asciiAddress(text: string): string {
  const [, scheme = '', host = '', rest = text] =
    /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)(.*)$/is.exec(text) ?? [];
  const isPlain = !/[^\x21-\x7e]/.test(host);
  const ascii = isPlain || !URL.canParse(`http://${host}`) ? host : new URL(`http://${host}`).host;
  return scheme + ascii + rest.replace(NOT_ASCII, encodeURIComponent);
}

/** Before the path a value is a piece of the address itself: `{{server}}/items`, `{{scheme}}://{{server}}/items` */
const inAddress = (before: string): Written | null =>
  before === '' || /^[^:/?#]+:\/\/[^/?#]*$/.test(before) ? null : 'percent';

/** Between two quotes of a JSON text */
function isInString(before: string): boolean {
  let isIn = false;
  for (let at = 0; at < before.length; at++) {
    if (before[at] === '\\' && isIn) at++;
    else if (before[at] === '"') isIn = !isIn;
  }
  return isIn;
}

const inText: Record<BodyText, (before: string) => Written | null> = {
  json: before => (isInString(before) ? 'json' : null),
  xml: () => 'xml',
  html: () => 'xml',
  text: () => null,
};

/** The header that a sign-in goes in; null for none */
export function signInHeader({ kind, header }: SignIn): string | null {
  if (kind === 'none') return null;
  return kind === 'key' ? header : 'Authorization';
}

function signInValue(node: string, { kind, token, user, password, key }: SignIn): RequestPiece[] {
  if (kind === 'key') return pieces(node, key);
  if (kind === 'bearer') return [{ text: 'Bearer ' }, ...pieces(node, token)];
  const pair = [...pieces(node, user), { text: ':' }, ...pieces(node, password)];
  return [{ text: 'Basic ' }, { as: 'base64', of: pair }];
}

/** A row with no name isn't a header, a parameter or a field yet */
const sentRows = (rows: readonly RequestRow[]) => rows.filter(({ name, off }) => !off && name);
const sameName = (name: string) => (header: RequestHeader) =>
  header.name.toLowerCase() === name.toLowerCase();

const FORM_TYPE = 'application/x-www-form-urlencoded';

function addressOf(node: RequestNode, { isWired, rows }: RequestWires): RequestPiece[] {
  const more = (rows.parameters ?? [])
    .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`)
    .join('&');
  if (isWired('address')) {
    const address = { node: requestTextId(node.id, 'address'), port: FILE_OUT };
    return more ? [address, { text: `?${more}` }] : [address];
  }
  const [typed] = withScheme(node.address).split('#', 1);
  const text = more ? `${typed}${typed.includes('?') ? '&' : '?'}${more}` : typed;
  return pieces(node.id, text, inAddress).map(piece =>
    'text' in piece ? { text: asciiAddress(piece.text) } : piece
  );
}

function bodyOf(
  { id, body: { kind, text, textAs, form } }: RequestNode,
  { body, rows }: RequestWires
): { body?: RequestPiece[]; type?: string } {
  if (body) return { body: [body] };
  if (kind === 'text') return { body: pieces(id, text, inText[textAs]), type: BODY_TEXTS[textAs] };
  if (kind !== 'form' && !rows.fields) return {};
  const typed = kind === 'form' ? sentRows(form) : [];
  const field = (name: RequestPiece[], value: RequestPiece[]): RequestPiece[] => [
    { as: 'form', of: name },
    { text: '=' },
    { as: 'form', of: value },
  ];
  const fields = [
    ...typed.map(row => field(pieces(id, row.name), pieces(id, row.value))),
    ...(rows.fields ?? []).map(([name, value]) => field([{ text: name }], [{ text: value }])),
  ];
  return {
    body: fields.flatMap((one, at) => (at ? [{ text: '&' }, ...one] : one)),
    type: FORM_TYPE,
  };
}

/** The `Cookie` header with what is wired into Cookies: one typed in a row comes before it */
function withCookies(
  node: RequestNode,
  headers: readonly RequestHeader[],
  { isWired, rows, hasNoCookies }: RequestWires
): readonly RequestHeader[] {
  if (!isWired('cookies')) return headers;
  const names = typedCookies(node);
  const header = headers.find(sameName('Cookie'));
  const text = (value: string): RequestPiece[] => (value ? [{ text: value }] : []);
  let wired: RequestPiece[];
  if (rows.cookies) {
    const others = rows.cookies.filter(([name]) => !names?.includes(name));
    const pairs = others.map(([name, value]) => `${name}=${value}`).join('; ');
    wired = text(pairs && header ? `; ${pairs}` : pairs);
  } else if (hasNoCookies) wired = [];
  else {
    const port = names ? OTHER_COOKIES : 'cookies';
    wired = [{ node: requestTextId(node.id, port), port: FILE_OUT }];
    if (header && !names) wired.unshift({ text: '; ' });
  }
  if (!wired.length) return headers;
  if (!header) return [...headers, { name: 'Cookie', value: wired }];
  return headers.map(one => (one === header ? { ...one, value: [...one.value, ...wired] } : one));
}

export function builtRequest(node: RequestNode, wires: RequestWires): HttpRequest {
  const { id, method, signIn, headers: typed, options } = node;
  const given: RequestHeader[] = [
    ...sentRows(typed).map(({ name, value }) => ({ name, value: pieces(id, value) })),
    ...(wires.rows.headers ?? []).map(([name, value]) => ({ name, value: [{ text: value }] })),
  ];
  const headers = withCookies(node, given, wires);
  const { body, type } = bodyOf(node, wires);
  const first: RequestHeader[] = [];
  const name = signInHeader(signIn);
  // What the user writes in Headers is sent in the place of BinEye's own
  if (name && !headers.some(sameName(name))) first.push({ name, value: signInValue(id, signIn) });
  if (type && !headers.some(sameName('Content-Type')))
    first.push({ name: 'Content-Type', value: [{ text: type }] });
  return {
    version: 1,
    method,
    address: addressOf(node, wires),
    headers: [...first, ...headers],
    ...(body && { body }),
    options: {
      isFollowing: options.follow,
      timeoutMs: clamp(options.limit, LIMIT_SECONDS.min, LIMIT_SECONDS.max) * 1000,
      replyLimit: clamp(options.largest, LARGEST_MIB.min, LARGEST_MIB.max) * 1024 * 1024,
    },
  };
}

/** Whether what is typed goes to another computer without encryption */
export function isPlainAddress(address: string): boolean {
  const [, host] = /^http:\/\/(\[[^\]]*\]|[^/?#:]*)/i.exec(withScheme(address)) ?? [];
  return !!host && !/^(localhost|127(\.\d+){3}|\[::1\]|.*\.localhost)$/i.test(host);
}

/** `example.com/items`, typed without a scheme, as a browser reads it; any other text as it is */
export function withScheme(address: string): string {
  const text = address.trim();
  if (/^(localhost|127\.0\.0\.1)(:(\d+|\{\{[^{}]+\}\}))?([/?#]|$)/i.test(text))
    return `http://${text}`;
  return /^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+(:(\d+|\{\{[^{}]+\}\}))?([/?#]|$)/u.test(text)
    ? `https://${text}`
    : text;
}
