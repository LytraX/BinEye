/**
 * BitsMixer's own Open: the platform's dialog for `*.bitsmixer.bineye`, then the document. A
 * Words document picked here is refused with a line saying so (the app's Open, Words' toolbar,
 * routes either kind: open-request.ts).
 */
import i18n from 'i18next';
import { BITSMIXER_EXTENSION, BITSMIXER_MIMETYPE } from '@shared/format/bitsmixer/schema';
import type { DesktopBindings } from '@shared/host/bindings';
import { showSnack } from '@shared/ui/snack';
import {
  kindOfFile,
  kindOfPath,
  provideUnsavedDocument,
  takeOpenRequests,
  type OpenRequest,
} from '@features/tools/bitsmixer/open-request';
import type { DocumentCopy } from '@shared/mcp/app/messages';
import { noteGivenSources, putAgentContent } from './agent-content';
import { docErrorText } from './document-errors';
import { closeDocument } from './close-document';
import { documents } from './document';
import { flushInputs, inputsWait } from './input-flush';
import { useDocStore, type DocState } from '@/bitsmixer/stores/doc-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { sheetFit } from '@/bitsmixer/stores/sheet-fit';
import { heldActive, useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { goTo, useOpenChain } from '@/bitsmixer/stores/open-chain';
import {
  applyHistoryStep,
  commitHistoryTyping,
  historyActionLabel,
  historyBusy,
  historyContentNow,
  sameHistoryContent,
  useHistoryStore,
  type HistorySnapshot,
} from '@/bitsmixer/stores/history';
import { isSidebarMonitor, showInSidebar } from '@/bitsmixer/features/sidebar/sidebar';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { isClaimed, provideOpenDocument, type LiveDocument } from '@features/agents/open-documents';
import { loadMarked, onLoadMark } from '@utils/load-marks';
import { hasFilePickers } from './web-storage';

provideUnsavedDocument(() => {
  if (!loadMarked('doc-restored') || documents.restoreFailed) return undefined;
  if (useDocStore.getState().closing) return null;
  return documents.unsavedChanges() ? useDocStore.getState().name : null;
});

/** What `read` goes by, and each save */
const READ = [
  'path',
  'lastWrite',
  'closing',
  'reopen',
  'busy',
  'isNew',
  'dirty',
] as const satisfies readonly (keyof DocState)[];

/** Why a save couldn't be made, in the app's words */
const ended = (save: Promise<void>): Promise<string | null> =>
  save.then(
    () => null,
    error => {
      useDocStore.getState().set({ busy: null, progress: null });
      return docErrorText(error);
    }
  );

const live: LiveDocument<HistorySnapshot> = {
  content() {
    flushInputs();
    commitHistoryTyping();
    return historyContentNow();
  },
  same: sameHistoryContent,
  copy() {
    noteGivenSources();
    const sizes = drawnSizes();
    return { ...documents.copyNow(), ...(sizes ? { sizes } : {}) };
  },
  busy: () =>
    historyBusy() ||
    inputsWait() ||
    useSheetStore.getState().connectionState !== null ||
    useDocStore.getState().busy !== null,
  refuses() {
    const { hostMatch } = useDocStore.getState();
    if (hostMatch === 'same') return null;
    // The host notice's words (host-notice.tsx)
    const which = hostMatch === 'older' ? 'older' : 'newer';
    return `${i18n.t(`tools.bitsmixer.document.host.${which}`)} ${i18n.t('tools.bitsmixer.document.host.off')}`;
  },
  apply: (content, agent) =>
    putAgentContent(content, agent, {
      runtimeOf: ref => documents.runtimeOf(ref),
      forget: source => documents.forget(source),
    }),
  lastStep() {
    const { undo } = useHistoryStore.getState();
    return undo ? { id: undo.id, name: historyActionLabel(undo.name) } : null;
  },
  undo: step => void applyHistoryStep('undo', step),
  show(sheet, ids, monitor) {
    const { tabs, activeId, held } = useSheetsStore.getState();
    if (!tabs.some(tab => tab.id === sheet)) return 'missing';
    const { nodes } = sheet === activeId ? heldActive() : held[sheet];
    const found = ids.map(id => nodes.find(node => node.id === id));
    if (found.includes(undefined)) return 'missing';
    if (monitor && !(found.length === 1 && isSidebarMonitor(found[0]))) return 'notMonitor';
    goTo(0);
    useSheetsStore.getState().select(sheet);
    ids.forEach((id, i) => {
      useSheetStore.getState().bringToFront(id);
      useSheetStore.getState().select(id, i > 0);
    });
    if (ids.length) sheetFit.showNodes(ids);
    if (monitor) showInSidebar(ids[0]);
    return null;
  },
  hasFile: () => useDocStore.getState().hasFile,
  save: path => ended(documents.saveTo(path)),
  async saveAsUser() {
    const failure = await ended(documents.save());
    if (failure !== null) showSnack(failure, { variant: 'error' });
    return failure === null && !useDocStore.getState().dirty;
  },
  close: closeDocument,
};

/** The sizes of the nodes drawn now: those of the tab shown, with no definition open over it */
function drawnSizes(): DocumentCopy['sizes'] | null {
  if (useOpenChain.getState().levels.length) return null;
  const sizes: Record<string, [number, number]> = {};
  for (const { id } of useSheetStore.getState().nodes) {
    const drawn = document.getElementById(`calc-node-${id}`);
    if (drawn?.offsetWidth && drawn.offsetHeight)
      sizes[id] = [drawn.offsetWidth, drawn.offsetHeight];
  }
  return Object.keys(sizes).length ? { [useSheetsStore.getState().activeId]: sizes } : null;
}

/** The nodes selected on the tab shown; a definition open over it shows nodes of its own */
function selectedNodes(): { id: string; name: string }[] {
  if (useOpenChain.getState().levels.length) return [];
  const { nodes, selected } = useSheetStore.getState();
  const chosen = new Set(selected);
  return nodes.flatMap(node =>
    chosen.has(node.id) ? [{ id: node.id, name: nodeTitle(node) }] : []
  );
}

provideOpenDocument('bitsmixer', {
  live: live as LiveDocument,
  read() {
    const { name, path, dirty, isNew, closing, reopen } = useDocStore.getState();
    const { tabs, activeId, documentLoad } = useSheetsStore.getState();
    // While the last session's document is on its way, or stays away, the sheet shown isn't one
    if (!loadMarked('doc-restored') || documents.restoreFailed || closing || reopen) return null;
    // A new document nobody touched is what stands where none is open
    const blank = tabs.length === 1 && !useSheetStore.getState().nodes.length;
    if (isNew && !dirty && blank && !isClaimed('bitsmixer', documentLoad)) return null;
    return {
      load: documentLoad,
      name,
      path,
      sheets: tabs.map(({ id, displayName }) => ({ id, name: displayName })),
      shown: activeId,
      selected: selectedNodes(),
      // Not `unsavedChanges`, which closes the step of someone who is typing or dragging
      unsaved: dirty || inputsWait(),
    };
  },
  holds() {
    const { hostMatch, closing, reopen } = useDocStore.getState();
    return hostMatch !== 'same' || closing || reopen !== null || documents.restoreFailed;
  },
  load: () => useSheetsStore.getState().documentLoad,
  opening: () =>
    (!loadMarked('doc-restored') && useDocStore.getState().hostMatch === 'same') ||
    useDocStore.getState().busy === 'opening',
  subscribe(changed) {
    useDocStore.subscribe((now, before) => {
      if (READ.some(field => now[field] !== before[field])) changed();
    });
    // The restore sets the path first, and is over only with this
    onLoadMark(stage => stage === 'doc-restored' && changed());
  },
});

function refuseWords(): void {
  useDocStore.getState().set({
    message: { kind: 'error', text: i18n.t('tools.bitsmixer.document.errors.invalidStructure') },
  });
}

/** Opens what a request names (the app's Open, the start screen's, or this tool's) */
export async function openRequest(r: OpenRequest): Promise<void> {
  if ('new' in r) return documents.newDocument(r.sheet);
  if ('example' in r) return documents.openExample(r.example, r.document);
  if ('path' in r) {
    if ((await kindOfPath(r.path)) === 'words') return refuseWords();
    return documents.openPath(r.path, r.asked, r.atStartup);
  }
  if ((await kindOfFile(r.file)) === 'words') return refuseWords();
  return documents.openFile(r.file, r.handle, r.asked);
}

/** The Open button: the dialog, then the document */
export async function openDocumentDialog(): Promise<void> {
  if (documents.host === 'desktop') {
    const w = globalThis as unknown as Partial<DesktopBindings>;
    if (!w.showOpenDialog) return;
    const r = await w.showOpenDialog(
      i18n.t('tools.bitsmixer.document.fileType'),
      `*${BITSMIXER_EXTENSION}`
    );
    if (!r.success || !r.path) return;
    // The toolbar's Open: asked first (doc-bar's confirmLeave)
    return openRequest({ path: r.path, asked: true });
  }
  if (hasFilePickers()) {
    let handle: FileSystemFileHandle;
    try {
      [handle] = await window.showOpenFilePicker({
        multiple: false,
        types: [
          {
            description: i18n.t('tools.bitsmixer.document.fileType'),
            accept: { [BITSMIXER_MIMETYPE]: ['.bineye'] },
          },
        ],
      });
    } catch {
      return; // cancelled
    }
    return openRequest({ file: await handle.getFile(), handle, asked: true });
  }
  // Firefox and Safari: a file input
  const file = await new Promise<File | null>(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = `${BITSMIXER_EXTENSION},.bineye`;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
  if (file) return openRequest({ file, handle: null, asked: true });
}

/** The tool takes the app's Open requests once its document has started; resolves as they do */
export function listenForOpenRequests(): Promise<void> {
  return takeOpenRequests(r =>
    openRequest(r).then(
      () => r.told?.(null),
      error => {
        const text = docErrorText(error);
        const message = r.told ? {} : { message: { kind: 'error' as const, text } };
        useDocStore.getState().set({ busy: null, ...message });
        r.told?.(text);
      }
    )
  );
}
