/**
 * The document's toolbar, in Words' toolbar's look (New, Open, Save, Save as, and the name at the
 * right with a star while the file lacks changes): the same row in both tools. The web adds a
 * quiet mark, "Saved in the browser, not in the file", until the sheet is saved to a file
 * (bitsmixer-sources.md 5.4); a long save shows its progress; a refusal (an Open of a damaged or
 * newer sheet) is one line under the row, dismissed with its ×.
 */
import {
  Box,
  Button,
  ButtonGroup,
  IconButton,
  LinearProgress,
  Tooltip,
  Typography,
} from '@mui/joy';
import { useTranslation } from 'react-i18next';
import { useDialogSystem } from '@shared/ui/dialog-system';
import { docErrorText, documents } from './document';
import { useDocStore } from './doc-store';
import { openDocumentDialog } from './open';
import { formatSize } from '../ui/format';
import styles from './doc-bar.module.scss';

/** Asks before a change that leaves the open document's changes behind; true to go on */
export function useConfirmLeave(): () => Promise<boolean> {
  const { openDialog, closeDialog } = useDialogSystem();
  const { t } = useTranslation();
  return () => {
    const d = useDocStore.getState();
    if (!d.dirty) return Promise.resolve(true);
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
  const busy = useDocStore(s => s.busy);
  const progress = useDocStore(s => s.progress);
  const message = useDocStore(s => s.message);
  // The session's file didn't reopen: nothing to save until the user decides (reopen-notice.tsx)
  const reopen = useDocStore(s => s.reopen !== null);
  // The desktop host's bindings aren't this page's: no document files (sheet/host-notice.tsx)
  const hostOff = useDocStore(s => s.hostMatch !== 'same');
  const confirmLeave = useConfirmLeave();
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

  // VS Code owns the file (its tab, Save, Save As, Revert): only a long copy or save's progress and
  // a message show, and the bar takes no room otherwise (VSCODE.md)
  if (documents.host === 'vscode') {
    if (!progress && !message) return null;
    return (
      <div className={styles.root} data-bm-docbar>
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
        {progress && (
          <LinearProgress
            determinate
            size="sm"
            value={(progress.done / Math.max(1, progress.total)) * 100}
            sx={{ '--LinearProgress-radius': 0 }}
          />
        )}
        {message && (
          <div
            className={message.kind === 'error' ? styles.error : styles.info}
            data-bm-doc-message
          >
            <span>{message.text}</span>
            <IconButton
              size="sm"
              variant="plain"
              color="neutral"
              aria-label={t('ui.close')}
              onClick={() => useDocStore.getState().set({ message: null })}
            >
              ×
            </IconButton>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={styles.root} data-bm-docbar>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <ButtonGroup
          variant="plain"
          size="sm"
          sx={{ m: '1px', '--joy-fontWeight-lg': 'normal', '--ButtonGroup-radius': 0 }}
        >
          <Button
            data-bm-doc="new"
            disabled={hostOff}
            onClick={run(async () => {
              if (await confirmLeave()) await documents.newDocument();
            })}
          >
            {t('ui.new')}
          </Button>
          <Button
            data-bm-doc="open"
            disabled={hostOff}
            onClick={run(async () => {
              if (await confirmLeave()) await openDocumentDialog();
            })}
          >
            {t('ui.open')}
          </Button>
          <Button
            data-bm-doc="save"
            disabled={!dirty || busy !== null || reopen || hostOff}
            onClick={run(() => documents.save())}
          >
            {t('ui.save')}
          </Button>
          <Button
            data-bm-doc="saveAs"
            disabled={busy !== null || reopen || hostOff}
            onClick={run(() => documents.saveAs())}
          >
            {t('ui.saveAs')}
          </Button>
        </ButtonGroup>
        <Box sx={{ mr: 1, display: 'flex', alignItems: 'center', gap: 1.5, minWidth: 0 }}>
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
                  <rect
                    x="1"
                    y="2"
                    width="10"
                    height="8"
                    rx="1.5"
                    fill="none"
                    stroke="currentColor"
                  />
                  <path d="M1 4.5h10" stroke="currentColor" />
                </svg>
                {t('tools.bitsmixer.document.savedInBrowser')}
              </span>
            </Tooltip>
          )}
          <Tooltip
            variant="plain"
            title={path ?? (dirty && !web ? t('tools.bitsmixer.document.unsaved') : name)}
          >
            <Typography level="title-sm" sx={{ color: 'text.tertiary' }} noWrap data-bm-doc-name>
              {name}
              {dirty ? '*' : ''}
            </Typography>
          </Tooltip>
        </Box>
      </Box>
      {progress && (
        <LinearProgress
          determinate
          size="sm"
          value={(progress.done / Math.max(1, progress.total)) * 100}
          sx={{ '--LinearProgress-radius': 0 }}
        />
      )}
      {message && (
        <div className={message.kind === 'error' ? styles.error : styles.info} data-bm-doc-message>
          <span>{message.text}</span>
          <IconButton
            size="sm"
            variant="plain"
            color="neutral"
            aria-label={t('ui.close')}
            onClick={() => useDocStore.getState().set({ message: null })}
          >
            ×
          </IconButton>
        </div>
      )}
    </div>
  );
}
