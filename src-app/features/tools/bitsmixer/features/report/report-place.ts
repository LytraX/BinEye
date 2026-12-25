/**
 * Where a Report is read, so that its tab shows the same part again in another pane, whose width can be
 * another: the preview by the block at its top, the text by its share of the height, with the selection
 */
import { ownerWindowOf } from '@ui/owner-window';

export interface ReportPlace {
  text: { scrolled: number; start: number; end: number; direction: 'forward' | 'backward' } | null;
  /** The block at the top, and the share of it that's above; null at the preview's start */
  preview: { block: number; above: number } | null;
}

export function reportPlace(
  area: HTMLTextAreaElement | null,
  preview: HTMLElement | null
): ReportPlace {
  return {
    text: area && {
      scrolled: area.scrollTop / (area.scrollHeight || 1),
      start: area.selectionStart,
      end: area.selectionEnd,
      direction: area.selectionDirection === 'backward' ? 'backward' : 'forward',
    },
    preview: preview && topBlock(preview),
  };
}

function topBlock(preview: HTMLElement): ReportPlace['preview'] {
  if (!preview.scrollTop) return null;
  const { top } = preview.getBoundingClientRect();
  const boxes = [...preview.children].map(el => el.getBoundingClientRect());
  const block = boxes.findIndex(box => box.height > 0 && box.bottom > top);
  return block < 0 ? null : { block, above: (top - boxes[block].top) / boxes[block].height };
}

export function putReportBack(
  { text, preview: kept }: ReportPlace,
  area: HTMLTextAreaElement | null,
  preview: HTMLElement | null
): void {
  if (area && text) {
    area.setSelectionRange(text.start, text.end, text.direction);
    area.scrollTop = text.scrolled * area.scrollHeight;
  }
  if (!preview || !kept) return;
  const scroll = () => {
    const box = preview.children[kept.block]?.getBoundingClientRect();
    if (box)
      preview.scrollTop += box.top - preview.getBoundingClientRect().top + kept.above * box.height;
  };
  scroll();
  // The text's own scroll takes the preview along, by an event that comes before the next frame
  if (area) ownerWindowOf(preview).requestAnimationFrame(scroll);
}
