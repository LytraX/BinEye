import { useTranslation } from 'react-i18next';
import { isVSCode } from '@utils/system';
import { FileToolbar, type FileToolbarButton } from '@ui/file-toolbar/file-toolbar';
import { historyButton } from '@features/history/history-buttons';
import { runHistory } from '@/words/features/history-controls';
import { historyActionLabel, useHistoryStore, useViewStateStore } from '@/words/stores';
import { useViewChangesStore } from '@/words/stores/view-changes-store';
import { useMainToolbarHandler } from './use-main-toolbar-handler';

/** Words' file row (the app's file row, `ui/file-toolbar`): Save, Save As and Close only with a
 * document; VS Code owns the file, so there is no row there */
export function MainToolbar() {
  const { t } = useTranslation();
  const {
    documentFile,
    isUnsaved,
    handleNewPress,
    handleOpenPress,
    handleSavePress,
    handleSaveAsPress,
    handleClosePress,
  } = useMainToolbarHandler();

  const viewChanged = useViewChangesStore(s => s.viewChanged);
  const isNew = useViewStateStore(s => s.isNew);
  // The names, not the steps: the row is drawn again only when a button says something else
  const undo = useHistoryStore(s => s.undo && historyActionLabel(s.undo.name));
  const redo = useHistoryStore(s => s.redo && historyActionLabel(s.redo.name));

  if (isVSCode) {
    return null;
  }

  const buttons: FileToolbarButton[] = [
    { key: 'new', label: t('ui.new'), onClick: handleNewPress },
    { key: 'open', label: t('ui.open'), onClick: handleOpenPress },
  ];
  if (documentFile) {
    buttons.push(
      // A view change (a pan, a zoom) offers Save without marking the document, and a document with
      // no file yet can always be given one
      {
        key: 'save',
        label: t('ui.save'),
        onClick: handleSavePress,
        disabled: !isUnsaved && !viewChanged && !isNew,
      },
      { key: 'saveAs', label: t('ui.saveAs'), onClick: handleSaveAsPress },
      { key: 'close', label: t('ui.close'), onClick: handleClosePress },
      historyButton({ direction: 'undo', step: undo, run: runHistory }),
      historyButton({ direction: 'redo', step: redo, run: runHistory })
    );
  }

  return (
    <FileToolbar
      buttons={buttons}
      name={documentFile?.name}
      dirty={isUnsaved}
      nameHint={documentFile?.path || t('messages.document.store.unstoredDocument')}
    />
  );
}
