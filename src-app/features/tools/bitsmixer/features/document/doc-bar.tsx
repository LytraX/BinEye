/**
 * The document's toolbar: the app's file row (`ui/file-toolbar`, Words' too). The web adds a quiet
 * mark, "Saved in the browser, not in the file", until the sheet is saved to a file
 * (bitsmixer-sources.md 5.4); a long save shows its progress; a refusal (an Open of a damaged or
 * newer sheet) is one line under the row, dismissed with its ×. VS Code has those lines alone.
 */
import { useState } from 'react';
import { historyButton } from '@features/history/history-buttons';
import { historyActionLabel, useHistoryStore } from '@/bitsmixer/stores/history';
import { hintProps } from '@ui/controls/hint-tooltip';
import { runHistory } from './history-controls';
import { Box, Typography } from '@mui/joy';
import { useTranslation } from 'react-i18next';
import { unsavedBitsMixerDocument } from '@features/tools/bitsmixer/open-request';
import { useDiscardQuestion } from '@features/tools/bitsmixer/use-discard-question';
import { useRecentMenu } from '@features/recent/use-recent-menu';
import { useCloseDocument } from '@features/tools/use-close-document';
import {
  FileToolbar,
  FileToolbarMessage,
  FileToolbarProgress,
} from '@ui/file-toolbar/file-toolbar';
import { FlatButton } from '@ui/controls/flat-button/flat-button';
import { closeDocument } from './close-document';
import { docErrorText } from './document-errors';
import { documents } from './document';
import { lockedLeftovers, unlockDocument } from '@/bitsmixer/features/secrets/in-document';
import { allowedServers } from '@/bitsmixer/features/request/allowed-servers';
import { useLibraryStore } from '@/bitsmixer/stores/library-store';
import { isWindowOf } from '@features/node-canvas/monitor-sidebar/sidebar-window-state';
import { useCopyCommands } from '@features/node-canvas/ui/use-copy-commands';
import { usePasteCommand } from '@features/node-canvas/ui/use-paste-command';
import {
  selectedNodes,
  sheetCopies,
} from '@/bitsmixer/features/sheets/bitsmixer-sheet/copied-nodes';
import { useSidebarWindow } from '@/bitsmixer/features/sidebar/sidebar-window-state';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { isScopedSource, useShownReadOnly } from '@/bitsmixer/stores/open-chain';
import { isEmbedded } from '@shared/format/bitsmixer/schema';
import { EMBED_CONFIRM_BYTES } from './embed-limits';
import { openDocumentDialog } from './open';
import { formatSize } from '@shared/utils/format-size';
import styles from './doc-bar.module.scss';

const isItsWindow = isWindowOf(useSidebarWindow);

/** Asks before a change that leaves the open document's changes behind; true to go on */
export function useConfirmLeave(): () => Promise<boolean> {
  const ask = useDiscardQuestion();
  return () => {
    const unsaved = unsavedBitsMixerDocument();
    return unsaved === null ? Promise.resolve(true) : ask(unsaved);
  };
}

/** What a button does; a failure is said under the row */
const run = (fn: () => Promise<void>) => () => {
  void fn().catch(error => {
    useDocStore.getState().set({
      busy: null,
      progress: null,
      message: { kind: 'error', text: docErrorText(error) },
    });
  });
};

export function DocBar() {
  // VS Code owns the document commands. Job progress and messages appear in place as needed.
  return documents.host === 'vscode' ? <VscodeLines /> : <DocRow />;
}

