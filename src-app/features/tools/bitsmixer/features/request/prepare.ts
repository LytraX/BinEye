/**
 * What a Request sends, once the engine has computed everything that it's made of from the sheet as it
 * is now. The page's own results don't say that: they can be of the values before, and a node that
 * nobody looks at has none
 */
import type { PortRef } from '@shared/domain/edges';
import { isHeldBack, isRetryable } from '@shared/tools/bitsmixer/client/errors';
import {
  OTHER_COOKIES,
  replyPartId,
  requestTextId,
} from '@shared/tools/bitsmixer/projection/hidden-ids';
import { isRequestNode, sentNames } from '@shared/tools/bitsmixer/projection/request';
import { builtRequest } from '@shared/tools/bitsmixer/projection/request-build';
import { requestsInFront } from '@shared/tools/bitsmixer/projection/request-press';
import type { RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import { templatePortId } from '@shared/tools/bitsmixer/projection/template';
import type { HttpRequest, RequestPiece } from '@shared/tools/bitsmixer/requests';
import { runtime } from '@/bitsmixer/engine/runtime';
import type { CoveredSheet } from '@/bitsmixer/features/secrets/covers';
import { isComputed } from './read-output';
import { lackAt, lackBefore, Missing, readWires, type ReadWires } from './request-wires';
import { syncedTab } from './tab-sheet';

export interface Prepared {
  node: RequestNode;
  request: HttpRequest;
  wires: ReadWires;
  of: CoveredSheet;
}

const outputsIn = (pieces: readonly RequestPiece[]): PortRef[] =>
  pieces.flatMap(piece =>
    'node' in piece
      ? { node: piece.node, port: piece.port }
      : 'of' in piece
        ? outputsIn(piece.of)
        : []
  );

/** The outputs that the host reads for it */
const outputsOf = ({ address, headers, body = [] }: HttpRequest): PortRef[] =>
  outputsIn([...address, ...headers.flatMap(({ value }) => value), ...body]);

/** The port that an output is sent for */
function portFor(node: RequestNode, output: PortRef): string {
  const ports = [...sentNames(node).map(templatePortId), 'address', 'cookies'];
  if (output.node === requestTextId(node.id, OTHER_COOKIES)) return 'cookies';
  return ports.find(port => output.node === requestTextId(node.id, port)) ?? 'body';
}

/** Of a reply that the engine didn't take it still has the one before */
const isOldIn = (request: string): boolean =>
  [
    request,
    ...(['replyCookies', 'raw', 'status'] as const).map(part => replyPartId(request, part)),
  ].some(id => runtime.isInputRefused(id));

async function once(id: string, signal: AbortSignal, check: () => void): Promise<Prepared | null> {
  const of = await syncedTab(signal);
  check();
  const as = runtime.settledAs;
  const node = of?.sheet.nodes.find(one => one.id === id);
  if (!of || !isRequestNode(node)) throw new Error('it is on no sheet that the engine has');
  const lack = lackBefore(node, of);
  if (lack) throw new Missing(lack);
  const wires = await readWires(node, of);
  const request = builtRequest(node, wires);
  for (const output of outputsOf(request))
    if (!(await isComputed(output, signal))) throw new Missing(lackAt(portFor(node, output)));
  check();
  if (runtime.settledAs !== as) return null;
  if (requestsInFront(of.sheet, id).some(isOldIn)) throw new Error('the engine refused a reply');
  return { node, request, wires, of };
}

/** `check` throws once it isn't to be sent any more */
export async function prepare(
  id: string,
  signal: AbortSignal,
  check: () => void
): Promise<Prepared> {
  for (;;)
    try {
      const prepared = await once(id, signal, check);
      if (prepared) return prepared;
    } catch (error) {
      // An edit came meanwhile, or another engine: all of it again, from the sheet as it is by then
      if (signal.aborted || !isRetryable(error) || isHeldBack(error)) throw error;
    }
}
