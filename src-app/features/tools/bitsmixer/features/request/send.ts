/**
 * Sends a Request: by the press of its Send and by nothing else. An edit, a run of the sheet, Open,
 * undo and paste never come here.
 */
import { base64ToBytes } from '@shared/utils/base64';
import { bytesToHex } from '@shared/utils/hex';
import type { HttpReply, ReplyHeader } from '@shared/format/bitsmixer/request';
import { builtRequest, type RequestWires } from '@shared/tools/bitsmixer/projection/request-build';
import type { ReplyValues } from '@shared/tools/bitsmixer/projection/request-graph';
import type { BmEdge, RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import {
  BODY_PIECE,
  isRequestRefused,
  requests,
  sendRequest,
  type RequestError,
  type RequestProgress,
  type SendRequest,
} from '@shared/tools/bitsmixer/requests';
import { flushInputs } from '@/bitsmixer/features/document/input-flush';
import { coversInto } from '@/bitsmixer/features/secrets/covers';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { factsOf, setFacts, type RequestFacts } from '@/bitsmixer/stores/replies';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { askToSend } from './ask-to-send';
import { lackOf, readWires } from './request-wires';
import { tellOwn } from './tell-own';
import { trialHost } from './trial-host';

/** What a reply is a reply to: another one means that the request changed since */
export function requestKey(node: RequestNode, edges: readonly BmEdge[]): string {
  const into = edges.filter(({ to }) => to.node === node.id);
  const isWired = (port: string) => into.some(({ to }) => to.port === port);
  const body = into.find(({ to }) => to.port === 'body')?.from ?? null;
  const wires: RequestWires = { has: isWired, isWired, body, rows: {} };
  const { options: _options, ...request } = builtRequest(node, wires);
  void _options;
  return JSON.stringify([request, into.map(({ from, to }) => [from, to.port])]);
}

function requestNode(id: string): RequestNode | undefined {
  const node = useSheetStore.getState().nodes.find(n => n.id === id);
  return node?.kind === 'request' ? node : undefined;
}

/** A name that came twice is a list */
function headerRecord(headers: readonly ReplyHeader[]): Record<string, string | string[]> {
  const all = new Map<string, string[]>();
  for (const { name, value, isCovered } of headers)
    if (!isCovered) all.set(name, [...(all.get(name) ?? []), value]);
  return Object.fromEntries(
    [...all].map(([name, [first, ...more]]) => [name, more.length ? [first, ...more] : first])
  );
}

/** The reply's parts, as its ports give them */
function valuesOf(reply: HttpReply, body: Uint8Array, raw: Uint8Array): ReplyValues {
  const { status, reason, http, size, sentAt, tookMs, times } = reply;
  const { address, ip, redirects, request } = reply;
  const headers = headerRecord(reply.headers);
  return {
    body: { hex: bytesToHex(body) },
    raw: { hex: bytesToHex(raw) },
    status,
    headers: JSON.stringify(headers),
    reply: JSON.stringify({
      status,
      reason,
      http,
      address,
      ...(ip && { ip }),
      sentAt: new Date(sentAt).toISOString(),
      tookMs,
      times,
      size,
      headers,
      ...(redirects && { redirects }),
      request: { method: request.method, address: request.address },
    }),
  };
}

/** Its body, or all of it as it came */
async function readBytes(
  { id, part }: { id: string; part?: 'raw' },
  size: number,
  win: unknown
): Promise<Uint8Array | null> {
  const all = new Uint8Array(size);
  for (let offset = 0; offset < size; offset += BODY_PIECE) {
    const length = Math.min(BODY_PIECE, size - offset);
    const piece = await requests({ op: 'body', id, part, offset, length }, win);
    const bytes = piece && !isRequestRefused(piece) ? base64ToBytes(piece.base64) : null;
    if (!bytes) return null;
    all.set(bytes, offset);
  }
  return all;
}

const FAILED: RequestError = { code: 'failed', wasSent: false };

/** The secrets that go into it, by their nodes: what the host may find in its values */
function secretsOf(id: string): Record<string, string> {
  const { nodes } = useSheetStore.getState();
  const ids = coversInto(id);
  return Object.fromEntries(
    nodes.flatMap(n => (n.kind === 'secret' && ids.includes(n.id) ? [[n.id, n.name]] : []))
  );
}

/** `from`: the window of the button, where its question is asked */
export async function send(node: string, from: Window): Promise<void> {
  flushInputs();
  const typed = requestNode(node);
  const before = factsOf(node);
  if (!typed || before.sending || lackOf(typed)) return;
  const id = crypto.randomUUID();
  const control = new AbortController();
  const since = performance.now();
  const sending = {
    id,
    state: 'connecting',
    done: 0,
    since,
    cancel: () => control.abort(),
  } as const;
  const isOurs = () => factsOf(node).sending?.id === id;
  const settle = (facts: RequestFacts) => {
    if (isOurs()) setFacts(node, facts);
  };
  setFacts(node, { ...before, sending });
  try {
    const win = trialHost(node);
    const { docId: doc, path } = useDocStore.getState();
    const key = requestKey(typed, useSheetStore.getState().edges);
    const call: Omit<SendRequest, 'op'> = {
      id,
      doc,
      docPath: path ?? '',
      request: builtRequest(typed, await readWires(typed)),
      secrets: secretsOf(node),
      files: [],
    };
    await tellOwn();
    const onProgress = ({ state, done, total }: RequestProgress) =>
      settle({ ...before, sending: { ...sending, state, done, total } });
    let answer: SendRequest['answer'];
    for (;;) {
      const result = await sendRequest(
        { ...call, ...(answer && { answer }) },
        { onProgress, signal: control.signal },
        win
      );
      if (!result || !isOurs()) return settle(before);
      if ('error' in result) return settle({ kept: before.kept, error: result.error });
      if ('reply' in result) {
        const { reply } = result;
        const body = await readBytes({ id }, reply.size, win);
        const raw = await readBytes({ id, part: 'raw' }, reply.raw.size, win);
        void requests({ op: 'drop', id }, win);
        if (!body || !raw)
          return settle({ kept: before.kept, error: { ...FAILED, wasSent: true } });
        return settle({ kept: { reply, values: valuesOf(reply, body, raw), key } });
      }
      settle({ ...before, sending: { ...sending, state: 'asking' } });
      const allow = await askToSend(result.ask, from);
      // Not sent: all is as it was before the press
      if (!allow) return settle(before);
      answer = { question: result.ask.id, allow };
    }
  } catch (error) {
    console.warn(error);
    settle({ kept: before.kept, error: FAILED });
  }
}

export const cancelSend = (node: string): void => factsOf(node).sending?.cancel();
