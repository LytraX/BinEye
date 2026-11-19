import { useTranslation } from 'react-i18next';
import { isVSCode } from '@utils/system';
import { FileToolbar, type FileToolbarButton } from '@ui/file-toolbar/file-toolbar';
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

  if (isVSCode) {
    return null;
  }

  const buttons: FileToolbarButton[] = [
    { key: 'new', label: t('ui.new'), onClick: handleNewPress },
    { key: 'open', label: t('ui.open'), onClick: handleOpenPress },
  ];
  if (documentFile) {
    buttons.push(
      { key: 'save', label: t('ui.save'), onClick: handleSavePress, disabled: !isUnsaved },
      { key: 'saveAs', label: t('ui.saveAs'), onClick: handleSaveAsPress },
      { key: 'close', label: t('ui.close'), onClick: handleClosePress }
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
