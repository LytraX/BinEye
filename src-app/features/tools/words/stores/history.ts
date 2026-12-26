/**
 * Words' undo and redo, on the app's history (`features/history`). Its content is the document as
 * the document store holds it: the states are immutable and share what didn't change, so a step is
 * two references. A calculator's pan and zoom aren't content. A step is made from the document
 * before and after a change (`describeChange`), and belongs to the sheet that was shown.
 *
 * In VS Code the text document has the undo, so no step is kept here: only when one closes matters
 * (`onStepClosed`), as that is when the document is sent.
 * Spec: docs/en/architecture/STATE_MANAGEMENT.md ("Undo and redo").
 */
import i18n from 'i18next';
import type { SheetV2 } from '@shared/format/words';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { SheetId } from '@shared/tools/words/domain/sheet';
import { defaultSheetView } from '@shared/format/session';
import { portKey } from '@shared/domain/edges';
import { selectionAfterStep } from '@features/node-canvas/canvas/selection';
import { createHistory, type HistoryDirection } from '@features/history/history';
import { isVSCode } from '@utils/system';
import { nodeTitle } from '@shared/tools/words/node-titles';
import { useBitsStore } from './bits-store';
import { useCalculatorStore } from './calculator-store';
import { closedSheetView, closedViewport, keepClosedView } from './closed-views';
import { selectNumberSheet, useDocumentStore, type DocumentData } from './document-store';
import {
  describeChange,
  sameDocument,
  sameToTheReader,
  type ChangeAction,
} from './document/change';
import { hasWord } from '@shared/tools/words/edit/number-sheet';
import { flushPendingViews } from './pending-views';
import { useViewStateStore } from './view-state-store';

export const HISTORY_LIMIT = 200;

interface StepName {
  /** `agent`: an agent's, and its name is all in `subject` */
  action: ChangeAction | 'agent';
  subject?: string;
}

interface Where {
  /** The sheets shown before and after */
  from: SheetId | null;
  to: SheetId | null;
  /** The shown calculator's nodes it's about */
  nodes: string[];
  /** What an undo and a redo of it select */
  selects: Record<HistoryDirection, string[]>;
}

const NO_SELECTION: Where['selects'] = { undo: [], redo: [] };

interface Seen {
  content: DocumentData;
  shown: SheetId | null;
}

function capture(): Seen {
  const { sheets, sheetOrder } = useDocumentStore.getState();
  return {
    content: { sheets, sheetOrder },
    shown: useViewStateStore.getState().activeSheetId,
  };
}

function describe(before: Seen, after: Seen): { name: StepName } & Where {
  const change = describeChange(before.content, after.content, after.shown);
  const { action, subject, nodes, own } = change;
  return {
    name: {
      action,
      subject:
        typeof subject === 'object'
          ? titleOf(subject.node as CalculatorNode, subject.document)
          : subject,
    },
    from: before.shown,
    to: after.shown,
    nodes,
    selects: selectionAfterStep(own),
  };
}

function titleOf(node: CalculatorNode, document: DocumentData): string {
  const linked = node.type === 'number' ? selectNumberSheet(document, node.refId) : null;
  return nodeTitle(node, linked?.displayName);
}

const core = createHistory<Seen, DocumentData, StepName, Where>({
  capture,
  same: sameToTheReader,
  sameAsSaved: sameDocument,
  limit: isVSCode ? 0 : HISTORY_LIMIT,
  describe,
  // A field's typing that writes as it goes: what it changes isn't known yet
  describeTyping: (_field, { content, shown }) => ({
    name: { action: 'edit', subject: shown ? content.sheets[shown]?.displayName : undefined },
    from: shown,
    to: shown,
    nodes: [],
    selects: NO_SELECTION,
  }),
  restore(step, direction) {
    const nodes =
      direction === 'undo'
        ? restore(step.before, step.from, step.nodes)
        : restore(step.after, step.to, step.nodes);
    const selected = step.selects[direction].filter(id => nodes.includes(id));
    useCalculatorStore.setState({ selected });
    return nodes;
  },
  closed: changed => {
    settleUnsaved();
    for (const fn of closeListeners) fn(changed);
  },
});