function useLines() {
  const { t } = useTranslation();
  const progress = useDocStore(s => s.progress);
  const message = useDocStore(s => s.message);
  const { waiting, discards, unlocks } = message ?? {};
  const askDiscard = useDiscardQuestion();
  const confirmLeave = useConfirmLeave();
  const libraryFailed = useLibraryStore(s => s.failed);
  const [dismissed, dismiss] = useState<string>();
  const libraryWarning = libraryFailed !== null && libraryFailed !== dismissed;
  if (!progress && !message && !libraryWarning) return null;
  return (
    <>
      {progress && <FileToolbarProgress done={progress.done} total={progress.total} />}
      {libraryWarning && (
        <FileToolbarMessage
          kind="error"
          text={t('tools.bitsmixer.library.readFailed', { reason: libraryFailed })}
          onClose={() => dismiss(libraryFailed)}
          data={{ 'data-bm-library-failed': '' }}
        />
      )}
      {message && (
        <FileToolbarMessage
          kind={message.kind === 'error' ? 'error' : 'info'}
          text={message.text}
          actions={
            waiting === undefined
              ? unlocks
                ? [
                    {
                      label: t('ui.secrets.unlock.open'),
                      onClick: run(async () => {
                        await unlockDocument();
                        // Unlocked, or removed: a line about them is no longer true
                        if (!lockedLeftovers().length)
                          useDocStore.getState().set({ message: null });
                      }),
                    },
                  ]
                : []
              : [
                  {
                    label: t('tools.bitsmixer.document.openKept'),
                    onClick: run(async () => {
                      if (await confirmLeave()) await documents.openWaiting(waiting);
                    }),
                  },
                  ...(discards === undefined
                    ? []
                    : [
                        {
                          label: t('ui.discard'),
                          onClick: run(async () => {
                            if (await askDiscard(discards)) await documents.discardWaiting(waiting);
                          }),
                        },
                      ]),
                ]
          }
          onClose={() => useDocStore.getState().set({ message: null })}
          data={{ 'data-bm-doc-message': '' }}
        />
      )}
    </>
  );
}

function VscodeLines() {
  const { t } = useTranslation();
  const busy = useDocStore(s => s.busy);
  const progress = useDocStore(s => s.progress);
  const lines = useLines();
  if (!lines) return null;
  return (
    <div className={styles.root}>
      {progress && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, px: 1, py: 0.25 }}>
          <Typography level="body-xs" sx={{ color: 'text.tertiary' }} data-bm-doc-busy={busy}>
            {t(
              busy === 'saving'
                ? 'tools.bitsmixer.document.progress'
                : 'tools.bitsmixer.document.reading',
              { done: formatSize(progress.done), total: formatSize(progress.total) }
            )}
          </Typography>
        </Box>
      )}
      {lines}
    </div>
  );
}

