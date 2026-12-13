/**
 * Which rows an open node's children take (UI.md, "The Tree monitor"): XML's white space between
 * elements hidden, the comments as rows among the children. Both are known only from the children's
 * items, so a node just opened shows the children read so far, in order, and the rest as they come:
 * never a row that goes again.
 */
import {
  FLAG,
  isContainer,
  XML_STYLE,
  type RecordItem,
} from '@shared/tools/bitsmixer/record/record';
import { nodeAt, setNotes, setShown, type Note, type OpenNode } from './tree-rows';
import type { RecordView } from './use-record';

/** An open node with more children than this shows them all and no comments (not read for it) */
const SCAN_MAX = 65536;

/** Every open path under a node */
export function collect(n: OpenNode, at: number[], out: number[][]): void {
  for (const [k, c] of n.open) {
    out.push([...at, k]);
    collect(c, [...at, k], out);
  }
}

/**
 * An open node's comment rows: the comments inside its range (the root's: the whole
 * source), each before the first child that ends after it. One inside a child's range goes before
 * that child (between a name and its value, a block scalar's header), unless it's inside a
 * container's own bytes: then it's that container's, shown when it's open. Null while a child's
 * item isn't here
 */
export function notesOf(
  node: { item: number; count: number; first: number },
  range: { offset: number; length: number } | null,
  comments: readonly { offset: number }[],
  item: (i: number) => RecordItem | undefined
): Note[] | null {
  const from = range ? range.offset : 0;
  const to = range ? range.offset + range.length : Number.MAX_SAFE_INTEGER;
  let lo = 0;
  let hi = comments.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (comments[mid].offset < from) lo = mid + 1;
    else hi = mid;
  }
  const notes: Note[] = [];
  let k = 0;
  for (let ci = lo; ci < comments.length && comments[ci].offset < to; ci++) {
    const at = comments[ci].offset;
    for (; k < node.count; k++) {
      const it = item(node.first + k);
      if (!it) return null;
      if (it.offset + it.length > at) break;
    }
    if (k < node.count) {
      const it = item(node.first + k);
      if (!it) return null;
      if (isContainer(it) && at >= it.offset) continue; // the child's own
    }
    notes.push({ at: k, comment: ci });
  }
  return notes;
}

/** An XML text of white space only */
const isSpace = (it: RecordItem) => it.kind === 'text' && (it.style & XML_STYLE.space) !== 0;

/**
 * The rows of every open node again, from the items that are here, and the items still needed
 * (`want`). `hideSpace`: an XML record's white space takes no row. `commented`: the comments take
 * rows, once their table is here. A node already worked out keeps its rows while an item of it is
 * read again
 */
export function arrangeRows(
  root: OpenNode,
  record: Pick<RecordView, 'item' | 'comments'>,
  hideSpace: boolean,
  commented: boolean
): { root: OpenNode; want: number[] } {
  const paths: number[][] = [[]];
  collect(root, [], paths);
  const comments = commented ? record.comments : null;
  const want: number[] = [];
  let next = root;
  for (const p of paths) {
    const n = nodeAt(next, p);
    if (!n) continue;
    if ((!hideSpace && !comments) || n.count > SCAN_MAX) {
      next = setNotes(setShown(next, p, null), p, null);
      continue;
    }
    // The root's range is the whole source: comments before it and after it show under it
    const self = p.length === 0 ? null : record.item(n.item);
    const range = self && !(self.flags & FLAG.synthetic) ? self : null;
    let notes: Note[] | null = null;
    let missing = false;
    if (comments) {
      if (p.length && !self) want.push(n.item);
      else notes = notesOf(n, range, comments, i => record.item(i));
      missing = !notes;
    }
    let shown: number[] | null = null;
    if (hideSpace || missing) {
      shown = [];
      let gap = false;
      for (let k = 0; k < n.count; k++) {
        const it = record.item(n.first + k);
        if (!it) {
          gap = true;
          want.push(n.first + k);
        } else if (!gap && !(hideSpace && isSpace(it))) shown.push(k);
      }
      missing ||= gap;
    }
    if (missing) {
      if (n.reading) next = setShown(next, p, shown, true);
      continue;
    }
    next = setNotes(setShown(next, p, shown?.length === n.count ? null : shown), p, notes);
  }
  return { root: next, want };
}
