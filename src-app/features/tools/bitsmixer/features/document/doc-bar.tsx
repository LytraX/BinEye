/**
 * The document's toolbar: the app's file row (`ui/file-toolbar`, Words' too: New, Open, Save,
 * Save as, and the name at the right with a star while the file has changes). The web adds a
 * quiet mark, "Saved in the browser, not in the file", until the sheet is saved to a file
 * (bitsmixer-sources.md 5.4); a long save shows its progress; a refusal (an Open of a damaged or
 * newer sheet) is one line under the row, dismissed with its ×.
 */
import { useState } from 'react';
import { LuRedo2, LuUndo2 } from 'react-icons/lu';
import { historyLabel, useHistoryStore } from '@/bitsmixer/stores/history';
import { historyKeys, runHistory } from './history-controls';
import { Box, Tooltip, Typography } from '@mui/joy';
import { useTranslation } from 'react-i18next';
import { useDialogSystem } from '@shared/ui/dialog-system';
import {
  FileToolbar,
  FileToolbarMessage,
  FileToolbarProgress,
} from '@ui/file-toolbar/file-toolbar';
import { docErrorText } from './document-errors';
import { documents } from './document';
import { useLibraryStore } from '@/bitsmixer/stores/library-store';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { isScopedSource } from '@/bitsmixer/stores/open-chain';
import { isEmbedded } from '@shared/format/bitsmixer/schema';
import { EMBED_CONFIRM_BYTES } from './embed-limits';
import { openDocumentDialog } from './open';
import { formatSize } from '@/bitsmixer/utils/format';
import styles from './doc-bar.module.scss';

/** Asks before a change that leaves the open document's changes behind; true to go on */
export function useConfirmLeave(): () => Promise<boolean> {
  const { openDialog, closeDialog } = useDialogSystem();
  const { t } = useTranslation();
  return () => {
    const d = useDocStore.getState();
    if (!documents.unsavedChanges()) return Promise.resolve(true);
    return new Promise<boolean>(resolve => {
      openDialog({
        title: t('tools.bitsmixer.document.discardTitle'),
        content: t('tools.bitsmixer.document.discard', { name: d.name }),
        icon: 'prompt',
        confirmText: t('ui.discard', { defaultValue: 'Discard' }),
        confirmButtonProps: { color: 'danger' },
        onConfirm: () => (closeDialog(), resolve(true)),
        onCancel: () => resolve(false),
      });
    });
  };
}

export function DocBar() {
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
  const busy = useDocStore(s => s.busy);
  const progress = useDocStore(s => s.progress);
  const message = useDocStore(s => s.message);
  const libraryFailed = useLibraryStore(s => s.failed);
  const [dismissed, dismiss] = useState<string>();
  const libraryWarning = libraryFailed !== null && libraryFailed !== dismissed;
  // The session's file didn't reopen: nothing to save until the user decides (reopen-notice.tsx)
  const reopen = useDocStore(s => s.reopen !== null);
  // The desktop host's bindings aren't this page's: no document files
  // (features/sheets/bitsmixer-sheet/host-notice.tsx)
  const hostOff = useDocStore(s => s.hostMatch !== 'same');
  const confirmLeave = useConfirmLeave();
  const undo = useHistoryStore(s => s.undo);
  const redo = useHistoryStore(s => s.redo);
  const limited = useHistoryStore(s => s.limited);
  const historyButtons = (['undo', 'redo'] as const).map(direction => {
    const step = direction === 'undo' ? undo : redo;
    const label = historyLabel(direction, step);
    return {
      key: direction,
      label,
      hint:
        t('tools.bitsmixer.history.hint', { label, keys: historyKeys(direction) }) +
        (direction === 'undo' && limited
          ? ' ' + t('tools.bitsmixer.history.limited', { limit: '1 GiB' })
          : ''),
      disabled: !step || hostOff || reopen || busy !== null,
      icon: direction === 'undo' ? <LuUndo2 /> : <LuRedo2 />,
      data: { 'data-bm-doc': direction },
      onClick: () => runHistory(direction),
    };
  });
  const web = documents.host === 'web';

  const run = (fn: () => Promise<void>) => () => {
    void fn().catch(error => {
      useDocStore.getState().set({
        busy: null,
        progress: null,
        message: { kind: 'error', text: docErrorText(error) },
      });
    });
  };

  const below = (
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
          onClose={() => useDocStore.getState().set({ message: null })}
          data={{ 'data-bm-doc-message': '' }}
        />
      )}
    </>
  );

  // VS Code owns the document commands. Job progress and messages appear in place as needed.
  if (documents.host === 'vscode') {
    if (!progress && !message && !libraryWarning) return null;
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
        {below}
      </div>
    );
  }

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
      {web && dirty && !busy && (
        <Tooltip variant="plain" title={t('tools.bitsmixer.document.savedInBrowserHint')}>
          <span className={styles.browserMark} data-bm-saved-in-browser>
            <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
              <rect x="1" y="2" width="10" height="8" rx="1.5" fill="none" stroke="currentColor" />
              <path d="M1 4.5h10" stroke="currentColor" />
            </svg>
            {t('tools.bitsmixer.document.savedInBrowser')}
            {docSize && <span data-bm-doc-size>· {docSize}</span>}
          </span>
        </Tooltip>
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
      buttons={[
        {
          key: 'new',
          label: t('ui.new'),
          disabled: hostOff,
          data: { 'data-bm-doc': 'new' },
          onClick: run(async () => {
            if (await confirmLeave()) await documents.newDocument();
          }),
        },
        {
          key: 'open',
          label: t('ui.open'),
          disabled: hostOff,
          data: { 'data-bm-doc': 'open' },
          onClick: run(async () => {
            if (await confirmLeave()) await openDocumentDialog();
          }),
        },
        {
          key: 'save',
          label: t('ui.save'),
          // A view change offers Save without the star
          disabled: (!dirty && !viewChanged) || busy !== null || reopen || hostOff,
          data: { 'data-bm-doc': 'save' },
          onClick: run(() => documents.save()),
        },
        {
          key: 'saveAs',
          label: t('ui.saveAs'),
          disabled: busy !== null || reopen || hostOff,
          data: { 'data-bm-doc': 'saveAs' },
          onClick: run(() => documents.saveAs()),
        },
        ...historyButtons,
      ]}
      name={name}
      dirty={dirty}
      nameHint={path ?? (dirty && !web ? t('tools.bitsmixer.document.unsaved') : name)}
      nameData={{ 'data-bm-doc-name': '' }}
      marks={marks}
    >
      {below}
    </FileToolbar>
  );
}
