/**
 * Random nodes of the documents that the repository ships, and of one with every node that keeps
 * something of its wires, copied, cut and duplicated through the stores: each copy is its original,
 * and reads what that reads (`readsOf` tells it as a recipe).
 */
import '@i18n';
import { copiedText, putCopied } from '@features/node-canvas/canvas/copied-content';
import { framesOfNodes, hull, nodesInFrame } from '@shared/domain/frames';
import type { Point } from '@shared/domain/geometry';
import { rectsOverlap } from '@shared/domain/placement';
import { createManifest, isEmbedded, type ManifestDoc } from '@shared/format/bitsmixer';
import { registerOpTexts, specOf } from '@shared/tools/bitsmixer/ops';
import {
  shippedDocuments,
  wiredDocument,
} from '@shared/tools/bitsmixer/edit/copied-documents-test-utils';
import { withNodeId } from '@shared/tools/bitsmixer/edit/collapse';
import { fromManifest } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { mapNodeSources } from '@shared/tools/bitsmixer/projection/node-sources';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { bytesToHex } from '@shared/utils/hex';
import '@utils/blob-test-utils';
import { runtime } from '@/bitsmixer/engine/runtime';
import { documents } from '@/bitsmixer/features/document/document';
import { readsOf } from '@/bitsmixer/stores/chain-test-utils';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { applyHistory, flushHistory, resetHistory } from '@/bitsmixer/stores/history';
import { sheetNodeRect } from '@/bitsmixer/stores/node-size';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';
import { sheetCopies } from './copied-nodes';
import { pasteNodes } from './paste-nodes';

const sheet = useSheetStore.getState;
const ROUNDS = 12;

/** Each opened file's bytes, by the id the engine would give it */
const files = new Map<string, Uint8Array>();
const client = {
  async openFile(file: File) {
    const id = `f${files.size + 1}`;
    const bytes = new Uint8Array(await file.arrayBuffer());
    files.set(id, bytes);
    return { file: id, size: bytes.length, writable: false };
  },
  closeFile: () => Promise.resolve(),
  readInputBytes: ({ file }: { file: string }, at: number, length: number) =>
    Promise.resolve(files.get(file)?.subarray(at, at + length) ?? new Uint8Array(0)),
} as unknown as BmClient;

/** Embedded values are of bytes that only their entry's name says, so none is taken for another */
function sourceOf(ref: ManifestDoc['sources'][number]): SourceRuntime {
  if (!isEmbedded(ref)) return documents.runtimeOf(ref);
  const bytes = Uint8Array.from({ length: ref.size }, (_, i) => ref.entry.charCodeAt(i % 14) ^ i);
  return { ref, state: 'ready', value: { hex: bytesToHex(bytes) }, size: ref.size };
}

function open(document: ManifestDoc, tab: number): void {
  const { sources, chains, sheets } = fromManifest(document);
  useSourceStore.getState().replaceAll(Object.fromEntries(sources.map(s => [s.id, sourceOf(s)])));
  useChainsStore.getState().loadRead(chains);
  useSheetsStore.getState().loadAll(sheets, sheets[tab].id);
  resetHistory();
}

const settle = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
  flushHistory();
};

/** On the clipboard and back, as `copy` and `paste` events have it */
function carried(text: string): string {
  const types = new Map<string, string>();
  putCopied({ setData: (type: string, value: string) => types.set(type, value) }, text, 1);
  return copiedText({ getData: type => types.get(type) ?? '' }) ?? '';
}
const paste = async (text: string, middle?: Point) => {
  await pasteNodes(carried(text), () => middle ?? { x: 5000, y: 5000 }, !!middle);
  await settle();
};

/** What the engine gets: a file's bytes as they are, so two sources with the same are alike */
function reads(ids: readonly string[]) {
  const { sources } = useSourceStore.getState();
  const held = Object.fromEntries(
    Object.entries(sources).map(([id, source]) => {
      const { value } = source;
      const bytes = value && 'file' in value ? files.get(value.file) : undefined;
      return [id, bytes ? { ...source, value: { hex: bytesToHex(bytes) } } : source];
    })
  );
  useSourceStore.setState({ sources: held });
  try {
    const read = readsOf(sheet(), useChainsStore.getState().versions, [...ids]);
    return ids.map(id => read[id]);
  } finally {
    useSourceStore.setState({ sources });
  }
}