function DocRow() {
  const { t } = useTranslation();
  const name = useDocStore(s => s.name);
  const path = useDocStore(s => s.path);
  const dirty = useDocStore(s => s.dirty);
  const savedFileBytes = useDocStore(s => s.savedFileBytes);
  const embeddedBytes = useSourceStore(({ sources }) => {
    const sizes = new Map<string, number>();
    for (const [id, { ref, size }] of Object.entries(sources)) {
      if (!isScopedSource(id) && isEmbedded(ref)) sizes.set(ref.entry, size ?? ref.size);
    }
    return [...sizes.values()].reduce((sum, size) => sum + size, 0);
  });
  const docSize =
    embeddedBytes > EMBED_CONFIRM_BYTES
      ? formatSize(dirty ? embeddedBytes : (savedFileBytes ?? embeddedBytes))
      : null;
  const viewChanged = useDocStore(s => s.viewChanged);
  const isNew = useDocStore(s => s.isNew);
  const busy = useDocStore(s => s.busy);
  const progress = useDocStore(s => s.progress);
  const lines = useLines();
  // The session's file didn't reopen: nothing to save until the user decides (reopen-notice.tsx)
  const reopen = useDocStore(s => s.reopen !== null);
  // The desktop host's bindings aren't this page's: no document files
  // (features/sheets/bitsmixer-sheet/host-notice.tsx)
  const hostOff = useDocStore(s => s.hostMatch !== 'same');
  const confirmLeave = useConfirmLeave();
  const recentMenu = useRecentMenu();
  const undo = useHistoryStore(s => s.undo);
  const redo = useHistoryStore(s => s.redo);
  const limited = useHistoryStore(s => s.limited);
  const history = (direction: 'undo' | 'redo') => {
    const step = direction === 'undo' ? undo : redo;
    return historyButton({
      direction,
      step: step && historyActionLabel(step.name),
      note:
        direction === 'undo' && limited
          ? t('tools.bitsmixer.history.limited', { limit: '1 GiB' })
          : undefined,
      disabled: hostOff || reopen || busy !== null,
      data: { 'data-bm-doc': direction },
      run: runHistory,
    });
  };
  const fixed = useShownReadOnly() || hostOff || reopen;
  const { button: paste } = usePasteCommand(fixed);
  const any = useSheetStore(s => selectedNodes(s).length > 0);
  const copyCommands = useCopyCommands({ sheet: sheetCopies, any, fixed });
  const web = documents.host === 'web';

  const close = useCloseDocument({
    settled: () => documents.settled(),
    confirm: confirmLeave,
    close: async () => void (await closeDocument()),
  });

  const marks = (
    <>
      {busy && (
        <Typography level="body-xs" sx={{ color: 'text.tertiary' }} data-bm-doc-busy={busy}>
          {progress
            ? t('tools.bitsmixer.document.progress', {
                done: formatSize(progress.done),
                total: formatSize(progress.total),
              })
            : t(`tools.bitsmixer.document.${busy}`)}
        </Typography>
      )}
      {progress?.cancel && (
        <FlatButton onClick={progress.cancel} data-bm-doc="cancel">
          {t('ui.cancel')}
        </FlatButton>
      )}
      {web && dirty && !busy && (
        <span
          {...hintProps({ state: t('tools.bitsmixer.document.savedInBrowserHint') })}
          className={styles.browserMark}
          data-bm-saved-in-browser
        >
          <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
            <rect x="1" y="2" width="10" height="8" rx="1.5" fill="none" stroke="currentColor" />
            <path d="M1 4.5h10" stroke="currentColor" />
          </svg>
          {t('tools.bitsmixer.document.savedInBrowser')}
          {docSize && <span data-bm-doc-size>· {docSize}</span>}
        </span>
      )}
      {docSize && !busy && !(web && dirty) && (
        <Typography
          level="body-xs"
          sx={{ color: 'text.tertiary', whiteSpace: 'nowrap' }}
          data-bm-doc-size
        >
          {docSize}
        </Typography>
      )}
    </>
  );

  return (
    <FileToolbar
      className={styles.root}
      data={{ 'data-bm-docbar': '' }}
      newFile={{
        disabled: hostOff,
        data: { 'data-bm-doc': 'new' },
        onClick: run(async () => {
          if (await confirmLeave()) await documents.newDocument();
        }),
      }}
      open={{
        disabled: hostOff,
        data: { 'data-bm-doc': 'open' },
        onClick: run(async () => {
          if (await confirmLeave()) await openDocumentDialog();
        }),
        menu: recentMenu,
      }}
      save={{
        // A view change offers Save without the mark, and a document with no file yet can always
        // be given one
        disabled: (!dirty && !viewChanged && !isNew) || busy !== null || reopen || hostOff,
        data: { 'data-bm-doc': 'save' },
        onClick: run(() => documents.save()),
        settle: () => void documents.unsavedChanges(),
        isItsWindow,
      }}
      saveAs={{
        disabled: busy !== null || reopen || hostOff,
        data: { 'data-bm-doc': 'saveAs' },
        onClick: run(() => documents.saveAs()),
      }}
      undo={history('undo')}
      redo={history('redo')}
      clipboard={[...copyCommands, paste]}
      close={{
        // Off while a file is written or read. Off too with a host that doesn't match: no document
        // is open there, nothing knows of the sheet's changes to ask about them, and the session's
        // record and working copy aren't this page's to drop. A file that didn't reopen can be
        // closed, after the question when its working copy has edits
        disabled: busy !== null || hostOff,
        data: { 'data-bm-doc': 'close' },
        onClick: run(close),
      }}
      name={name}
      path={path}
      dirty={dirty}
      nameHint={path ?? (dirty && !web ? t('tools.bitsmixer.document.unsaved') : name)}
      nameData={{ 'data-bm-doc-name': '' }}
      nameAbout={allowedServers}
      marks={marks}
    >
      {lines}
    </FileToolbar>
  );
}
