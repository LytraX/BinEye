/**
 * A view's bar that folds its optional tools away before its information gives way: the tools
 * marked `data-bm-bar-fold` leave the bar when it can't hold everything with the information at its
 * full width, so the picture's words keep their room; their actions stay in a menu. Those marked
 * `1` (the Image view's Zoom out and Zoom in) go first, then, when that isn't enough, those marked
 * `2` (its Fit and 1:1, beside an image's channels or a file's Show pixels). Measured, never
 * guessed: the bar's width (a `ResizeObserver`), its items' widths and gaps, the information's full
 * text width (`scrollWidth`, as it may be cut), and the folded tools' width as last shown. A bar in
 * the sidebar may hide its information (`data-bar-hidden`, bar-fit.ts): that's a bar too narrow, so
 * it folds.
 */
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { cssPx } from '@utils/graphics/css-px';
import { isHTMLElement, ownerWindowOf } from '@ui/owner-window';

/** The information that keeps its room: the items whose full width counts */
const INFO = '[data-bm-bar-info]';
const FOLD = (stage: number) => `[data-bm-bar-fold='${stage}']`;
const STAGES = [1, 2];
/** The chevron the menu's button has once tools are in it, with its gap */
const CHEVRON = 14;

const styleOf = (e: Element) => ownerWindowOf(e).getComputedStyle(e);
const gapOf = (e: Element) => cssPx(styleOf(e).columnGap);

/** Whether `bar` needs its optional tools folded; `foldedWidth` is of those folded now */
export function needsFold(bar: HTMLElement, foldedWidth: number): boolean {
  const items = [...bar.children].filter(
    (e): e is HTMLElement => isHTMLElement(e) && e.getClientRects().length > 0
  );
  if (bar.querySelector(`${INFO}[data-bar-hidden]`)) return true;
  const style = styleOf(bar);
  let need = cssPx(style.paddingLeft) + cssPx(style.paddingRight) + foldedWidth;
  need += gapOf(bar) * Math.max(0, items.length - 1);
  for (const e of items) need += e.matches(INFO) ? e.scrollWidth : e.offsetWidth;
  return need > bar.clientWidth + 0.5;
}

/** The width a stage's tools take, with their gaps, while they're shown */
function foldWidth(bar: HTMLElement, stage: number): number | null {
  const tools = [...bar.querySelectorAll<HTMLElement>(FOLD(stage))];
  if (!tools.length) return null;
  const gap = tools[0].parentElement ? gapOf(tools[0].parentElement) : 0;
  return tools.reduce((w, e) => w + e.offsetWidth + gap, 0);
}

/**
 * How many stages of the bar's optional tools are folded now, `most` at most, fitted again when its
 * width or its content changes. `fallback` is a stage's width before it has been measured
 */
export function useBarFold(
  bar: RefObject<HTMLElement | null>,
  fallback: number,
  most: number
): number {
  const [folded, setFolded] = useState(0);
  const foldedRef = useRef(folded);
  foldedRef.current = folded;
  const widths = useRef<number[]>([]);
  useLayoutEffect(() => {
    const el = bar.current;
    // The bar's own window: drawn in another window, it lays out and paints there
    const win = el ? ownerWindowOf(el) : window;
    if (!el || typeof win.ResizeObserver === 'undefined') return;
    let frame = 0;
    const fit = () => {
      frame = 0;
      const now = foldedRef.current;
      for (const stage of STAGES) {
        const width = stage > now ? foldWidth(el, stage) : null;
        if (width !== null) widths.current[stage] = width;
      }
      const width = (stage: number) => widths.current[stage] ?? fallback;
      const hidden = STAGES.filter(stage => stage <= now).reduce((w, s) => w + width(s), 0);
      let fold = 0;
      // What a stage frees, with the ones before it, against what the bar has now
      for (let freed = 0; fold < most; fold++) {
        if (!needsFold(el, hidden - freed + (now === 0 && fold > 0 ? CHEVRON : 0))) break;
        freed += width(fold + 1);
      }
      if (fold !== now) {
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
  }, [bar, fallback, most]);
  return folded;
}