const closeListeners = new Set<(changed: boolean) => void>();

export const useHistoryStore = core.useStore;
export const flushHistory = core.flush;
/** Keeps one step open over a gesture (see the history's `hold`) */
export const holdHistory = core.hold;
export const historyTyping = core.startTyping;
export const finishHistoryTyping = core.finishTyping;
export const commitHistoryTyping = core.commitTyping;
/** The document as it is now, with no step closed or made */
export const historyContentNow = (): DocumentData => capture().content;
/** A field is typed in, a press is held: the step under way is the user's */
export const historyBusy = core.busy;
export const historyTypingTarget = core.typingTarget;
export const historyChanges = core.changes;
export const applyHistory = core.apply;
export const applyHistoryStep = core.applyStep;
/** The document as it is now, for `markHistorySaved` once it's written to the file */
export const historySnapshot = core.snapshot;
/** Called with the shown calculator's nodes a step that was undone or redone is about */
export const onHistoryRestore = core.onRestore;

/** A new node's place, known once it's measured, belongs to the step that added it */
export function finishHistoryPlacement(id: string, place: () => void): void {
  const shown = useViewStateStore.getState().activeSheetId;
  const nodeIn = ({ sheets }: DocumentData) => {
    const sheet = shown ? sheets[shown] : undefined;
    return sheet?.type === 'calculator' && sheet.nodes.some(node => node.id === id);
  };
  if (!core.amend(step => nodeIn(step.after) && !nodeIn(step.before), place)) place();
}

/** Called when what was open closes, with whether the document changed */
export function onStepClosed(fn: (changed: boolean) => void): () => void {
  closeListeners.add(fn);
  return () => closeListeners.delete(fn);
}

/** Another document is open: no steps. One whose file is unknown or older is never clean */
export function resetHistory({ unsaved }: { unsaved: boolean }): void {
  core.reset();
  if (unsaved) core.markSaved(undefined);
}

/** The file has `content` now; an edit that isn't a step yet is not in it either */
export function markHistorySaved(content: DocumentData): void {
  core.markSaved(content);
  if (!isVSCode) useViewStateStore.getState().setUnsaved(!sameDocument(content, capture().content));
}

/** The file has nothing of the document any more, so it can be saved again */
export function markFileEmptied(): void {
  core.markSaved(undefined);
  settleUnsaved();
}

/** The file's mark follows the document: undone back to what was saved, it's clean again */
function settleUnsaved(): void {
  // The text document has the mark in VS Code
  if (!isVSCode) useViewStateStore.getState().setUnsaved(core.dirty());
}

export function historyActionLabel({ action, subject }: StepName): string {
  if (action === 'agent') return subject ?? '';
  const name = i18n.t(`tools.words.history.${action}`);
  return subject ? `${name} ${subject}` : name;
}

/**
 * An agent's content in the place of the document's, as one step; the sheet shown stays where it
 * has it. Gives the step's number, or null when nothing differed
 */
export function recordAgentStep(
  content: DocumentData,
  name: (before: DocumentData, after: DocumentData) => string
): number | null {
  const shown = useViewStateStore.getState().activeSheetId;
  const step = core.record(
    () => void restore(content, shown, []),
    (before, after) => ({
      ...describe(before, after),
      name: { action: 'agent', subject: name(before.content, after.content) },
    })
  );
  return step?.id ?? null;
}

/** An agent's undo of its own step: the sheet shown stays, where the document still has it */
export function undoAgentStep(id: number): void {
  const { activeSheetId } = useViewStateStore.getState();
  core.applyStep('undo', id, ({ before }) => void restore(before, activeSheetId, []));
}

