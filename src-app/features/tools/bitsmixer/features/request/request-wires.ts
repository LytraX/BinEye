/** What is wired into a Request, as sending it needs to know */
import { useMemo } from 'react';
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
import { variableInto, withNames } from '@shared/tools/bitsmixer/projection/variables';
import { FILE_OUT, type BmSheet, type RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import { hasRequests } from '@shared/tools/bitsmixer/requests';
import { readCookieText, type KeptCookie } from '@shared/tools/bitsmixer/reply-cookies';
import { wiredSource } from '@shared/tools/bitsmixer/edit/wires';
import { isPlainObject } from '@shared/utils/object';
import { wireSource } from '@/bitsmixer/engine/graph-glue';
import { coversInto } from '@/bitsmixer/features/secrets/covers';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { isOwnText } from '@/bitsmixer/stores/own-requests';
import { factsOf } from '@/bitsmixer/stores/replies';
import { secretOf, useSecrets } from '@/bitsmixer/stores/secrets';
import { currentSheet, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { readOutput } from './read-output';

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

/** `sheet`: with the names that its texts take (`withNames`) */
const facts = (sheet: BmSheet, node: string) => ({
  has: (port: string) => hasValue(sheet, node, port),
  isWired: (port: string) => sheet.edges.some(e => e.to.node === node && e.to.port === port),
});

export type Lack = RequestLack | { kind: 'covered'; port: RowsPort } | { kind: 'host' };

export function lackOf(node: RequestNode): Lack | null {
  if (!hasRequests()) return { kind: 'host' };
  const sheet = withNames(currentSheet());
  const lack = requestLack(node, facts(sheet, node.id));
  if (lack) return lack;
  // Its texts are sent as the page reads them, and a secret's the page must not
  const port = ROWS_PORTS.find(
    id => isRecordAt(sheet, node.id, id) && coversInto(node.id, { node: node.id, port: id }).length
  );
  return port ? { kind: 'covered', port } : null;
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
async function readCookies(id: string): Promise<readonly KeptCookie[]> {
  const sheet = currentSheet();
  const to = { node: id, port: 'cookies' };
  const from = replyOwner(wiredSource(sheet, to)?.resultId ?? '');
  const kept = from && factsOf(from).kept;
  if (kept) return kept.cookies;
  const bytes = await readOutput(requestTextId(id, 'cookies'), FILE_OUT, coversInto(id, to));
  return readCookieText(new TextDecoder().decode(bytes), '');
}

/**
 * The texts that say which server it is, where a variable that isn't the user's own is behind them:
 * the host is told of that server and asks for it, whatever values it was allowed before. Null
 * when a secret is in them, which the page can't read
 */
async function readServer(
  node: RequestNode,
  wires: Pick<RequestWires, 'isWired'> & Required<Pick<RequestWires, 'textOf'>>
): Promise<ReadonlyMap<string, string> | null> {
  const read = new Map<string, string>();
  const { isFromValue, variables } = requestGoal(currentSheet(), node);
  if (!isFromValue || variables.every(isOwnText)) return read;
  const textOf = (port: string) => read.get(port) ?? wires.textOf(port);
  for (;;) {
    const port = portInServer(node, { ...wires, textOf });
    if (port === null) return read;
    if (coversInto(node.id, { node: node.id, port }).length) return null;
    const bytes = await readOutput(requestTextId(node.id, port), FILE_OUT);
    read.set(port, new TextDecoder().decode(bytes));
  }
}

export interface ReadWires extends RequestWires {
  cookies: readonly KeptCookie[];
  /** A secret hides which server a variable of the document leads to: it's always asked for */
  isServerHidden: boolean;
}

export async function readWires(node: RequestNode): Promise<ReadWires> {
  const { id } = node;
  const sheet = withNames(currentSheet());
  const end = (port: string) => {
    const edge = sheet.edges.find(e => e.to.node === id && e.to.port === port);
    return edge ? wireSource(sheet, edge) : null;
  };
  const rows: RequestWires['rows'] = {};
  for (const port of ROWS_PORTS) {
    const from = end(port);
    if (from && isRecordAt(sheet, id, port))
      rows[port] = rowsOf(
        new TextDecoder().decode(await readOutput(recordJsonId(from.node, from.port), 'out'))
      );
  }
  let cookies: readonly KeptCookie[] = [];
  if (rows.cookies) cookies = rows.cookies.map(([name, value]) => ({ name, value, host: '' }));
  else if (end('cookies')) cookies = await readCookies(id);
  const known = facts(sheet, id);
  const variable = (port: string) => variableInto(sheet, { node: id, port })?.text;
  const server = await readServer(node, { ...known, textOf: variable });
  return {
    ...known,
    textOf: port => server?.get(port) ?? variable(port),
    isServerHidden: !server,
    body: end('body'),
    rows,
    cookies,
    hasNoCookies: !cookies.length,
  };
}
