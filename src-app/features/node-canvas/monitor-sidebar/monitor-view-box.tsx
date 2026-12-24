/** The box a tab's view is drawn in: measured, with the view's bar fitted to it */
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { ownerWindowOf } from '@ui/owner-window';
import { watchBar } from './bar-fit';
import styles from './monitor-sidebar.module.scss';

/** The size changes this long before a view's reads follow it (a drag of the panel's edge) */
const SETTLE_MS = 150;

export interface ViewBox {
  /** The box's content, in CSS pixels, a view's bar included */
  width: number;
  height: number;
  /** The size is changing (the panel's edge dragged): what costs a read waits for it to settle */
  resizing: boolean;
}

/** The measured box of an element, and whether it's still changing */
function useBox(ref: RefObject<HTMLElement | null>): ViewBox | null {
  const [box, setBox] = useState<ViewBox | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const measure = useCallback((settled: boolean) => {
    const el = ref.current;
    if (!el) return;
    const width = Math.floor(el.clientWidth);
    const height = Math.floor(el.clientHeight);
    setBox(b =>
      b && b.width === width && b.height === height && b.resizing === !settled
        ? b
        : { width, height, resizing: !settled }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLayoutEffect(() => {
    measure(true);
    const el = ref.current;
    // The box's own window: drawn in another window, it lays out there
    const win = el ? ownerWindowOf(el) : window;
    if (!el || typeof win.ResizeObserver === 'undefined') return;
    let first = true;
    const observer = new win.ResizeObserver(() => {
      // The observer's first call is the size just measured
      if (first) {
        first = false;
        return;
      }
      measure(false);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => measure(true), SETTLE_MS);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [ref, measure]);
  return box;
}

/**
 * A view's bar, the element around its `data-monitor-tools`, keeps its actions at any width: its
 * information gives way (bar-fit.ts). `bar`: another value when the view draws it
 * afresh, false: none
 */
export function useFittedBar(view: RefObject<HTMLElement | null>, bar: unknown): void {
  useLayoutEffect(() => {
    if (bar === false) return;
    const drawn = view.current?.querySelector('[data-monitor-tools]')?.parentElement;
    return drawn ? watchBar(drawn) : undefined;
  }, [view, bar]);
}

/**
 * A monitor's place in the sidebar's body: its view (`children`, given the box once it has a size),
 * or "Connect an input." while nothing is wired into it, with its bar fitted. `fitsBar` is false
 * for a view that fits its own, as it draws it afresh by itself
 */
export function MonitorViewBox({
  id,
  kind,
  wired,
  fitsBar = true,
  children,
}: {
  id: string;
  kind: string;
  wired: boolean;
  fitsBar?: boolean;
  children: (box: ViewBox) => ReactNode;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const box = useBox(ref);
  const drawn = !!box && box.width > 0 && box.height > 0;
  useFittedBar(ref, fitsBar && drawn && wired);
  return (
    <div
      ref={ref}
      className={styles.monitor}
      data-monitor-sidebar-view={id}
      data-monitor-sidebar-kind={kind}
    >
      {wired ? (
        drawn && children(box)
      ) : (
        <div className={styles.empty} data-monitor-sidebar-no-input>
          {t('ui.monitorSidebar.noInput')}
        </div>
      )}
    </div>
  );
}
