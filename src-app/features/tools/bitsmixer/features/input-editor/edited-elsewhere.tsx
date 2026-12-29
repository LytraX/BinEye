/** What a node says while its value is edited in the sidebar, with the button that ends that */
import { useCallback, useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { hintProps } from '@ui/controls/hint-tooltip';
import { ownerWindowOf } from '@ui/owner-window';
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
      <span className={styles.elsewhereNote} {...hintProps({ state: words })}>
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

/** How far the pointer moves within one double click, in CSS px, and how long it takes, in ms */
const STILL = 4;
const DOUBLE_CLICK = 500;

interface Press {
  x: number;
  y: number;
  win: Window;
}

const moved = (from: Press, e: { clientX: number; clientY: number }) =>
  Math.hypot(e.clientX - from.x, e.clientY - from.y) > STILL;

const MOUSE = ['mouseenter', 'mousemove', 'mousedown'] as const;

/**
 * What comes under a resting pointer gets a mouseenter from the browser, and would show its hover
 * text: kept from it until the pointer moves
 */
function noHoverUntilMoved(from: Press): void {
  const onMouse = (e: globalThis.MouseEvent) => {
    if (e.type === 'mousedown' || moved(from, e)) {
      for (const type of MOUSE) from.win.removeEventListener(type, onMouse, true);
    } else if (e.type === 'mouseenter') e.stopPropagation();
  };
  for (const type of MOUSE) from.win.addEventListener(type, onMouse, true);
}

/**
 * *Edit here* pressed: the tools come back under the pointer, so they're covered until it moves or
 * a double click's time is over. The second press of a double click then reaches none of them, and
 * none shows its hover text. The cover goes in a positioned parent
 */
export function useEditHere(onEditHere?: () => void): {
  onPress: (e: MouseEvent) => void;
  cover: ReactNode;
} {
  const [pressed, setPressed] = useState<Press | null>(null);
  const onPress = useCallback(
    (e: MouseEvent) => {
      // 0: by the keyboard. A finger's next tap is a press of its own, and it shows no hover text
      const isTouch = (e.nativeEvent as Partial<PointerEvent>).pointerType === 'touch';
      if (e.detail > 0 && !isTouch)
        setPressed({ x: e.clientX, y: e.clientY, win: ownerWindowOf(e.currentTarget) });
      onEditHere?.();
    },
    [onEditHere]
  );
  useEffect(() => {
    if (!pressed) return;
    const timer = setTimeout(() => {
      noHoverUntilMoved(pressed);
      setPressed(null);
    }, DOUBLE_CLICK);
    return () => clearTimeout(timer);
  }, [pressed]);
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
        if (moved(pressed, e)) setPressed(null);
      }}
      onMouseLeave={() => setPressed(null)}
    />
  );
  return { onPress, cover };
}