const kindsOf = (ids: readonly string[]) =>
  ids.map(id => sheet().nodes.find(n => n.id === id)?.kind);

/** A copy is written as a save is: of an op that an older build saved, at this build's version */
function asWritten(node: BmUiNode | undefined): BmUiNode | undefined {
  if (node?.kind !== 'op' || node.opVersion === undefined) return node;
  return { ...node, opVersion: Math.max(node.opVersion, specOf(node.op)?.version ?? 0) };
}

/** The nodes in themselves: without their ids, their places and their sources' ids */
const nodesOf = (ids: readonly string[]) =>
  ids.map(id => {
    const node = asWritten(sheet().nodes.find(n => n.id === id));
    return (
      node &&
      withNodeId(
        mapNodeSources(node, () => 'source'),
        'id',
        -node.x,
        -node.y
      )
    );
  });

/** What a copy of it is: an HTTP request goes without its reply */
const copyOfNode = (node: BmUiNode | null | undefined) =>
  node?.kind === 'request.http' ? { ...node, source: undefined } : node;

/** The wires into nodes, with what the converters and the sockets are; `nameOf` names their nodes */
const wiresInto = (ids: readonly string[], nameOf = (id: string) => id) =>
  sheet()
    .edges.filter(e => ids.includes(e.to.node))
    .map(({ from, to, ...rest }) =>
      JSON.stringify([nameOf(from.node), from.port, nameOf(to.node), to.port, rest])
    )
    .sort();

/** The nodes whose whole way up is among the chosen: they read the same anywhere */
function whole(ids: readonly string[]): string[] {
  const chosen = new Set(ids);
  const { edges } = sheet();
  const isWhole = (id: string): boolean =>
    chosen.has(id) && edges.every(e => e.to.node !== id || isWhole(e.from.node));
  return ids.filter(isWhole);
}

/** Random nodes, back to front, and what reads each */
function chosen(rng: Rng): string[] {
  const some = rng.weighted([
    [0.2, 2],
    [0.6, 3],
    [1, 1],
  ] as const);
  const { zStack } = sheet();
  const ids = zStack.filter(() => rng.next() < some);
  return ids.length ? ids : [rng.pick(zStack)];
}

const rectsOf = (ids: readonly string[]) =>
  new Map(sheet().nodes.flatMap(n => (ids.includes(n.id) ? [[n.id, sheetNodeRect(n)]] : [])));

beforeAll(() => {
  registerOpTexts();
  jest.spyOn(runtime, 'ensureClient').mockResolvedValue(client);
});
afterAll(() => jest.restoreAllMocks());

const documentsOf = [...shippedDocuments(), ['every wired node', wiredDocument()] as const];
const cases = documentsOf.flatMap(([name, document]) =>
  document.sheets.flatMap((s, tab) => (s.nodes.length ? [[name, tab, document] as const] : []))
);

