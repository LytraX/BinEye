import { useMemo, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import cc from 'classcat';
import { layers } from '@ui/layers';
import { ownerDocumentOf, ownerWindowOf } from '@ui/owner-window';
import { TabFace } from './tab-face';
import type { TabStripItem } from './tab-strip';
import type { DraggedTab } from './use-tab-drag';
import styles from './tab-strip.module.scss';

const zIndex = layers.dragCover + 1;

/** The dragged tab's ghost and the line where it would go, over the strip's whole window */
export function TabDragLayer({
  dragged: { tab: el, line },
  tab,
  ghostRef,
}: {
  dragged: DraggedTab;
  tab: TabStripItem;
  ghostRef: RefObject<HTMLDivElement | null>;
}) {
  const size = useMemo(() => {
    const { width, height } = el.getBoundingClientRect();
    return { maxWidth: width, height, fontSize: ownerWindowOf(el).getComputedStyle(el).fontSize };
  }, [el]);
  return createPortal(
    <>
      {line && (
        <div
          className={styles.dropLine}
          style={{ zIndex, left: line.x - 1, top: line.top, height: line.height }}
          data-tab-drop-line
        />
      )}
      <div
        ref={ghostRef}
        className={cc([
          styles.tab,
          styles.ghost,
          tab.temporary && styles.temporary,
          tab.color && styles.accent,
        ])}
        style={{ zIndex, ...size, '--tab-accent': tab.color } as CSSProperties}
        aria-hidden
        data-tab-ghost
      >
        <TabFace tab={tab} />
      </div>
    </>,
    ownerDocumentOf(el).body
  );
}
