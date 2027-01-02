/** What is wired into a Request, as sending it needs to know */
import { useMemo } from 'react';
import type { PortRef } from '@shared/domain/edges';
import { BmError, isRetryable } from '@shared/tools/bitsmixer/client/errors';
import { errorKind } from '@shared/tools/bitsmixer/ops';
import {
  recordJsonId,
  replyOwner,
  requestTextId,
} from '@shared/tools/bitsmixer/projection/hidden-ids';
import {
  portInServer,
  requestLack,
  type RequestLack,
  type RequestWires,
  type RowsPort,
  type WiredRows,
} from '@shared/tools/bitsmixer/projection/request-build';
import { requestGoal } from '@shared/tools/bitsmixer/projection/request-own';
import { templateSlotOf } from '@shared/tools/bitsmixer/projection/template';
import { variableInto, withNames } from '@shared/tools/bitsmixer/projection/variables';
import { FILE_OUT, type BmSheet, type RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import { hasRequests } from '@shared/tools/bitsmixer/requests';
import { readCookieText, type KeptCookie } from '@shared/tools/bitsmixer/reply-cookies';
import { wiredSource } from '@shared/tools/bitsmixer/edit/wires';
import { isPlainObject } from '@shared/utils/object';
import { wireSource } from '@/bitsmixer/engine/graph-glue';
import { coversInto, type CoveredSheet } from '@/bitsmixer/features/secrets/covers';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { isOwnText } from '@/bitsmixer/stores/own-requests';
import { factsOf, type Lack } from '@/bitsmixer/stores/replies';
import { secretOf, useSecrets } from '@/bitsmixer/stores/secrets';
import { currentSheet, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { readOnTab } from './read-output';

const ROWS_PORTS: readonly RowsPort[] = ['parameters', 'headers', 'cookies', 'fields'];

/** Cookies takes a text too */
const isRecordAt = (sheet: BmSheet, node: string, port: RowsPort): boolean =>
  wiredSource(sheet, { node, port })?.type === 'record';

/** Whether what is wired into a port has a value; a covered one has */
function hasValue(sheet: BmSheet, node: string, port: string): boolean {
  // No engine has to say it first
  const variable = variableInto(sheet, { node, port });
  if (variable) return variable.secret === undefined || !!secretOf(variable.secret);
  const source = wiredSource(sheet, { node, port });
  const result = source && useEngineStore.getState().resultOf(source.resultId);
  return !!result && (!result.error || errorKind(result.error.key) === 'covered');
}

const isWiredIn = (sheet: BmSheet, node: string) => (port: string) =>
  sheet.edges.some(e => e.to.node === node && e.to.port === port);

/** `sheet`: with the names that its texts take (`withNames`) */
function lackIn(
  sheet: BmSheet,
  node: RequestNode,
  has: (port: string) => boolean,
  of?: CoveredSheet
): Lack | null {
  if (!hasRequests()) return { kind: 'host' };
  const lack = requestLack(node, { has, isWired: isWiredIn(sheet, node.id) });
  if (lack) return lack;
  // Its texts are sent as the page reads them, and a secret's the page must not
  const port = ROWS_PORTS.find(
    id =>
      isRecordAt(sheet, node.id, id) && coversInto(node.id, { node: node.id, port: id }, of).length
  );
  return port ? { kind: 'covered', port } : null;
}

/** By the results that the page has of the sheet shown: they can be older than its last edit */
export function lackOf(node: RequestNode): Lack | null {
  const sheet = withNames(currentSheet());
  return lackIn(sheet, node, port => hasValue(sheet, node.id, port));
}

/** What is missing before the engine is asked for the values themselves */
export function lackBefore(node: RequestNode, of: CoveredSheet): Lack | null {
  const sheet = withNames(of.sheet);
  const isWired = isWiredIn(sheet, node.id);
  const has = (port: string) => {
    const secret = variableInto(sheet, { node: node.id, port })?.secret;
    return isWired(port) && (secret === undefined || !!secretOf(secret));
  };
  return lackIn(sheet, node, has, of);
}

/** A value that one needs isn't there */
export class Missing extends Error {
  constructor(readonly lack: Lack) {
    super(`no value for ${JSON.stringify(lack)}`);
  }
}

export function lackAt(port: string): RequestLack {
  const name = templateSlotOf(port);
  return name === null ? { kind: 'port', port } : { kind: 'slot', name };
}

/** All of a value for one of its ports. What the engine says of a graph that changed goes on as it is */
async function readFor(port: string, value: PortRef, shown?: readonly string[]): Promise<string> {
  try {
    return new TextDecoder().decode(await readOnTab(value.node, value.port, shown));
  } catch (error) {
    throw error instanceof BmError && !isRetryable(error) ? new Missing(lackAt(port)) : error;
  }
}

/** Why it can't be sent right now, drawn again as its texts, wires and their values change */
export function useLack(node: RequestNode): Lack | null {
  const edges = useSheetStore(s => s.edges);
  // What a variable gives is known here, with no word of the engine's
  useSheetStore(s => s.variables);
  useSecrets(s => s.values);
  const said = useEngineStore(() => JSON.stringify(lackOf(node)));
  return useMemo(() => {
    // A wire may change what the engine hasn't told of yet
    void [edges, said];
    return lackOf(node);
  }, [node, edges, said]);
}

const textOf = (value: unknown): string =>
  typeof value === 'string' ? value : value === null ? '' : JSON.stringify(value);

/** A record's members as rows; a list is a row for each of its items */
function rowsOf(json: string): WiredRows {
  const read: unknown = JSON.parse(json);
  if (!isPlainObject(read)) return [];
  return Object.entries(read).flatMap(([name, value]) =>
    (Array.isArray(value) ? value : [value]).map(one => [name, textOf(one)] as const)
  );
}

/** The cookies wired in, and where they are from when a reply brought them */
async function readCookies(id: string, of: CoveredSheet): Promise<readonly KeptCookie[]> {
  const to = { node: id, port: 'cookies' };
  const from = replyOwner(wiredSource(of.sheet, to)?.resultId ?? '');
  const kept = from && factsOf(from).kept;
  if (kept) return kept.cookies;
  const text = { node: requestTextId(id, 'cookies'), port: FILE_OUT };
  return readCookieText(await readFor('cookies', text, coversInto(id, to, of)), '');
}

/**
 * The texts that say which server it is, where a variable that isn't the user's own is behind them:
 * the host is told of that server and asks for it, whatever values it was allowed before. Null
 * when a secret is in them, which the page can't read
 */
async function readServer(
  node: RequestNode,
  of: CoveredSheet,
  wires: Pick<RequestWires, 'isWired'> & Required<Pick<RequestWires, 'textOf'>>
): Promise<ReadonlyMap<string, string> | null> {
  const read = new Map<string, string>();
  const { isFromValue, variables } = requestGoal(of.sheet, node);
  if (!isFromValue || variables.every(isOwnText)) return read;
  const textOf = (port: string) => read.get(port) ?? wires.textOf(port);
  for (;;) {
    const port = portInServer(node, { ...wires, textOf });
    if (port === null) return read;
    if (coversInto(node.id, { node: node.id, port }, of).length) return null;
    read.set(port, await readFor(port, { node: requestTextId(node.id, port), port: FILE_OUT }));
  }
}

export interface ReadWires extends RequestWires {
  cookies: readonly KeptCookie[];
  /** A secret hides which server a variable of the document leads to: it's always asked for */
  isServerHidden: boolean;
}

/** `of`: the tab's sheet, as the engine has it */
export async function readWires(node: RequestNode, of: CoveredSheet): Promise<ReadWires> {
  const { id } = node;
  const sheet = withNames(of.sheet);
  const end = (port: string) => {
    const edge = sheet.edges.find(e => e.to.node === id && e.to.port === port);
    return edge ? wireSource(sheet, edge) : null;
  };
  const rows: RequestWires['rows'] = {};
  for (const port of ROWS_PORTS) {
    const from = end(port);
    if (!from || !isRecordAt(sheet, id, port)) continue;
    const json = { node: recordJsonId(from.node, from.port), port: 'out' };
    rows[port] = rowsOf(await readFor(port, json));
  }
  let cookies: readonly KeptCookie[] = [];
  if (rows.cookies) cookies = rows.cookies.map(([name, value]) => ({ name, value, host: '' }));
  else if (end('cookies')) cookies = await readCookies(id, of);
  const isWired = isWiredIn(sheet, id);
  const variable = (port: string) => variableInto(sheet, { node: id, port })?.text;
  const server = await readServer(node, of, { isWired, textOf: variable });
  return {
    has: isWired,
    isWired,
    textOf: port => server?.get(port) ?? variable(port),
    isServerHidden: !server,
    body: end('body'),
    rows,
    cookies,
    hasNoCookies: !cookies.length,
  };
}
