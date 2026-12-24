/** The frames of BitsMixer's sheets and chains, by the model test both tools share */
import '@i18n';
import { framesModel, type FramesSide } from '@features/node-canvas/frames/frames-model-test-utils';
import '@/bitsmixer/features/document/open';
import { documents } from '@/bitsmixer/features/document/document';
import { parsed } from '@/bitsmixer/features/document/newer-parts-test-utils';
import { framesOfNodes } from '@shared/domain/frames';
import { createManifest, type ManifestDoc } from '@shared/format/bitsmixer';
import { definitionSheet } from '@shared/tools/bitsmixer/edit/chain-sheet';
import { estimatedSize } from '@shared/tools/bitsmixer/edit/node-sizes';
import { wiredInto } from '@shared/tools/bitsmixer/param-rows';
import { chainReadOf } from '@shared/tools/bitsmixer/chain-edit';
import { collapse, expand } from './chain-actions';
import { useChainsStore } from './chains';
import { applyHistoryStep, flushHistory } from './history';
import { goTo } from './open-chain';
import { Rng } from './rng-test-utils';
import { useSheetStore } from './sheet-store';
import { useSheetsStore } from './sheets-store';

const sheet = useSheetStore.getState;
const tabs = useSheetsStore.getState;

function first(): ManifestDoc {
  const base = createManifest('doc-frames');
  const [one] = base.sheets;
  const op = (id: string, x: number, y: number) => ({
    ...{ id, type: 'op', op: 'encode.hex.encode', opVersion: 1, params: {} },
    ...{ x, y },
  });
  const nodes = [op('n1', 0, 0), op('n2', 500, 0), op('n3', 0, 500)];
  const two = { ...one, id: 'sheet-2', displayName: 'Two', nodes: [], edges: [] };
  return parsed({ ...base, sheets: [{ ...one, nodes, edges: [] }, two] });
}

const side: FramesSide = {
  open(saved) {
    const opened = documents as unknown as { show(m: ManifestDoc, resolve: boolean): void };
    opened.show(saved === undefined ? first() : parsed(JSON.parse(saved)), false);
  },
  save: () => documents.copyNow().content,
  shown: () => tabs().activeId,
  select: id => tabs().select(id),
  close: id => tabs().close(id),
  addSheet: () => void tabs().add(),
  frames: () => sheet().frames,
  actions: sheet,
  addNode: (x, y) => void sheet().addNode({ kind: 'op', op: 'encode.hex.encode' }, { x, y }),
  moveNode: (id, x, y) => sheet().moveNode(id, x, y),
  removeNode: id => sheet().removeNode(id),
  connect: (from, to) =>
    void sheet().connect({ node: from, port: 'out' }, { node: to, port: 'in' }),
  step: direction => void applyHistoryStep(direction),
  flush: flushHistory,
  chains: {
    collapse: ids => collapse(ids),
    going(ids) {
      const { nodes, edges, frames } = sheet();
      const rects = new Map(
        nodes.map(node => {
          const { width, height } = estimatedSize(node, { wired: wiredInto(edges, node.id) });
          return [node.id, { x: node.x, y: node.y, width, height }];
        })
      );
      return framesOfNodes(frames, rects, new Set(ids));
    },
    leave: () => goTo(0),
    expand,
    inside(id) {
      const node = sheet().nodes.find(one => one.id === id);
      if (node?.kind !== 'chain') return null;
      const { versions, unreadable } = useChainsStore.getState();
      const inner = definitionSheet(node.definition, chainReadOf(versions, unreadable));
      const own = inner.nodes.filter(({ kind }) => !/^chain(In|Out)put$/.test(kind));
      return {
        frames: inner.frames,
        x: Math.min(...own.map(({ x }) => x)),
        y: Math.min(...own.map(({ y }) => y)),
      };
    },
  },
};

it('holds a sheet’s frames as the model does, through chains, undo, sheets and saves', () => {
  framesModel(side, seed => new Rng(seed), {
    first: Number(process.env.FRAMES_MODEL_FIRST ?? 1),
    seeds: Number(process.env.FRAMES_MODEL_SEEDS ?? 40),
  });
});
