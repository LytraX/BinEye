/**
 * A view's bar that folds its optional tools away before its information gives way: the tools
 * marked `data-bm-bar-fold` (the Image view's Zoom out and Zoom in) leave the bar when it can't
 * hold everything with the information at its full width, so the picture's words keep their room;
 * their actions stay in a menu. Measured, never guessed: the bar's width (a `ResizeObserver`), its
 * items' widths and gaps, the information's full text width (`scrollWidth`, as it may be cut), and
 * the folded tools' width as last shown. A bar in the sidebar may hide its information
 * (`data-bar-hidden`, bar-fit.ts): that's a bar too narrow, so it folds.
 */
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { isHTMLElement, ownerWindowOf } from '@ui/owner-window';

/** The information that keeps its room: the items whose full width counts */
const INFO = '[data-bm-bar-info]';
const FOLD = '[data-bm-bar-fold]';

/** A length in px, 0 when the style has none (`normal`, unset) */
const px = (v: string) => parseFloat(v) || 0;

const styleOf = (e: Element) => ownerWindowOf(e).getComputedStyle(e);
const gapOf = (e: Element) => px(styleOf(e).columnGap);

/** Whether `bar` needs its optional tools folded; `folded` is the bar as it is now */
export function needsFold(bar: HTMLElement, folded: boolean, foldedWidth: number): boolean {
  const items = [...bar.children].filter(
    (e): e is HTMLElement => isHTMLElement(e) && e.getClientRects().length > 0
  );
  if (bar.querySelector(`${INFO}[data-bar-hidden]`)) return true;
  const style = styleOf(bar);
  let need = px(style.paddingLeft) + px(style.paddingRight);
  need += gapOf(bar) * Math.max(0, items.length - 1);
  for (const e of items) need += e.matches(INFO) ? e.scrollWidth : e.offsetWidth;
  if (folded) need += foldedWidth;
  return need > bar.clientWidth + 0.5;
}

/** The width the folded tools take, with their gaps, while they're shown */
function foldWidth(bar: HTMLElement): number | null {
  const tools = [...bar.querySelectorAll<HTMLElement>(FOLD)];
  if (!tools.length) return null;
  const gap = tools[0].parentElement ? gapOf(tools[0].parentElement) : 0;
  return tools.reduce((w, e) => w + e.offsetWidth + gap, 0);
}

/**
 * Whether the bar's optional tools are folded now, fitted again when its width or its content
 * changes. `fallback` is their width before they've been measured
 */
export function useBarFold(bar: RefObject<HTMLElement | null>, fallback: number): boolean {
  const [folded, setFolded] = useState(false);
  const foldedRef = useRef(folded);
  foldedRef.current = folded;
  const width = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = bar.current;
    // The bar's own window: drawn in another window, it lays out and paints there
    const win = el ? ownerWindowOf(el) : window;
    if (!el || typeof win.ResizeObserver === 'undefined') return;
    let frame = 0;
    const fit = () => {
      frame = 0;
      if (!foldedRef.current) width.current = foldWidth(el) ?? width.current;
      const fold = needsFold(el, foldedRef.current, width.current ?? fallback);
      if (fold !== foldedRef.current) {
        foldedRef.current = fold;
        setFolded(fold);
      }
    };
    const later = () => {
      if (!frame) frame = win.requestAnimationFrame(fit);
    };
    fit();
    const size = new win.ResizeObserver(later);
    size.observe(el);
    // The words changing, an item coming or going (the stepper), the sidebar hiding information
    const content = new win.MutationObserver(later);
    content.observe(el, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['data-bar-hidden'],
    });
    return () => {
      size.disconnect();
      content.disconnect();
      if (frame) win.cancelAnimationFrame(frame);
    };
  }, [bar, fallback]);
  return folded;
}
