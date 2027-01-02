/**
 * BitsMixer's own Open: the platform's dialog for `*.bitsmixer.bineye`, then the document. A
 * Words document picked here is refused with a line saying so (the app's Open, Words' toolbar,
 * routes either kind: open-request.ts).
 */
import i18n from 'i18next';
import { parseManifest } from '@shared/format/bitsmixer';
import { definitionsOf } from '@shared/format/bitsmixer/chains';
import { BITSMIXER_EXTENSION, BITSMIXER_MIMETYPE } from '@shared/format/bitsmixer/schema';
import type { DesktopBindings } from '@shared/host/bindings';
import { madeWithSecrets } from '@shared/tools/bitsmixer/projection/secret';
import { loadChainTexts } from '@shared/tools/bitsmixer/projection/inline-data';
import { ask } from '@shared/ui/dialog-system/ask';
import { showSnack } from '@shared/ui/snack';
import { baseName } from '@shared/utils/path';
import {
  kindOfFile,
  kindOfPath,
  PlaceTaken,
  provideUnsavedDocument,
  takeOpenRequests,
  type OpenRequest,
} from '@features/tools/bitsmixer/open-request';
import { drawnSizes } from '@features/agents/drawn-sizes';
import { noteGivenSources, putAgentContent, undoAgentStep } from './agent-content';
import { docErrorText } from './document-errors';
import { closeDocument } from './close-document';
import { documents } from './document';
import { flushInputs, inputsWait } from './input-flush';
import { KeptUnread } from './reopen-reason';
import { useDocStore, type DocState } from '@/bitsmixer/stores/doc-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { sheetFit } from '@/bitsmixer/stores/sheet-fit';
import { heldActive, useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { factsOf } from '@/bitsmixer/stores/replies';
import { showOnSheet } from '@/bitsmixer/features/sheets/bitsmixer-sheet/show-on-sheet';
import { shownCanvas, shownSheet } from '@/bitsmixer/features/sheets/bitsmixer-sheet/shown-sheet';
import { leaveForNow, useOpenChain } from '@/bitsmixer/stores/open-chain';
import {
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

const sheetNow = (sheet: string) => {
  const { activeId, held } = useSheetsStore.getState();
  return sheet === activeId ? heldActive() : held[sheet];
};

/** Why a save couldn't be made, in the app's words */
const ended = (save: Promise<void>): Promise<string | null> =>
  save.then(
    () => null,
    error => {
      useDocStore.getState().set({ busy: null, progress: null });
      return docErrorText(error);
    }
  );

const isReplyCovered = (request: string): boolean =>
  factsOf(request).kept?.reply.covered !== undefined;

const live: LiveDocument<HistorySnapshot> = {
  content() {
    flushInputs();
    commitHistoryTyping();
    return historyContentNow();
  },
  same: sameHistoryContent,
  copy() {
    noteGivenSources();
    const shown = useSheetStore.getState();
    // How large a node is tells whether what is made with a secret failed
    const secret = madeWithSecrets(shown, isReplyCovered);
    // With a definition open over it, the tab's own nodes aren't drawn
    const sizes = useOpenChain.getState().levels.length
      ? null
      : drawnSizes(
          useSheetsStore.getState().activeId,
          shown.nodes.filter(({ id }) => !secret.has(id))
        );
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
  loads(content) {
    // Most documents have no chain: they aren't read twice
    if (!content.includes('"chains"')) return null;
    const parsed = parseManifest(content);
    return parsed.success ? loadChainTexts(definitionsOf(parsed.manifest)) : null;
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
  undo: undoAgentStep,
  show(sheet, ids, monitor) {
    const { tabs } = useSheetsStore.getState();
    if (!tabs.some(tab => tab.id === sheet)) return 'missing';
    const { nodes } = sheetNow(sheet);
    const found = ids.map(id => nodes.find(node => node.id === id));
    if (found.includes(undefined)) return 'missing';
    if (monitor && !(found.length === 1 && isSidebarMonitor(found[0]))) return 'notMonitor';
    showOnSheet(sheet, ids);
    if (monitor) showInSidebar(ids[0]);
    return null;
  },
  drawing: {
    nodes(sheet) {
      const { tabs } = useSheetsStore.getState();
      if (!tabs.some(tab => tab.id === sheet)) return 'missing';
      return sheetNow(sheet).nodes.map(node => node.id);
    },
    secret: sheet => madeWithSecrets(sheetNow(sheet), isReplyCovered),
    isShown: sheet =>
      useSheetsStore.getState().activeId === sheet && !useOpenChain.getState().levels.length,
    // A run would start again, also one the user stopped
    holds: () => runtime.working || Object.keys(useEngineStore.getState().cancelled).length > 0,
    visit(sheet) {
      const { activeId, documentLoad } = useSheetsStore.getState();
      const { selected } = useSheetStore.getState();
      const keptFit = sheetFit.keep();
      const reopen = leaveForNow();
      useSheetsStore.getState().select(sheet);
      return () => {
        if (useSheetsStore.getState().documentLoad !== documentLoad) return;
        useSheetsStore.getState().select(activeId);
        reopen();
        useSheetStore.setState({ selected });
        keptFit();
      };
    },
    waits: () => runtime.working,
    exported: () => shownCanvas.engine && shownSheet(shownCanvas.engine),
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
    // The command line's was looked at already, and the tool waits for it to open or fail
    if (!r.atStartup && (await kindOfPath(r.path)) === 'words') return refuseWords();
    return unlessUnread(r, withoutKept =>
      documents.openPath(r.path, r.asked, {
        atStartup: r.atStartup,
        isFree: r.isFree,
        withoutKept,
      })
    );
  }
  if ((await kindOfFile(r.file)) === 'words') return refuseWords();
  return unlessUnread(r, withoutKept => documents.openFile(r.file, r.handle, r.asked, withoutKept));
}

/** Asks before the unsaved changes kept of a document, which can't be read, are given up */
export async function askWithoutKept(name: string): Promise<boolean> {
  return (
    (await ask({
      title: i18n.t('tools.bitsmixer.document.keptUnread'),
      content: i18n.t('tools.bitsmixer.document.withoutKept', { name }),
      icon: 'warning',
      buttons: [
        { label: i18n.t('tools.bitsmixer.document.openWithout'), value: true, color: 'danger' },
      ],
      cancel: i18n.t('ui.cancel'),
    })) === true
  );
}

/** Opens a file; when the unsaved changes kept of it can't be read, the user may go without them */
async function unlessUnread(
  r: Extract<OpenRequest, { path: string } | { file: File }>,
  open: (withoutKept: boolean) => Promise<void>
): Promise<void> {
  try {
    await open(false);
  } catch (error) {
    // An agent is told; a newer BinEye reads them still
    if (!(error instanceof KeptUnread) || error.isNewer || r.told) throw error;
    if (await askWithoutKept('path' in r ? baseName(r.path) : r.file.name)) await open(true);
  }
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
        if (error instanceof PlaceTaken) return r.told?.({ replaced: true });
        const text = docErrorText(error);
        const message = r.told ? {} : { message: { kind: 'error' as const, text } };
        useDocStore.getState().set({ busy: null, ...message });
        r.told?.(text);
      }
    )
  );
}
