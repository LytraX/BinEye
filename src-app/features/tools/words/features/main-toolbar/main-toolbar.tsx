import { useTranslation } from 'react-i18next';
import { isVSCode } from '@utils/system';
import { SheetTypes } from '@shared/tools/words/domain/sheet';
import { FileToolbar } from '@ui/file-toolbar/file-toolbar';
import { historyButton } from '@features/history/history-buttons';
import { isWindowOf } from '@features/node-canvas/monitor-sidebar/sidebar-window-state';
import { useRecentMenu } from '@features/recent/use-recent-menu';
import { accentStyle, toolIcon } from '@features/welcome/kind-appearance';
import { useSidebarWindow } from '@/words/features/calculator/monitor-sidebar/sidebar-window-state';
import { runHistory } from '@/words/features/history-controls';
import { historyActionLabel, useHistoryStore, useViewStateStore } from '@/words/stores';
import { useViewChangesStore } from '@/words/stores/view-changes-store';
import { useMainToolbarHandler } from './use-main-toolbar-handler';
import styles from './main-toolbar.module.scss';

/** The documents the New menu offers, by their first sheet, as the start screen does */
const WORDS_KINDS = [SheetTypes.Number, SheetTypes.Calculator] as const;

const isItsWindow = isWindowOf(useSidebarWindow);

/** Words' file row (the app's file row, `ui/file-toolbar`); VS Code owns the file, so there is no
 * row there */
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

  const recentMenu = useRecentMenu();
  const viewChanged = useViewChangesStore(s => s.viewChanged);
  const isNew = useViewStateStore(s => s.isNew);
  // The names, not the steps: the row is drawn again only when a button says something else
  const undo = useHistoryStore(s => s.undo && historyActionLabel(s.undo.name));
  const redo = useHistoryStore(s => s.redo && historyActionLabel(s.redo.name));

  // Words has a document whenever it's shown (ensureDocument)
  if (isVSCode || !documentFile) return null;

  return (
    <FileToolbar
      newFile={{
        onClick: () => void handleNewPress(),
        kinds: WORDS_KINDS.map(kind => {
          const Icon = toolIcon.words;
          return {
            key: kind,
            label: t(`startScreen.kinds.${kind}.title`),
            icon: (
              <span className={styles.kind} style={accentStyle(kind)} aria-hidden>
                <Icon />
              </span>
            ),
            onClick: () => void handleNewPress(kind),
          };
        }),
      }}
      open={{ onClick: () => void handleOpenPress(), menu: recentMenu }}
      // A view change (a pan, a zoom) offers Save without marking the document, and a document with
      // no file yet can always be given one
      save={{
        onClick: handleSavePress,
        disabled: !isUnsaved && !viewChanged && !isNew,
        isItsWindow,
      }}
      saveAs={{ onClick: handleSaveAsPress }}
      undo={historyButton({ direction: 'undo', step: undo, run: runHistory })}
      redo={historyButton({ direction: 'redo', step: redo, run: runHistory })}
      close={{ onClick: () => void handleClosePress() }}
      name={documentFile.name}
      path={documentFile.path}
      dirty={isUnsaved}
      nameHint={documentFile.path || t('messages.document.store.unstoredDocument')}
    />
  );
}
