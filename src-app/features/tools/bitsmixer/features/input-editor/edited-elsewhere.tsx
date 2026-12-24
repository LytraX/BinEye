/** What a node says while its value is edited in the sidebar, with the button that ends that */
import { useTranslation } from 'react-i18next';
import type { EditorPlace } from './editor-place';
import styles from './input-editor.module.scss';

export function EditedElsewhere({
  place,
  onEditHere,
}: {
  place: EditorPlace;
  onEditHere: () => void;
}) {
  const { t } = useTranslation();
  const words = t(`tools.bitsmixer.sidebar.${place === 'window' ? 'editingInWindow' : 'editing'}`);
  return (
    <span className={styles.elsewhere} data-export="skip" data-bm-edited-in={place}>
      <span className={styles.elsewhereNote} title={words}>
        {words}
      </span>
      <button
        type="button"
        className={styles.editHere}
        data-bm-edit-here
        // The press leaves the editor's focus until the click ends it
        onMouseDown={e => e.preventDefault()}
        onClick={onEditHere}
      >
        {t('tools.bitsmixer.sidebar.editHere')}
      </button>
    </span>
  );
}
