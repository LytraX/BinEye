/**
 * The engine's client over the program's host, for the readers the app's views use. The host
 * answers a window once it's there, so each request is one call; an engine of one run has no
 * events and nothing to cancel.
 */
import { BmClient } from '../../tools/bitsmixer/client/client';
import type { BmPieceReply, BmTransport } from '../../tools/bitsmixer/client/types';
import { NeedsPage, OUT_OF_TIME, ValueError } from './engine-value';
import { engineWindow } from './engine-window';

const transport: BmTransport = {
  kind: 'headless',
  // The host cuts a window to its own largest
  maxPiece: Number.MAX_SAFE_INTEGER,
  command: cmd =>
    Promise.resolve(JSON.parse(bineyeHost.command(JSON.stringify(cmd))) as Record<string, unknown>),
  piece({ node, port = 'out', offset, length, shown, runCovered }) {
    const { reply: json, bytes } = engineWindow(node, port, offset, length, { shown, runCovered });
    const reply = JSON.parse(json) as Omit<BmPieceReply, 'outcome'> & { outcome?: string };
    // What a page's engine never answers: the client would read them as no outcome at all
    if (reply.outcome === 'outOfTime') throw new ValueError(OUT_OF_TIME);
    if (reply.outcome === 'waiting') throw new NeedsPage(`${node} waits for a page`);
    return Promise.resolve({ reply: reply as BmPieceReply, bytes: new Uint8Array(bytes) });
  },
  write: () => Promise.reject(new Error('this host saves no files')),
  // Done before it's answered here
  secrets: (_rid, cmd) => transport.command(cmd),
  cancel: () => undefined,
  onEvent: () => () => undefined,
  dispose: () => undefined,
};

let client: BmClient | undefined;

export function headlessClient(): BmClient {
  client ??= new BmClient(transport);
  return client;
}
