/** The document open in Words, for the agents' server and the host (features/agents) */
import i18n from 'i18next';
import { parseDocument, serializeDocument, type SheetV2 } from '@shared/format/words';
import { portKey } from '@shared/domain/edges';
import { fromDocument, type DocumentData } from '@shared/tools/words/edit/sheets';
import { agentStepName } from '@features/agents/step-name';
import { sameData } from '@shared/utils/same-data';
import { drawnSizes } from '@features/agents/drawn-sizes';
import { isClaimed, provideOpenDocument, type LiveDocument } from '@features/agents/open-documents';
import { saveWordsAsUser, saveWordsDocument } from '@features/tools/words/save-document';
import {
  closeDocument,
  commitHistoryTyping,
  historyActionLabel,
  historyBusy,
  historyContentNow,
  isBlankDocument,
  recordAgentStep,
  setActiveSheet,
  undoAgentStep,
  useCalculatorStore,
  useDocumentStore,
  useHistoryStore,
  useViewStateStore,
  wordsDocumentLoad,
} from '@/words/stores';
import { shownCanvas, shownSheet } from '@/words/features/calculator/export/shown-sheet';
import { sheetFit } from '@/words/stores/sheet-fit';
import { sameDocument } from '@/words/stores/document/change';

const same = <T>(now: T | undefined, next: T): T => (now && sameData(now, next) ? now : next);

/** The sheet an agent's content has, with what is the same in it as the objects there are */
function kept(now: SheetV2 | undefined, next: SheetV2): SheetV2 {
  if (now?.type !== 'calculator' || next.type !== 'calculator') return same(now, next);
  const nodes = new Map(now.nodes.map(node => [node.id, node]));
  const edges = new Map(now.edges.map(edge => [portKey(edge.to), edge]));
  return {
    ...next,
    nodes: next.nodes.map(node => same(nodes.get(node.id), node)),
    edges: next.edges.map(edge => same(edges.get(portKey(edge.to)), edge)),
  };
}

/** Shows a sheet with nodes of it in view and selected; `missing`, changing nothing, without them */
export function showWordsNodes(id: string, ids: readonly string[]): 'missing' | null {
  const sheet = useDocumentStore.getState().sheets[id];
  if (!sheet) return 'missing';
  const nodes = new Set(sheet.type === 'calculator' ? sheet.nodes.map(node => node.id) : []);
  if (!ids.every(node => nodes.has(node))) return 'missing';
  setActiveSheet(id);
  for (const node of ids) useCalculatorStore.getState().bringNodeToFront(node);
  if (ids.length) {
    useCalculatorStore.setState({ selected: [...ids] });
    sheetFit.showNodes(ids);
  }
  return null;
}

const live: LiveDocument<DocumentData> = {
  content() {
    commitHistoryTyping();
    return historyContentNow();
  },
  same: sameDocument,
  copy() {
    const store = useDocumentStore.getState();
    const { activeSheetId } = useViewStateStore.getState();
    const shown = activeSheetId === null ? undefined : store.sheets[activeSheetId];
    const sizes = shown?.type === 'calculator' ? drawnSizes(shown.id, shown.nodes) : null;
    const content = serializeDocument(store.getDocument());
    return { content, entries: {}, files: [], ...(sizes ? { sizes } : {}) };
  },
  busy: () => historyBusy() || useCalculatorStore.getState().connectionState !== null,
  refuses: () => null,
  apply(content, agent) {
    const read = parseDocument(content);
    if (!read.success) return i18n.t('messages.document.load.invalidStructure', { tool: 'Words' });
    const { sheets, sheetOrder } = fromDocument(read.document);
    const now = historyContentNow();
    return recordAgentStep(
      {
        sheets: Object.fromEntries(sheetOrder.map(id => [id, kept(now.sheets[id], sheets[id])])),
        sheetOrder,
      },
      (before, after) => agentStepName(agent, before.sheets, after.sheets)
    );
  },
  lastStep() {
    const { undo } = useHistoryStore.getState();
    return undo ? { id: undo.id, name: historyActionLabel(undo.name) } : null;
  },
  undo: undoAgentStep,
  show(id, ids, monitor) {
    if (!monitor) return showWordsNodes(id, ids);
    const sheet = useDocumentStore.getState().sheets[id];
    const has = (node: string) =>
      sheet?.type === 'calculator' && sheet.nodes.some(n => n.id === node);
    return sheet && ids.every(has) ? 'notMonitor' : 'missing';
  },
  drawing: {
    nodes(id) {
      const sheet = useDocumentStore.getState().sheets[id];
      if (!sheet) return 'missing';
      return sheet.type === 'calculator' ? sheet.nodes.map(node => node.id) : 'number';
    },
    isShown: id => useViewStateStore.getState().activeSheetId === id,
    holds: () => false,
    visit(id) {
      const { activeSheetId } = useViewStateStore.getState();
      const { sheetId, nodeZIndexStack, selected } = useCalculatorStore.getState();
      const keptFit = sheetFit.keep();
      const load = wordsDocumentLoad();
      setActiveSheet(id);
      return () => {
        if (wordsDocumentLoad() !== load) return;
        useCalculatorStore.getState().setSheet(sheetId);
        setActiveSheet(activeSheetId);
        useCalculatorStore.setState({ nodeZIndexStack, selected });
        keptFit();
      };
    },
    // Every value is there with the sheet
    waits: () => false,
    exported: () => shownCanvas.engine && shownSheet(shownCanvas.engine),
  },
  hasFile: () => useViewStateStore.getState().file?.path !== undefined,
  save: path => saveWordsDocument(path ?? undefined),
  saveAsUser: () => saveWordsAsUser(),
  close() {
    closeDocument();
    return Promise.resolve(null);
  },
};

provideOpenDocument('words', {
  live: live as LiveDocument,
  read() {
    const { file, isUnsaved, activeSheetId } = useViewStateStore.getState();
    const { sheets, sheetOrder } = useDocumentStore.getState();
    // The new document Words opens with isn't one until somebody touches it; an example is
    if (!file || (isBlankDocument() && !isClaimed('words', wordsDocumentLoad()))) return null;
    return {
      load: wordsDocumentLoad(),
      name: file.name,
      path: file.path ?? null,
      sheets: sheetOrder.map(id => ({ id, name: sheets[id].displayName })),
      ...(activeSheetId === null ? {} : { shown: activeSheetId }),
      unsaved: isUnsaved,
    };
  },
  load: wordsDocumentLoad,
  subscribe(changed) {
    // A save gives the store the file anew, also when it is the same one
    useViewStateStore.subscribe((now, before) => {
      if (now.file !== before.file || now.isUnsaved !== before.isUnsaved) changed();
    });
  },
});
