/** What a node says while its value is edited in the sidebar, with the button that ends that */
import { useCallback, useState, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { EditorPlace } from './editor-place';
import styles from './input-editor.module.scss';

export function EditedElsewhere({
  place,
  onEditHere,
}: {
  place: EditorPlace;
  onEditHere: (e: MouseEvent) => void;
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

/** How far the pointer moves within one double click, in CSS px */
const STILL = 4;

/**
 * *Edit here* pressed: the tools come back under the pointer, so they're covered until it moves. The
 * second press of a double click then reaches none of them, and none shows its hover text. The cover
 * goes in a positioned parent
 */
export function useEditHere(onEditHere?: () => void): {
  onPress: (e: MouseEvent) => void;
  cover: ReactNode;
} {
  const [pressed, setPressed] = useState<{ x: number; y: number } | null>(null);
  const onPress = useCallback(
    (e: MouseEvent) => {
      // 0: by the keyboard
      if (e.detail > 0) setPressed({ x: e.clientX, y: e.clientY });
      onEditHere?.();
    },
    [onEditHere]
  );
  const cover = pressed && (
    <span
      data-node-control
      className={styles.pressCover}
      data-export="skip"
      data-bm-press-cover
      onMouseDown={e => {
        e.preventDefault();
        e.stopPropagation();
        if (e.detail < 2) setPressed(null);
      }}
      onClick={e => e.stopPropagation()}
      onDoubleClick={e => e.stopPropagation()}
      onMouseMove={e => {
        if (Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) > STILL) setPressed(null);
      }}
      onMouseLeave={() => setPressed(null)}
    />
  );
  return { onPress, cover };
}
