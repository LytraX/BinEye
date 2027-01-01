/** What is wired into a Request, as sending it needs to know */
import { useMemo } from 'react';
import { errorKind } from '@shared/tools/bitsmixer/ops';
import { recordJsonId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import {
  requestLack,
  type RequestLack,
  type RequestWires,
  type RowsPort,
  type WiredRows,
} from '@shared/tools/bitsmixer/projection/request-build';
import type { BmSheet, RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import { wiredSource } from '@shared/tools/bitsmixer/edit/wires';
import { isPlainObject } from '@shared/utils/object';
import { wireSource } from '@/bitsmixer/engine/graph-glue';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { currentSheet, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { readOutput } from './read-output';

/** Whether what is wired into a port has a value; a covered one has */
function hasValue(sheet: Pick<BmSheet, 'nodes' | 'edges'>, node: string, port: string): boolean {
  const source = wiredSource(sheet, { node, port });
  const result = source && useEngineStore.getState().resultOf(source.resultId);
  return !!result && (!result.error || errorKind(result.error.key) === 'covered');
}

const facts = (sheet: Pick<BmSheet, 'nodes' | 'edges'>, node: string) => ({
  has: (port: string) => hasValue(sheet, node, port),
  isWired: (port: string) => sheet.edges.some(e => e.to.node === node && e.to.port === port),
});

export const lackOf = (node: RequestNode): RequestLack | null =>
  requestLack(node, facts(currentSheet(), node.id));

/** Why it can't be sent right now, drawn again as its texts, wires and their values change */
export function useLack(node: RequestNode): RequestLack | null {
  const edges = useSheetStore(s => s.edges);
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

const ROWS_PORTS: readonly RowsPort[] = ['parameters', 'headers', 'fields'];

export async function readWires({ id }: RequestNode): Promise<RequestWires> {
  const sheet = currentSheet();
  const end = (port: string) => {
    const edge = sheet.edges.find(e => e.to.node === id && e.to.port === port);
    return edge ? wireSource(sheet, edge) : null;
  };
  const rows: RequestWires['rows'] = {};
  for (const port of ROWS_PORTS) {
    const from = end(port);
    if (from)
      rows[port] = rowsOf(
        new TextDecoder().decode(await readOutput(recordJsonId(from.node, from.port), 'out'))
      );
  }
  return { ...facts(sheet, id), body: end('body'), rows };
}
