/** The Request node: its fields, its ports, and the texts that its `{{name}}` are read from */
import { cookieNames } from '../reply-cookies';
import { keptSlotNames } from './text-slots';
import { editedRows, type AddressParts, type RowEdit } from './request-address';
import { requestSlotNames } from './request-slots';
import { templatePortId, templateSlotOf } from './template';
import { replyPartId } from './hidden-ids';
import { FILE_OUT, type BmEdge, type RequestNode } from './sheet';

export const REQUEST_METHODS = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
] as const;

export const SIGN_INS = ['none', 'bearer', 'basic', 'key'] as const;
export type SignInKind = (typeof SIGN_INS)[number];

/** What is typed for one kind stays while another is chosen */
export interface SignIn {
  kind: SignInKind;
  token: string;
  user: string;
  password: string;
  /** The header that an API key goes in */
  header: string;
  key: string;
}

export const BODY_KINDS = ['none', 'text', 'form', 'bytes'] as const;
export type BodyKind = (typeof BODY_KINDS)[number];

/** The kinds of text a body is offered as, and the `Content-Type` of each */
export const BODY_TEXTS = {
  json: 'application/json',
  xml: 'application/xml',
  html: 'text/html; charset=utf-8',
  text: 'text/plain; charset=utf-8',
} as const;
export type BodyText = keyof typeof BODY_TEXTS;

/** A header or a form field. One switched off stays in the table and isn't sent */
export interface RequestRow {
  name: string;
  value: string;
  off?: true;
}

export interface RequestBody {
  kind: BodyKind;
  text: string;
  textAs: BodyText;
  form: readonly RequestRow[];
}

export interface RequestOptions {
  follow: boolean;
  /** For all of it, in seconds */
  limit: number;
  /** The largest reply that is taken, in MiB */
  largest: number;
  /** Whether the document keeps the reply */
  save: boolean;
  /** Sent after those in front of it, by the same press; absent when only its own Send sends it */
  after?: true;
}
export const LIMIT_SECONDS = { min: 1, max: 3600 } as const;
export const LARGEST_MIB = { min: 1, max: 256 } as const;

export interface RequestFields extends AddressParts {
  method: string;
  signIn: SignIn;
  headers: readonly RequestRow[];
  body: RequestBody;
  options: RequestOptions;
}

export const newRequest = (): RequestFields => ({
  method: 'GET',
  address: '',
  parked: [],
  signIn: { kind: 'none', token: '', user: '', password: '', header: 'X-API-Key', key: '' },
  headers: [],
  body: { kind: 'none', text: '', textAs: 'json', form: [] },
  options: { follow: false, limit: 60, largest: 16, save: true },
});

/** The ports that take the whole of something, beside one for each `{{name}}` */
export const REQUEST_INPUTS = [
  'address',
  'parameters',
  'headers',
  'cookies',
  'fields',
  'body',
] as const;
export type RequestInput = (typeof REQUEST_INPUTS)[number];
/** The reply's parts that are ports of their own, beside its body (`FILE_OUT`) */
export const REPLY_PARTS = [
  'status',
  'replyHeaders',
  'replyCookies',
  'reply',
  'raw',
  'redirects',
] as const;
export type ReplyPart = (typeof REPLY_PARTS)[number];
/** Whether it sends something, by whatever protocol */
export const isRequestNode = (node: { kind: string } | undefined): node is RequestNode =>
  node?.kind === 'request.http';

/** The outputs that bring a reply's cookies, which are secrets too */
export const hasCookies = (port: string): boolean =>
  port === 'replyCookies' || port === 'raw' || port === 'redirects';
const isReplyPart = (port: string): port is ReplyPart =>
  (REPLY_PARTS as readonly string[]).includes(port);

/** The fields of a sign-in that are sent, as they are asked for */
export const signInFields = {
  none: [],
  bearer: ['token'],
  basic: ['user', 'password'],
  key: ['header', 'key'],
} as const satisfies Record<SignInKind, readonly Exclude<keyof SignIn, 'kind'>[]>;

/** Whether the node has a row for an output: for the redirects where there can be some, or a wire */
export const showsOutput = (
  port: string,
  { options }: Pick<RequestFields, 'options'>,
  isWired: (port: string) => boolean
): boolean => port !== 'redirects' || options.follow || isWired(port);

