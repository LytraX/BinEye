/**
 * What came back for the Requests, as the document keeps it (DOCUMENT.md, "A reply"). The sheets, the
 * sources and the history of the page have none of it, as a reply is no step of undo: a Request gets
 * the name of its source only in what is written, and loses it in what is read.
 */
import {
  isEmbedded,
  isKnownSourceDoc,
  type EmbeddedDataDoc,
  type SourceDoc,
} from '@shared/format/bitsmixer/schema';
import { readStoredReply } from '@shared/format/bitsmixer/stored-reply';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import type { BmInputValue } from '@shared/tools/bitsmixer/client/types';
import { inlineBytes } from '@shared/tools/bitsmixer/projection/inline-data';
import { nodeSources, withoutReply } from '@shared/tools/bitsmixer/projection/node-sources';
import { isRequestNode } from '@shared/tools/bitsmixer/projection/request';
import type { BmUiNode, RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import { readRest, replyOfStored, storedValues } from '@shared/tools/bitsmixer/stored-reply';
import { bytesToHex } from '@shared/utils/hex';
import { applyPatch } from '@/bitsmixer/features/input-editor/patched-bytes';
import {
  factsOf,
  forgetReply,
  setFacts,
  useReplies,
  type KeptReply,
  type SavedReply,
} from '@/bitsmixer/stores/replies';
import { allSheets } from '@/bitsmixer/stores/sheets-store';
import type { SourceRuntime } from '@/bitsmixer/stores/source-store';
import { randomSeed } from './random-seed';

/** An engine that stopped starts again, but not for one reply without an end */
const READ_TRIES = 3;

type WithNodes = Readonly<{ nodes: readonly BmUiNode[] }>;

const requestsOf = (sheets: readonly WithNodes[]): RequestNode[] =>
  sheets.flatMap(({ nodes }) => nodes.filter(isRequestNode));

/** Never one that the document had: an older build's undo can still know of it */
const newSource = (): string => `reply-${randomSeed().slice(0, 16)}`;

export interface TakenReplies<S> {
  sheets: S[];
  /** Those that other nodes name, or none */
  sources: SourceDoc[];
  /** By the Request's node */
  replies: ReadonlyMap<string, { source: string; ref?: SourceDoc }>;
}

/**
 * A read document without its replies, and those by their Requests. Each is its Request's alone: one
 * that another node names too is in the same entry under a name of its own from now on
 */
export function takeReplies<S extends { nodes: BmUiNode[] }>(read: {
  sheets: S[];
  sources: readonly SourceDoc[];
}): TakenReplies<S> {
  const requests = requestsOf(read.sheets).filter(({ source }) => source !== undefined);
  if (!requests.length)
    return { sheets: read.sheets, sources: [...read.sources], replies: new Map() };
  const sheets = read.sheets.map(sheet => ({ ...sheet, nodes: sheet.nodes.map(withoutReply) }));
  const others = new Set(sheets.flatMap(({ nodes }) => nodes.flatMap(nodeSources)));
  const named = new Set(others);
  const refs = new Map(read.sources.map(ref => [ref.id, ref]));
  const replies = new Map<string, { source: string; ref?: SourceDoc }>();
  for (const { id, source = '' } of requests) {
    const ref = refs.get(source);
    const own = ref && named.has(source) ? { ...ref, id: newSource() } : ref;
    named.add(source);
    replies.set(id, { source: own?.id ?? source, ...(own && { ref: own }) });
  }
  const isReply = new Set(requests.map(({ source }) => source));
  const sources = read.sources.filter(({ id }) => others.has(id) || !isReply.has(id));
  return { sheets, sources, replies };
}

type RuntimeOf = (ref: SourceDoc) => SourceRuntime;

/** What the page knows of a reply that was read from the document; its bytes are read after that */
export function savedReply(
  { source, ref }: { source: string; ref?: SourceDoc },
  runtimeOf: RuntimeOf
): SavedReply {
  const read = readStoredReply(ref);
  if (!ref) return { source, unread: 'missing' };
  const runtime = runtimeOf(ref);
  const unread = read && 'unread' in read ? read.unread : undefined;
  // Its entry isn't in the file
  const why = unread ?? (read && !runtime.value ? 'missing' : undefined);
  return { source, runtime, ...(why && { unread: why }) };
}

type OfEntry = Parameters<typeof readRest>[1];
const isOfEntry = (value: BmInputValue | null | undefined): value is OfEntry =>
  !!value && ('entry' in value || 'file' in value);

/** The replies of a document that was just opened, each once its bytes could be read */
export async function readReplies(client: () => Promise<BmClient>): Promise<void> {
  for (const [node, { saved, kept }] of Object.entries(useReplies.getState().byNode)) {
    if (kept || !saved?.runtime || saved.unread) continue;
    const { runtime } = saved;
    const read = readStoredReply(runtime.ref);
    if (!read || 'unread' in read || !isOfEntry(runtime.value)) continue;
    const { reply: record } = read;
    let rest: Uint8Array | null = null;
    for (let tries = 0; !rest && tries < READ_TRIES; tries++)
      rest = await readRest(await client(), runtime.value, record);
    const now = factsOf(node);
    // Another one came meanwhile
    if (now.kept || now.saved !== saved) continue;
    const values = rest && storedValues(record, runtime.value, rest);
    if (!rest || !values) {
      setFacts(node, { ...now, saved: { ...saved, unread: 'damaged' } });
      continue;
    }
    const reply = replyOfStored(record);
    const { requestKey: key } = record;
    setFacts(node, { ...now, kept: { reply, values, cookies: [], key, stored: { record, rest } } });
  }
}

/**
 * An example is a manifest without entries, so the bytes of its reply are its source's text. It counts
 * as one that has just come: a write gives it a source with an entry
 */
function exampleReply(ref: SourceDoc): KeptReply | null {
  const bytes =
    isKnownSourceDoc(ref) && ref.kind === 'data' && ref.mode === 'inline' ? inlineBytes(ref) : null;
  if (!bytes) return null;
  const own = { mode: 'embedded', size: bytes.length, entry: '', masking: null } as const;
  const read = readStoredReply({ ...ref, ...own });
  if (!read || 'unread' in read) return null;
  const { reply: record } = read;
  const rest = bytes.subarray(record.size);
  const values = storedValues(record, { entry: { doc: '', name: '' } }, rest);
  if (!values) return null;
  const here = (value: BmInputValue | undefined): BmInputValue => ({
    hex: bytesToHex(applyPatch(bytes, (value && 'patch' in value && value.patch) || [])),
  });
  const stored = { record, rest };
  return {
    ...{ reply: replyOfStored(record), cookies: [], key: record.requestKey, stored },
    toStore: stored,
    values: {
      ...values,
      body: here(values.body),
      ...(values.raw && { raw: here(values.raw) }),
    },
  };
}

export function showExampleReplies(): void {
  for (const { node, runtime } of allReplies()) {
    const kept = exampleReply(runtime.ref);
    if (kept) setFacts(node, { kept });
  }
}

/** Whether the document keeps what comes back for it */
export const isSavedFor = ({ options }: RequestNode): boolean => options.save;

/** The ids of the sources that a write has for the Requests on these sheets, and what each has */
export function repliesOf(sheets: readonly WithNodes[]): Map<string, SourceRuntime | undefined> {
  return new Map(
    requestsOf(sheets).flatMap(node => {
      const { saved } = factsOf(node.id);
      return saved && isSavedFor(node) ? [[saved.source, saved.runtime] as const] : [];
    })
  );
}

/** The sheets as a write has them; `has`: whether what is written has that reply */
export const withReplies = <S extends { nodes: BmUiNode[] }>(
  sheets: readonly S[],
  has: (source: string) => boolean = () => true
): S[] =>
  sheets.map(sheet => ({
    ...sheet,
    nodes: sheet.nodes.map(node => {
      const source = isRequestNode(node) ? factsOf(node.id).saved?.source : undefined;
      return source !== undefined && has(source) ? { ...node, source } : node;
    }),
  }));

/** Every reply that the document has or had a source for, also of a Request that an undo brings back */
export const allReplies = (): { node: string; source: string; runtime: SourceRuntime }[] =>
  Object.entries(useReplies.getState().byNode).flatMap(([node, { saved }]) =>
    saved?.runtime ? { node, source: saved.source, runtime: saved.runtime } : []
  );

/** A reply's, also where an edit took its Request away and nothing names it any more */
export const isReplySource = (ref: SourceDoc): boolean =>
  'reply' in ref || allReplies().some(({ source }) => source === ref.id);

/** The entries of those whose Request is on a sheet with *Keep the reply in the document* off */
export const switchedOffEntries = (): string[] =>
  requestsOf(allSheets())
    .filter(node => !isSavedFor(node))
    .flatMap(({ id }) => {
      const ref = factsOf(id).saved?.runtime?.ref;
      return ref && isEmbedded(ref) ? ref.entry : [];
    });

/** All of an entry's bytes: what came after the body is small, and never was a file */
function entryValue(
  body: BmInputValue | undefined,
  size: number,
  rest: Uint8Array
): BmInputValue | null {
  const hex = bytesToHex(rest);
  if (body && 'hex' in body) return { hex: body.hex + hex };
  if (!body || !('file' in body)) return null;
  return { file: body.file, ...(hex && { patch: [{ at: size, delete: 0, hex }] }) };
}

/**
 * The replies that came since the last write get their sources. `newEntry`: a name for the entry of
 * one; `isMasked`: as the document's others
 */
export function nameReplies(newEntry: (source: string) => string, isMasked: boolean): void {
  for (const node of requestsOf(allSheets())) {
    const facts = factsOf(node.id);
    const { toStore, values } = facts.kept ?? {};
    if (facts.saved || !toStore || !isSavedFor(node)) continue;
    const { record, rest } = toStore;
    const value = entryValue(values?.body, record.size, rest);
    if (!value) continue;
    const id = newSource();
    const size = record.size + rest.length;
    const ref = {
      ...{ id, kind: 'data', kindVersion: 1, mode: 'embedded', size, entry: newEntry(id) },
      masking: isMasked ? { seed: randomSeed() } : null,
      reply: { ...record },
    } satisfies EmbeddedDataDoc;
    setFacts(node.id, {
      ...facts,
      saved: { source: id, runtime: { ref, state: 'ready', value, size } },
    });
  }
}

/** `runtime` in the place of a reply's source; where the engine reads it from goes with it */
export function putReply(node: string, runtime: SourceRuntime): void {
  const { kept, saved, ...facts } = factsOf(node);
  if (!saved) return;
  const { stored } = kept ?? {};
  const value = isOfEntry(runtime.value) ? runtime.value : null;
  if (stored && kept) {
    const values = value && storedValues(stored.record, value, stored.rest);
    // Its bytes are nowhere any more
    if (!values)
      return setFacts(node, { ...facts, saved: { ...saved, runtime, unread: 'missing' } });
    return setFacts(node, { ...facts, kept: { ...kept, values }, saved: { ...saved, runtime } });
  }
  // One that came while the document was open is written again from what the page has of it
  if (kept?.toStore && !runtime.value) return setFacts(node, { ...facts, kept });
  setFacts(node, { ...facts, ...(kept && { kept }), saved: { ...saved, runtime } });
}

const canBeSaved = ({ toStore, stored }: KeptReply): boolean => !!(toStore ?? stored);

/** Whether the document will have the reply that the node shows */
export const isReplySaved = (node: RequestNode, kept: KeptReply): boolean =>
  isSavedFor(node) && canBeSaved(kept);

/**
 * What a Request got may have what is a secret's from now on: no file gets it. One that came while the
 * document was open stays until then, as a covered one
 */
export function neverSave(node: string): void {
  const { saved: _saved, kept, ...facts } = factsOf(node);
  void _saved;
  if (!kept || kept.stored) return forgetReply(node);
  const { toStore: _toStore, ...rest } = kept;
  void _toStore;
  setFacts(node, { ...facts, kept: rest });
}