describe.each(cases)('%s, sheet %i', (_name, tab, document) => {
  const seed = [..._name].reduce((sum, c) => sum * 31 + c.charCodeAt(0), tab) % 1e9;
  const rounds = Array.from({ length: ROUNDS }, (_, k) => new Rng(seed + k));

  it('reads the same pasted in another document, where all it needs came with it', async () => {
    for (const rng of rounds) {
      open(document, tab);
      const ids = chosen(rng);
      const text = sheetCopies.copy(ids);
      const same = whole(ids);
      const before = reads(same);
      const kinds = kindsOf(ids);
      const nodes = nodesOf(same).map(copyOfNode);
      open(createManifest('doc-empty'), 0);
      await paste(text);
      const made = sheet().selected;
      expect(kindsOf(made)).toEqual(kinds);
      expect(reads(same.map(id => made[ids.indexOf(id)]))).toEqual(before);
      expect(nodesOf(same.map(id => made[ids.indexOf(id)]))).toEqual(nodes);
      // Nothing of the other document's, and one step
      expect(sheet().nodes).toHaveLength(ids.length);
      applyHistory('undo');
      expect(sheet().nodes).toEqual([]);
      expect(Object.keys(useSourceStore.getState().sources)).toEqual([]);
      applyHistory('redo');
      expect(reads(same.map(id => made[ids.indexOf(id)]))).toEqual(before);
    }
  });

  it('reads what the original reads, pasted and duplicated in the same sheet', async () => {
    for (const rng of rounds) {
      open(document, tab);
      const ids = chosen(rng);
      const before = reads(ids);
      const nodes = nodesOf(ids);
      const wires = sheet().edges;
      const areAlike = () => {
        expect(reads(sheet().selected)).toEqual(before);
        expect(nodesOf(sheet().selected)).toEqual(nodes.map(copyOfNode));
      };
      await paste(sheetCopies.copy(ids));
      areAlike();
      sheetCopies.duplicate(ids);
      await settle();
      areAlike();
      // The originals keep every wire of theirs
      expect(sheet().edges.slice(0, wires.length)).toEqual(wires);
      expect(reads(ids)).toEqual(before);
      expect(nodesOf(ids)).toEqual(nodes);
    }
  });

  it('with a frame in it lies clear of all that is there: each frame has its own nodes', async () => {
    for (const rng of rounds) {
      open(document, tab);
      const all = sheet().nodes.map(n => n.id);
      const some = () => rng.pick([...rectsOf(all).values()]);
      for (let i = 0; i <= rng.int(3); i++) {
        const [a, b] = [some(), some()];
        sheet().addFrame(hull(a, rng.next() < 0.5 ? a : b));
      }
      const frame = rng.pick(sheet().frames);
      const inIt = nodesInFrame(frame, rectsOf(all));
      const ids = sheet().zStack.filter(id => inIt.includes(id) || rng.next() < 0.1);
      const were = sheet().frames;
      const areApart = () => {
        const made = sheet().selected;
        const old = sheet().nodes.flatMap(n => (made.includes(n.id) ? [] : n.id));
        const oldFrames = sheet().frames.slice(0, -1 * copies);
        const newFrames = sheet().frames.slice(-1 * copies);
        const there = [...rectsOf(old).values(), ...oldFrames];
        for (const mine of [...rectsOf(made).values(), ...newFrames])
          expect(there.filter(one => rectsOverlap(one, mine))).toEqual([]);
        const held = newFrames.map(f => nodesInFrame(f, rectsOf([...old, ...made])).sort());
        const from = framesOfNodes(were, rectsOf(all), new Set(ids));
        expect(held).toEqual(
          from.map(f =>
            nodesInFrame(f, rectsOf(all))
              .map(id => made[ids.indexOf(id)])
              .sort()
          )
        );
      };
      const copies = framesOfNodes(were, rectsOf(all), new Set(ids)).length;
      expect(copies).toBeGreaterThan(0);
      sheet().selectFrame(frame.id);
      sheetCopies.duplicate(ids);
      await settle();
      areApart();
      const { x, y } = some();
      sheet().selectFrame(frame.id);
      await paste(sheetCopies.copy(ids), { x: x - rng.int(400), y: y - rng.int(400) });
      areApart();
    }
  });

  it('is as it was after a cut and a paste in the same sheet', async () => {
    for (const rng of rounds) {
      open(document, tab);
      const all = sheet().nodes.map(n => n.id);
      const ids = chosen(rng);
      const stateOf = (now: readonly string[]) => {
        const names = new Map(now.map((id, i) => [id, all[i]]));
        return {
          reads: reads(now),
          nodes: nodesOf(now),
          wires: wiresInto(now, id => names.get(id) ?? id),
        };
      };
      const before = stateOf(all);
      const pasted = {
        ...before,
        nodes: before.nodes.map((n, i) => (ids.includes(all[i]) ? copyOfNode(n) : n)),
      };
      const text = sheetCopies.copy(ids);
      sheetCopies.remove(ids);
      await settle();
      const now = async () => {
        await paste(text);
        const made = sheet().selected;
        const ofCopy = new Map(ids.map((id, i) => [id, made[i]]));
        return stateOf(all.map(id => ofCopy.get(id) ?? id));
      };
      expect(await now()).toEqual(pasted);
      // The cut undone, and made again
      applyHistory('undo');
      applyHistory('undo');
      expect(stateOf(all)).toEqual(before);
      applyHistory('redo');
      expect(await now()).toEqual(pasted);
    }
  });
});
