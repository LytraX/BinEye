import { MinimapBox } from './geometry';

export type MinimapOrientation = 'horizontal' | 'vertical';

/** A scroll position: px, and the ratio 0–1 of the scroll range (`null` when it doesn't scroll) */
export interface MinimapScrollPosition {
  px: number;
  ratio: number | null;
}

export interface BlocksMinimapRef {
  /**
   * Scroll the content to `px` without reporting it as a user scroll (`onScroll` isn't called);
   * cancels a pending restore. Returns the resulting position.
   */
  scrollTo: (px: number) => MinimapScrollPosition;
}

export interface BlocksMinimapProps {
  ref?: React.Ref<BlocksMinimapRef>;
  contentRef: React.RefObject<HTMLElement | null>;
  containerStyle?: React.CSSProperties;
  orientation: MinimapOrientation;
  size: number;
  /**
   * The boxes, as ratios of the content. Absent: measured from the content's children
   * (`data-type`, `data-bits`) when one is added or removed or its size changes.
   */
  boxes?: readonly MinimapBox[];
  /**
   * The position to restore (ratio 0–1; `null` or absent: the start). It is applied when
   * `restoreKey` changes (and at mount), and again whenever the content's size changes, until the
   * user scrolls.
   */
  savedPosition?: number | null;
  restoreKey?: number;
  thumbColor?: string;
  thumbHoverColor?: string;
  backgroundColor?: string;
  hasScroll: boolean;
  rotateLabels?: boolean;
  focusedBlockIndex?: number | null;
  signs?: readonly boolean[];
  setHasScroll: (hasScroll: boolean) => void;
  /** The user scrolled the content (wheel, trackpad, keyboard, focus, the track or the thumb) */
  onScroll?: (position: MinimapScrollPosition) => void;
}
