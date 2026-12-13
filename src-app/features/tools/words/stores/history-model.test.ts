/**
 * A seeded model test of Words' undo: mixed edits of two calculators and two number sheets, sheets
 * closed and added, sheets switched, views moved, undos, redos and saves, against a model that keeps
 * each state as text. At every point the document, the sheet shown, the views and the unsaved mark
 * are the model's. At the end all is undone and redone, step by step.
 */
import '@i18n';
import { serializeDocument } from '@shared/format/words';
import { useDocumentStore } from './document-store';
import {
  applyHistory,
  flushHistory,
  HISTORY_LIMIT,
  historySnapshot,
  useHistoryStore,
} from './history';
import { ACTIONS, calculatorSheet, loadHistorySheets, type ActionRow } from './history-test-utils';
import './persistence';
import { addSheet, markSaved, openDocument, removeSheet, setActiveSheet } from './sheet-actions';
import { useViewStateStore } from './view-state-store';

const SEEDS = Number(process.env.WORDS_HISTORY_SEEDS ?? 12);
const FIRST = Number(process.env.WORDS_HISTORY_FIRST ?? 1);
const EVENTS = 500;
const FILE = { name: 'Model.words.bineye', path: 'C:\\Model.words.bineye' };

function random(seed: number): (below: number) => number {
  let state = seed;
  return below => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below);
  };
}

const doc = () => useDocumentStore.getState();
const view = () => useViewStateStore.getState();

interface FileSheet {
  id: string;
  zoom?: number;
  pan?: unknown;
}

/** The document as its file has it, but for where the calculators are looked at */
function contentText(): string {
  const file = JSON.parse(serializeDocument(doc().getDocument())) as { sheets: FileSheet[] };
  for (const sheet of file.sheets) {
    delete sheet.zoom;
    delete sheet.pan;
  }
  return JSON.stringify(file);
}

/** How a sheet is looked at: its pan and zoom, or its focus and scroll */
function viewText(id: string): string {
  const sheet = doc().sheets[id];
  return JSON.stringify(
    sheet.type === 'calculator' ? { zoom: sheet.zoom, pan: sheet.pan } : view().sheets[id]
  );
}

const ROWS = Object.entries(ACTIONS).flatMap(([name, row]) =>
  // Sheets are added and closed as the interface does it, with their views
  row && name !== 'addSheet' && name !== 'removeSheet' ? [row as ActionRow] : []
);

class Model {
  before: { text: string; shown: string | null }[] = [];
  after: { text: string; shown: string | null }[] = [];
  saved: string | undefined;
  /** The last look at each sheet, also the closed ones */
  views = new Map<string, string>();
  at = 0;
  text: string;
  shown: string | null;

  constructor() {
    this.text = contentText();
    this.shown = view().activeSheetId;
    this.saved = this.text;
  }

  /** The document may have changed: a step, if it did */
  step(shownBefore: string | null): void {
    const text = contentText();
    if (text !== this.text) {
      this.before = [...this.before.slice(0, this.at), { text: this.text, shown: shownBefore }];
      this.after = [...this.after.slice(0, this.at), { text, shown: view().activeSheetId }];
      if (this.before.length > HISTORY_LIMIT) {
        this.before.shift();
        this.after.shift();
      }
      this.at = this.before.length;
    }
    this.text = text;
    this.shown = view().activeSheetId;
    this.look();
  }

  look(): void {
    for (const id of doc().sheetOrder) this.views.set(id, viewText(id));
  }

  go(direction: 'undo' | 'redo'): void {
    const target = direction === 'undo' ? this.before[this.at - 1] : this.after[this.at];
    expect(applyHistory(direction)).toBe(Boolean(target));
    if (!target) return;
    this.at += direction === 'undo' ? -1 : 1;
    this.text = target.text;
    this.shown = target.shown;
  }

  check(): void {
    expect(contentText()).toBe(this.text);
    expect(view().activeSheetId).toBe(this.shown);
    expect(view().isUnsaved).toBe(this.text !== this.saved);
    expect(Boolean(useHistoryStore.getState().undo)).toBe(this.at > 0);
    expect(Boolean(useHistoryStore.getState().redo)).toBe(this.at < this.before.length);
    for (const id of doc().sheetOrder) {
      const sheet = doc().sheets[id];
      const seen = JSON.parse(viewText(id)) as { focusedBlock?: object | null };
      const last = JSON.parse(this.views.get(id) ?? '{}') as typeof seen;
      // A word the resolution has no more is not focused
      if (sheet.type === 'number' && !seen.focusedBlock) delete last.focusedBlock;
      expect(seen).toMatchObject(last);
    }
    this.look();
  }
}

const tick = () => new Promise<void>(resolve => queueMicrotask(() => queueMicrotask(resolve)));
/** The step closes by itself, or whatever comes next closes it */
const settle = async (how: number) => (how ? tick() : flushHistory());

async function run(seed: number): Promise<void> {
  const below = random(seed);
  loadHistorySheets();
  openDocument(doc().getDocument(), FILE);
  setActiveSheet('ca');
  await tick();
  const model = new Model();
  model.look();
  let label = 0;

  for (let event = 0; event < EVENTS; event++) {
    const shown = view().activeSheetId;
    const order = doc().sheetOrder;
    const roll = below(100);
    if (roll < 58) {
      const row = ROWS[below(ROWS.length)];
      const on = order.filter(id => row.on === 'document' || doc().sheets[id].type === row.on);
      if (on.length) row.change(on[below(on.length)], below(40));
      await settle(below(2));
      model.step(shown);
    } else if (roll < 63 && order.length > 1) {
      removeSheet(order[below(order.length)]);
      await settle(below(2));
      model.step(shown);
    } else if (roll < 67 && order.length < 7) {
      if (below(2)) addSheet('number');
      else {
        const id = addSheet('calculator');
        doc().addSheet(calculatorSheet(id, `Added ${++label}`, 'na'));
      }
      await settle(below(2));
      model.step(shown);
    } else if (roll < 72) {
      setActiveSheet(order[below(order.length)]);
      await settle(below(2));
      model.step(view().activeSheetId);
    } else if (roll < 77) {
      const id = order[below(order.length)];
      if (doc().sheets[id].type === 'calculator')
        doc().setViewport(id, 1 + below(4) / 4, { x: below(500), y: below(500) });
      else {
        view().setVerticalScroll(id, below(900));
        view().setFocusedBlock(id, { type: 'integer', bits: 8, index: 0 });
      }
      await settle(below(2));
      model.step(shown);
    } else if (roll < 81) {
      const content = historySnapshot();
      const text = contentText();
      // An edit made while the file was written isn't in it
      const late = below(3) === 0 && doc().sheets[order[0]];
      if (late) doc().renameSheet(order[0], `Late ${++label}`);
      markSaved(FILE, content);
      await tick();
      model.saved = text;
      model.step(shown);
    } else {
      for (let i = below(6); i >= 0; i--) {
        model.go(roll < 92 ? 'undo' : 'redo');
        model.check();
      }
    }
    model.check();
  }

  const all = (direction: 'undo' | 'redo') => {
    for (let i = 0; i <= HISTORY_LIMIT; i++) {
      model.go(direction);
      model.check();
    }
  };
  all('redo');
  all('undo');
  expect(model.at).toBe(0);
  all('redo');
  expect(model.at).toBe(model.before.length);
}

it.each(Array.from({ length: SEEDS }, (_, i) => FIRST + i))(
  'the document, the sheet shown, the views and the unsaved mark follow the model (seed %i)',
  run
);