/** The sheet as the step holds it, seen as it is now, or as it was when it was closed */
export function seenAsNow(sheet: SheetV2, live: SheetV2 | undefined): SheetV2 {
  if (sheet.type !== 'calculator') return sheet;
  const view = live?.type === 'calculator' ? live : closedViewport(sheet.id);
  if (!view || (view.zoom === sheet.zoom && view.pan === sheet.pan)) return sheet;
  return { ...sheet, zoom: view.zoom, pan: view.pan };
}

/** Puts a document back and shows sheet `place`; gives the step's nodes that are on it */
function restore(
  content: DocumentData,
  place: SheetId | null,
  nodes: readonly string[]
): readonly string[] {
  flushPendingViews();
  const { sheets: live } = useDocumentStore.getState();
  const gone = Object.keys(live).filter(id => !content.sheets[id]);
  const returning = content.sheetOrder.filter(id => !live[id]);
  gone.forEach(keepClosedView);

  useDocumentStore.setState({
    sheets: Object.fromEntries(
      content.sheetOrder.map(id => [id, seenAsNow(content.sheets[id], live[id])])
    ),
    sheetOrder: content.sheetOrder,
  });

  const view = useViewStateStore.getState();
  gone.forEach(view.removeSheetView);
  for (const id of returning) {
    if (content.sheets[id].type === 'number')
      view.setSheetView(id, closedSheetView(id) ?? defaultSheetView());
  }
  dropLostFocus(live);

  const shown = place !== null && content.sheets[place] ? place : (content.sheetOrder[0] ?? null);
  // The sheet on the screen keeps its scroll, its place and its nodes' order
  if (shown !== view.activeSheetId) showSheet(shown);
  closeWhatIsGone();
  const sheet = shown === null ? undefined : content.sheets[shown];
  return sheet?.type === 'calculator'
    ? nodes.filter(id => sheet.nodes.some(node => node.id === id))
    : [];
}

/** Make a sheet active; its domain store gets it first, so both are in sync when views render */
export function showSheet(id: SheetId | null): void {
  const sheet = id ? useDocumentStore.getState().sheets[id] : undefined;
  if (sheet?.type === 'calculator') {
    useCalculatorStore.getState().setSheet(sheet.id);
  } else if (sheet?.type === 'number') {
    useBitsStore.getState().setSheet(sheet.id);
  }
  useViewStateStore.getState().setActiveSheet(id);
}

/** A focused word that went with its sheet's resolution since `previous` loses the focus */
export function dropLostFocus(previous: DocumentData['sheets']): void {
  const view = useViewStateStore.getState();
  for (const [id, { focusedBlock }] of Object.entries(view.sheets)) {
    const sheet = selectNumberSheet(useDocumentStore.getState(), id);
    const was = previous[id];
    if (!sheet || !focusedBlock || was?.type !== 'number') continue;
    if (sheet.intResolution === was.intResolution) continue;
    if (!hasWord(sheet.intResolution, focusedBlock.bits, focusedBlock.index))
      view.setFocusedBlock(id, null);
  }
}

/** A node's menu, a wire in the hand and a port's hover go with the node they're of */
export function closeWhatIsGone(): void {
  const { sheetId, moreMenu, hoveredPointId, connectionState, ...calculator } =
    useCalculatorStore.getState();
  const sheet = useDocumentStore.getState().sheets[sheetId];
  const ids = sheet?.type === 'calculator' ? sheet.nodes.map(node => node.id) : [];
  if (moreMenu.node && !ids.includes(moreMenu.node.id)) calculator.hideMoreMenu();
  if (connectionState && !ids.includes(connectionState.nodeId)) calculator.setConnectionState(null);
  if (hoveredPointId && !ids.some(node => hoveredPointId.startsWith(portKey({ node, port: '' }))))
    calculator.setHoveredPointId(null);
}

useDocumentStore.subscribe((state, previous) => {
  if (state.sheets !== previous.sheets || state.sheetOrder !== previous.sheetOrder) core.watch();
});
// Looking at another sheet: a step made next happened there
useViewStateStore.subscribe((state, previous) => {
  if (state.activeSheetId !== previous.activeSheetId) core.watch();
});
core.onChange((_step, restored) => {
  if (restored) settleUnsaved();
});
