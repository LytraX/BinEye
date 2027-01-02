/**
 * Documents with parts of a newer BinEye, for tests: hand-written manifests, opened and saved by
 * the manifest's reader and writer alone (`saved`), or through the stores as the app holds them
 * (`openInStores`, `savedFromStores`).
 */
import {
  createManifest,
  hashChain,
  parseManifest,
  serializeManifest,
} from '@shared/format/bitsmixer';
import type { ChainDoc, InlineDataDoc, ManifestDoc } from '@shared/format/bitsmixer/schema';
import { inlineBytes } from '@shared/tools/bitsmixer/projection/inline-data';
import { bytesToHex } from '@shared/utils/hex';
import { chainsForManifest, useChainsStore } from '@/bitsmixer/stores/chains';
import { resetHistory } from '@/bitsmixer/stores/history';
import { allSheets, useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';
import { putVariables, setVariables } from '@/bitsmixer/stores/variables';
import { fromManifest, toManifest } from '@shared/tools/bitsmixer/edit/manifest-glue';

export type Fields = Record<string, unknown>;
export const xy = { x: 0, y: 0 };
export const size = { width: 560, height: 320 };
export const wire = (from: string, to: string, input = 'in') => ({
  from: { node: from, port: 'out' },
  to: { node: to, port: input },
});
export const HEX = 'encode.hex.encode';
export const CHAIN_ID = `ch-${'1'.repeat(32)}`;

export function parsed(value: unknown): ManifestDoc {
  const read = parseManifest(JSON.stringify(value));
  if (!read.success) throw new Error(JSON.stringify(read.error));
  return read.manifest;
}

/** The document opened and saved, as JSON */
export function saved(manifest: ManifestDoc): Fields {
  const read = fromManifest(manifest);
  const out = toManifest(manifest, read.sheets, read.activeSheet, read.sources);
  return JSON.parse(serializeManifest(out)) as Fields;
}

/** A sheet with a good chain of nodes (an Input into Hex encode into a Text view) and `nodes` */
export function sheetWith(nodes: Fields[], edges: unknown[] = [], chains?: unknown[]): ManifestDoc {
  const base = createManifest('doc-newer');
  return parsed({
    ...base,
    sheets: [
      {
        ...base.sheets[0],
        nodes: [
          { id: 'in', type: 'input', ...xy, source: 'src-1' },
          { id: 'hex', type: 'op', ...xy, op: HEX, opVersion: 1, params: {} },
          { id: 'view', type: 'monitor', monitorType: 'text', ...xy, ...size },
          ...nodes,
        ],
        edges: [wire('in', 'hex'), wire('hex', 'view'), ...edges],
      },
    ],
    sources: [
      { id: 'src-1', kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: 'abc' },
      { id: 'src-2', kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: 'x' },
    ],
    ...(chains ? { chains } : {}),
  });
}

/** A chain: its input into Hex encode into its output, with `nodes` beside them */
export function chainWith(nodes: Fields[] = [], change: Partial<ChainDoc> = {}): ChainDoc {
  const port = { ...xy, order: 0 };
  const chain = {
    id: CHAIN_ID,
    defVersion: 1,
    hash: '',
    history: [],
    card: { name: 'To hex' },
    inputs: [{ port: 'i1', node: 'a' }],
    outputs: [{ port: 'o1', node: 'b' }],
    params: [],
    pair: null,
    sheet: {
      nodes: [
        { id: 'a', type: 'chainInput', port: 'i1', name: 'Bytes', valueType: 'bytes', ...port },
        { id: 'hex', type: 'op', ...xy, op: HEX, opVersion: 1, params: {} },
        { id: 'b', type: 'chainOutput', port: 'o1', name: 'Hex', valueType: 'bytes', ...port },
        ...nodes,
      ],
      edges: [wire('a', 'hex'), wire('hex', 'b')],
    },
    sources: [],
    view: { zoom: 1, pan: xy },
    ...change,
  } as unknown as ChainDoc;
  return { ...chain, hash: hashChain(chain) };
}

export const instanceOf = (chain: ChainDoc, more: Fields = {}): Fields => ({
  id: 'use',
  type: 'chain',
  ...xy,
  chain: chain.id,
  hash: chain.hash,
  params: {},
  ...more,
});

/** The manifest in the stores, as a document that opens puts it there */
export function openInStores(manifest: ManifestDoc): void {
  const read = fromManifest(manifest);
  const sources: Record<string, SourceRuntime> = {};
  for (const ref of read.sources) {
    const bytes = inlineBytes(ref as InlineDataDoc) ?? new Uint8Array(0);
    const value = { hex: bytesToHex(bytes) };
    sources[ref.id] = { ref, state: 'ready', value, size: bytes.length };
  }
  useSourceStore.getState().replaceAll(sources);
  useChainsStore.getState().loadRead(read.chains);
  setVariables(read.variables);
  useSheetsStore.getState().loadAll(read.sheets, read.activeSheet);
  resetHistory();
}

/** What a save of the stores writes over `manifest`, the one opened */
export function savedFromStores(manifest: ManifestDoc): ManifestDoc {
  const refs = Object.values(useSourceStore.getState().sources).map(s => s.ref);
  const out = toManifest(manifest, allSheets(), useSheetsStore.getState().activeId, refs);
  const chains = chainsForManifest(manifest.chains);
  if (chains) out.chains = chains;
  else delete out.chains;
  putVariables(out);
  return JSON.parse(serializeManifest(out)) as ManifestDoc;
}