/** Where an output's value is in the engine: the body's on the node itself, as a file's is */
export const replyEnd = (node: string, port: string): { node: string; port: string } => ({
  node: isReplyPart(port) ? replyPartId(node, port) : node,
  port: FILE_OUT,
});

/** The texts that are sent; `withOff`: those of the rows that are switched off too */
function requestTexts(
  { address, parked, signIn, headers, body }: RequestFields,
  withOff: boolean
): string[] {
  const rowTexts = (rows: readonly RequestRow[]) =>
    rows.filter(row => withOff || !row.off).flatMap(({ name, value }) => [name, value]);
  return [
    address,
    ...(withOff ? parked.map(({ text }) => text) : []),
    ...signInFields[signIn.kind].map(field => signIn[field]),
    ...rowTexts(headers),
    ...(body.kind === 'text' ? [body.text] : []),
    ...(body.kind === 'form' ? rowTexts(body.form) : []),
  ];
}

/** Its `{{name}}`, each a port: a row switched off keeps its own, and the wire in it */
export const requestNames = (fields: RequestFields): string[] =>
  requestSlotNames(requestTexts(fields, true));
/** Those that it can't be sent without */
export const sentNames = (fields: RequestFields): string[] =>
  requestSlotNames(requestTexts(fields, false));

/** The names in its `Cookie` rows, which come before those a wire brings; null without such a row */
export function typedCookies({ headers }: Pick<RequestFields, 'headers'>): string[] | null {
  const rows = headers.filter(({ name, off }) => !off && name.toLowerCase() === 'cookie');
  return rows.length ? cookieNames(rows.map(({ value }) => value)) : null;
}

/** The rows of a header or form table with one change */
export const editRows = (rows: readonly RequestRow[], edit: RowEdit): RequestRow[] =>
  editedRows<RequestRow>(rows, edit, (row, { name, value, off }) => {
    const isOff = off ?? row?.off ?? false;
    return {
      name: name ?? row?.name ?? '',
      value: value ?? row?.value ?? '',
      ...(isOff ? { off: true } : {}),
    };
  });

/** How many wires the last edit of a Request took away, by its node as that edit left it */
export const requestRemovedWires = new WeakMap<RequestNode, number>();

/**
 * The fields changed, and the wires with them: a slot renamed where it stands keeps its wire under
 * the new name, and one that is no longer there loses it
 */
export function changedRequest(
  node: RequestNode,
  change: Partial<RequestFields>,
  edges: BmEdge[]
): { node: RequestNode; edges: BmEdge[]; removed: number } {
  const next = { ...node, ...change };
  const before = requestNames(node);
  const after = requestNames(next);
  const kept = new Map<string, string>();
  for (const [name, from] of keptSlotNames(before, after, true)) kept.set(from, name);
  let removed = 0;
  let moved = false;
  const wires = edges.flatMap(edge => {
    const slot = edge.to.node === node.id ? templateSlotOf(edge.to.port) : null;
    if (slot === null) return [edge];
    const name = kept.get(slot);
    if (name === undefined) {
      removed++;
      return [];
    }
    if (name === slot) return [edge];
    moved = true;
    return [{ ...edge, to: { ...edge.to, port: templatePortId(name) } }];
  });
  return { node: next, edges: removed || moved ? wires : edges, removed };
}

/** The fields with each of their texts, sent or not, as `change` gives it */
export function withTexts<F extends RequestFields>(fields: F, change: (text: string) => string): F {
  const rows = (given: readonly RequestRow[]) =>
    given.map(row => ({ ...row, name: change(row.name), value: change(row.value) }));
  const { signIn, body } = fields;
  return {
    ...fields,
    address: change(fields.address),
    parked: fields.parked.map(one => ({ ...one, text: change(one.text) })),
    signIn: {
      ...signIn,
      token: change(signIn.token),
      user: change(signIn.user),
      password: change(signIn.password),
      header: change(signIn.header),
      key: change(signIn.key),
    },
    headers: rows(fields.headers),
    body: { ...body, text: change(body.text), form: rows(body.form) },
  };
}
