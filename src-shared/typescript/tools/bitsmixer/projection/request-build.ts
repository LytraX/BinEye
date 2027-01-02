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
  /**
   * The text of what is wired into a port, for one that the address can have as if it was typed: a
   * variable's. The host then sees which server it is, and asks for that one
   */
  textOf?: (port: string) => string | undefined;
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

/** A piece of the address: text as it's typed, or the port whose value stands there */
type AddressPart = { text: string } | { port: string; word: string };

const wordOf = (part: AddressPart): string => ('text' in part ? part.text : part.word);
const joined = (parts: readonly AddressPart[]): string => parts.map(wordOf).join('');

/** Texts beside each other are one, as a typed one is: an `xn--` form is of the whole host */
function addPart(parts: AddressPart[], part: AddressPart): void {
  const last = parts.at(-1);
  if ('text' in part && last && 'text' in last)
    parts.splice(-1, 1, { text: last.text + part.text });
  else parts.push(part);
}

/** Whether what comes after `before` still says which server it is */
const isInServer = (before: string): boolean =>
  /^(?:[a-z][a-z0-9+.-]*:\/\/)?[^/?#\\]*$/i.test(before);

/** The address in its parts, and the ports whose texts stand in it as if they were typed */
export function addressParts(
  { address }: Pick<RequestFields, 'address'>,
  { isWired, textOf = () => undefined }: Pick<RequestWires, 'isWired' | 'textOf'>
): { parts: AddressPart[]; given: string[] } {
  const typed: AddressPart[] = [];
  if (isWired('address')) typed.push({ port: 'address', word: '{{}}' });
  else {
    const text = address.trim();
    let at = 0;
    for (const { name, start, end } of requestSlots(text)) {
      if (start > at) typed.push({ text: text.slice(at, start) });
      typed.push({ port: templatePortId(name), word: text.slice(start, end) });
      at = end;
    }
    if (at < text.length) typed.push({ text: text.slice(at) });
  }
  const parts: AddressPart[] = [];
  const given: string[] = [];
  for (const part of typed) {
    const text = 'port' in part && isInServer(joined(parts)) ? textOf(part.port) : undefined;
    if ('port' in part && text !== undefined) given.push(part.port);
    addPart(parts, text === undefined ? part : { text: text.trim() });
  }
  return { parts, given };
}

/** The address as it is sent, with the texts there are in their places; null when there are none */
export function filledAddress(
  fields: Pick<RequestFields, 'address'>,
  { isWired, textOf = () => undefined }: Pick<RequestWires, 'isWired' | 'textOf'>
): string | null {
  const { parts, given } = addressParts(fields, { isWired, textOf });
  let isFilled = given.length > 0;
  let filled = '';
  for (const part of parts) {
    const text = 'port' in part ? textOf(part.port) : undefined;
    if (text === undefined) filled += wordOf(part);
    else {
      isFilled = true;
      filled += inAddress(filled) ? encodeURIComponent(text) : text;
    }
  }
  return isFilled ? withScheme(filled) : null;
}

/** The port whose value says which server it is, when it's no text that stands in the address */
export function portInServer(
  fields: Pick<RequestFields, 'address'>,
  wires: Pick<RequestWires, 'isWired' | 'textOf'>
): string | null {
  const { parts } = addressParts(fields, wires);
  const at = parts.findIndex(part => 'port' in part);
  const part = parts[at];
  return part && 'port' in part && isInServer(joined(parts.slice(0, at))) ? part.port : null;
}

function addressOf(node: RequestNode, wires: RequestWires): RequestPiece[] {
  const more = (wires.rows.parameters ?? [])
    .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`)
    .join('&');
  const { parts } = addressParts(node, wires);
  const [only] = parts;
  if (only && 'port' in only && only.port === 'address') {
    const address = { node: requestTextId(node.id, 'address'), port: FILE_OUT };
    return more ? [address, { text: `?${more}` }] : [address];
  }
  const text = joined(parts);
  const scheme = withScheme(text).slice(0, -text.length);
  const sent: AddressPart[] = scheme ? [{ text: scheme }] : [];
  for (const part of parts) {
    const [before, ...after] = 'text' in part ? part.text.split('#') : [];
    if ('port' in part) addPart(sent, part);
    else if (before) addPart(sent, { text: before });
    if (after.length) break;
  }
  if (more) addPart(sent, { text: `${joined(sent).includes('?') ? '&' : '?'}${more}` });
  return sent.map((part, at) => {
    if ('text' in part) return { text: asciiAddress(part.text) };
    const wired = { node: requestTextId(node.id, part.port), port: FILE_OUT };
    const as = inAddress(joined(sent.slice(0, at)));
    return as ? { as, of: [wired] } : wired;
  });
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
