/** The frames of Words' calculators, by the model test both tools share */
import '@i18n';
import { framesModel, type FramesSide } from '@features/node-canvas/frames/frames-model-test-utils';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import { parseDocument, serializeDocument } from '@shared/format/words';
import { createCalculatorSheet } from '@shared/tools/words/edit/sheets';
import { newNodeOfType } from '@shared/tools/words/node-types/type-ids';
import * as words from './index';

const FILE = { name: 'n.bineye', path: '/elsewhere/n.bineye' };
const doc = words.useDocumentStore.getState;
const calculator = words.useCalculatorStore.getState;
const active = () => words.useViewStateStore.getState().activeSheetId ?? '';
const operation = (x: number, y: number) => newNodeOfType('operation.add', { x, y }, null);

const first = () =>
  serializeDocument({
    tool: 'words',
    version: 2,
    sheets: [
      {
        ...createCalculatorSheet('ca', 'One'),
        nodes: [operation(0, 0), operation(500, 0), operation(0, 500)],
      },
      createCalculatorSheet('cb', 'Two'),
    ],
  });

const side: FramesSide = {
  open(saved = first()) {
    const read = parseDocument(saved);
    if (!read.success) throw new Error(JSON.stringify(read.error));
    words.closeDocument();
    words.openDocument(read.document, FILE);
    words.showActiveSheet();
  },
  save: () => serializeDocument(doc().getDocument()),
  shown: active,
  select(id) {
    words.setActiveSheet(id);
    words.showActiveSheet();
  },
  close(id) {
    words.removeSheet(id);
    words.showActiveSheet();
  },
  addSheet() {
    words.addSheet('calculator');
    words.showActiveSheet();
  },
  frames: words.getCalculatorFrames,
  actions: calculator,
  addNode: (x, y) => doc().addNode(active(), operation(x, y)),
  moveNode: (id, x, y) => doc().moveNode(active(), id, x, y),
  removeNode: id => doc().removeNode(active(), id),
  connect: (from, to) =>
    doc().connect(active(), { node: from, port: 'output' }, { node: to, port: 'input-a' }),
  step(direction) {
    words.applyHistoryStep(direction);
    words.showActiveSheet();
  },
  flush: words.flushHistory,
};

it('holds a calculator’s frames as the model does, through undo, sheets and saves', () => {
  framesModel(side, seed => new Rng(seed), {
    first: Number(process.env.FRAMES_MODEL_FIRST ?? 1),
    seeds: Number(process.env.FRAMES_MODEL_SEEDS ?? 40),
  });
});
