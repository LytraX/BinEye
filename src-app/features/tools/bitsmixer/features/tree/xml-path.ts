/**
 * An XML row's XPath (task 125; UI.md, "XML in the Tree view"): the location path the tree writes
 * for a row, one node a step from the root, as the pins, Copy path and the footer use it:
 * `/catalog/book[2]/title`, `/catalog/book[2]/@id`, `/p/text()[2]`.
 *
 * - **A step** is the node's name (an element's QName as written; `@name` for an attribute;
 *   `text()`, `comment()`, `processing-instruction('t')`), with its place among the siblings that
 *   step would find, `[n]`, unless it's the only one.
 * - **The default namespace:** an unprefixed name in an XPath is in the root element's default
 *   namespace (ENGINE.md, "XPath"), so an element in it is written by its name; one that an
 *   `xmlns="…"` lower down puts elsewhere is written `*[local-name()='x']`.
 * - **Read from the rows' items:** a step needs its siblings' names, up to SIBLINGS on each side;
 *   past that, or while they're being read, the row has no path yet (`need` says what to read).
 * - The doctype isn't an XPath node: no path names it.
 */
import {
  decodeItem,
  FORMAT,
  isContainer,
  ITEM_SIZE,
  keyTextOf,
  textOf,
  XML_STYLE,
  type RecordItem,
} from '@shared/tools/bitsmixer/record/record';
import { keyRank } from './pin-model';
import { keyOf } from './tree-view';
import { nodeAt, type OpenNode } from './tree-rows';
import type { RecordView } from './use-record';

/** The siblings a step reads on each side for its place */
const SIBLINGS = 4096;

export interface XmlStep {
  /** The step's text, its place included: `book[2]`, `@id`, `text()` */
  text: string;
  /** Its name test alone (`book`, `@id`), for a key filter */
  test: string;
  /** Its place among those siblings (1-based), or null when it's the only one */
  index: number | null;
  item: RecordItem;
  /** The child's position in its parent */
  position: number;
}

export interface XmlPath {
  steps: XmlStep[];
  item: RecordItem;
  /** The XPath */
  xpath: string;
}

export interface Needs {
  items: number[];
  ranges: { offset: number; length: number }[];
}

/** An XPath string literal: '…', "…", or concat() when it holds both quotes */
export function xpathLiteral(s: string): string {
  if (!s.includes("'")) return `'${s}'`;
  if (!s.includes('"')) return `"${s}"`;
  return `concat('${s.split("'").join(`', "'", '`)}')`;
}

/** An element's or an attribute's name (null until its bytes are here) */
function nameOf(it: RecordItem, record: RecordView, needs: Needs): string | null {
  const n = keyOf(it, record);
  if (n === null && it.keyLength > 0)
    needs.ranges.push({ offset: it.keyOffset, length: it.keyLength });
  return n;
}

const isText = (it: RecordItem) =>
  it.kind === 'text' || it.kind === 'cdata' || it.kind === 'string' || it.kind === 'number';

/**
 * The element's own default-namespace declaration: `xmlns="…"`'s value's bytes differ or not
 * isn't read here; an `xmlns` attribute below the root element is enough to write the name by
 * local-name() (its namespace may differ from the root's)
 */
function declaresDefault(el: RecordItem, record: RecordView, needs: Needs): boolean | null {
  let unknown = false;
  for (let a = 0; a < el.attrs; a++) {
    const at = record.item(el.first + a);
    if (!at) {
      needs.items.push(el.first + a);
      unknown = true;
      continue;
    }
    if ((at.style & XML_STYLE.nsDecl) === 0) continue;
    const n = nameOf(at, record, needs);
    if (n === null) unknown = true;
    else if (n === 'xmlns') return true;
  }
  return unknown ? null : false;
}

/**
 * The XPath of a row (its path of positions from the root), or `need` (what to read first), or
 * null when no XPath names it (the doctype, a row too far among its siblings)
 */
export function xmlPathOf(
  record: RecordView,
  root: OpenNode | null,
  path: readonly number[] | null
): XmlPath | { need: Needs } | null {
  if (!root || !path || !record.trailer) return null;
  // HTML (task 129): an HTML element by its name (the default namespace is HTML's), SVG's and
  // MathML's with their prefixes (bound on an HTML tree); no xmlns declares anything
  const html = record.trailer.format === FORMAT.html;
  const needs: Needs = { items: [], ranges: [] };
  const top = record.item(root.item);
  if (!top) return { need: { items: [root.item], ranges: [] } };
  const steps: XmlStep[] = [];
  let item = top;
  // Under a default namespace other than the root element's (an xmlns below it)
  let otherDefault = false;
  for (let i = 0; i < path.length; i++) {
    const parentNode = nodeAt(root, path.slice(0, i));
    if (!parentNode) return null;
    const parent = record.item(parentNode.item);
    const k = path[i];
    const c = record.item(parentNode.first + k);
    if (!parent || !c) {
      needs.items.push(parentNode.item, parentNode.first + k);
      return { need: needs };
    }
    if (c.kind === 'doctype') return null;
    if (c.kind === 'attribute') {
      const n = nameOf(c, record, needs);
      if (n === null) return { need: needs };
      steps.push({ text: `@${n}`, test: `@${n}`, index: null, item: c, position: k });
      item = c;
      continue;
    }
    // The test this step writes, and which siblings it'd find too
    let test: string;
    let same: (s: RecordItem, name: string | null) => boolean;
    if (c.kind === 'element' && html) {
      const n = nameOf(c, record, needs);
      if (n === null) return { need: needs };
      const ns = (c.style >> 6) & 3;
      test = ns === 1 ? `svg:${n}` : ns === 2 ? `math:${n}` : n;
      same = (s, sn) => s.kind === 'element' && sn === n && ((s.style >> 6) & 3) === ns;
    } else if (c.kind === 'element') {
      if (i > 0) {
        const d = declaresDefault(c, record, needs);
        if (d === null) return { need: needs };
        if (d) otherDefault = true;
      }
      const n = nameOf(c, record, needs);
      if (n === null) return { need: needs };
      const prefixed = n.includes(':');
      test = prefixed || !otherDefault ? n : `*[local-name()=${xpathLiteral(n)}]`;
      same = (s, sn) => s.kind === 'element' && sn === n;
    } else if (isText(c)) {
      test = 'text()';
      same = s => isText(s);
    } else if (c.kind === 'comment') {
      test = 'comment()';
      same = s => s.kind === 'comment';
    } else if (c.kind === 'pi') {
      const n = nameOf(c, record, needs);
      if (n === null) return { need: needs };
      test = `processing-instruction(${xpathLiteral(n)})`;
      same = (s, sn) => s.kind === 'pi' && sn === n;
    } else {
      return null;
    }
    // Its place: the siblings before it the test finds, and whether one after it does too
    const from = parent.kind === 'element' ? parent.attrs : 0;
    if (k - from > SIBLINGS) return null;
    let n = 0;
    let after = false;
    let prevText = false;
    let missing = false;
    const end = Math.min(parentNode.count, k + 1 + SIBLINGS);
    for (let j = from; j < end; j++) {
      const s = record.item(parentNode.first + j);
      if (!s) {
        needs.items.push(parentNode.first + j);
        missing = true;
        continue;
      }
      // Adjacent texts and CDATA sections are one text node
      const textRun = isText(s) && prevText;
      prevText = isText(s);
      if (textRun) continue;
      const needsName = s.kind === 'element' || s.kind === 'pi';
      const sn = needsName ? nameOf(s, record, needs) : null;
      if (needsName && sn === null) {
        missing = true;
        continue;
      }
      if (!same(s, sn)) continue;
      if (j < k) n++;
      else if (j === k) n++;
      else after = true;
      // The text node a CDATA section or a text continues is the run's first
    }
    if (missing) return { need: needs };
    // A text item inside a run: its node is the run's (counted at its first)
    const index = n > 1 || after ? n : null;
    steps.push({
      text: index === null ? test : `${test}[${index}]`,
      test,
      index,
      item: c,
      position: k,
    });
    item = c;
  }
  const xpath = steps.length === 0 ? '/' : '/' + steps.map(s => s.text).join('/');
  return { steps, item, xpath };
}

/** The pin type an XML node gets first: an element with elements in it a tree, else text */
export function xmlPinType(item: RecordItem): 'text' | 'record' | 'bytes' {
  if (item.kind === 'element' || item.kind === 'document') {
    return isContainer(item) && item.count - item.attrs > 1 ? 'record' : 'text';
  }
  if (item.kind === 'doctype') return 'bytes';
  return 'text';
}

/** A pin's name from its path: its last step's name */
export function xmlPinName(steps: readonly XmlStep[]): string {
  const last = steps[steps.length - 1];
  if (!last) return 'document';
  return last.test
    .replace(/^@/, '')
    .replace(/^\*\[local-name\(\)='(.*)'\]$/, '$1')
    .replace(/^(svg|math):/, '');
}

/**
 * The step a pin by key replaces (the last with a place, `book[2]`), its index among the steps;
 * -1 when none has
 */
export function lastIndexedStep(steps: readonly XmlStep[]): number {
  for (let i = steps.length - 1; i >= 0; i--) {
    if (steps[i].index !== null && steps[i].item.kind === 'element') return i;
  }
  return -1;
}

/** The path with a key filter in place of a step's place: /catalog/book[@id='42']/title */
export function xmlKeyPath(steps: readonly XmlStep[], at: number, filter: string): string {
  return '/' + steps.map((s, i) => (i === at ? `${s.test}[${filter}]` : s.text)).join('/');
}

/** The most of an element read for its key: its start tag and its first children */
const KEY_READ_MAX = 16 * 1024;
const KEY_CHILDREN = 64;

async function itemsAt(record: RecordView, first: number, count: number): Promise<RecordItem[]> {
  const t = record.trailer;
  if (!t || count <= 0) return [];
  const b = await record.read(t.itemsOffset + first * ITEM_SIZE, count * ITEM_SIZE);
  const out: RecordItem[] = [];
  for (let i = 0; i + ITEM_SIZE <= b.byteLength; i += ITEM_SIZE)
    out.push(decodeItem(b, i, t.format, t.flags, t.dialect));
  return out;
}

async function bytesOf(record: RecordView, it: RecordItem): Promise<Uint8Array> {
  return record.read(it.offset, Math.min(it.length, KEY_READ_MAX));
}

/** An element's keys: its id-like attributes and child elements with only text, by rank */
async function keysOf(
  record: RecordView,
  el: RecordItem
): Promise<{ filter: string; value: string; rank: number }[]> {
  const out: { filter: string; value: string; rank: number }[] = [];
  const kids = await itemsAt(record, el.first, Math.min(el.count, KEY_CHILDREN));
  for (const c of kids) {
    if (c.kind === 'attribute' && (c.style & XML_STYLE.nsDecl) === 0) {
      const name = keyTextOf(c, await record.read(c.keyOffset, c.keyLength));
      const rank = keyRank(name);
      if (rank < 0) continue;
      const value = textOf(c, await bytesOf(record, c));
      out.push({ filter: `@${name}=${xpathLiteral(value)}`, value, rank });
    } else if (c.kind === 'element' && c.count - c.attrs === 1 && c.length <= KEY_READ_MAX) {
      const [t] = await itemsAt(record, c.first + c.attrs, 1);
      if (!t || t.kind !== 'text') continue;
      const name = keyTextOf(c, await record.read(c.keyOffset, c.keyLength));
      const rank = keyRank(name);
      if (rank < 0 || name.includes(':')) continue;
      const value = textOf(t, await bytesOf(record, t));
      out.push({ filter: `${name}=${xpathLiteral(value)}`, value, rank: rank + 0.5 });
    }
  }
  return out.sort((a, b) => a.rank - b.rank);
}

/**
 * A pin by key for the step at `at` (its element, among its parent's children): the best key's
 * filter (`@id='42'`), and whether no neighbour (up to 16 on each side) has the same
 */
export async function xmlKeyChoice(
  record: RecordView,
  parent: RecordItem,
  step: XmlStep
): Promise<{ filter: string; unique: boolean } | null> {
  const keys = await keysOf(record, step.item);
  const best = keys[0];
  if (!best) return null;
  const from = Math.max(parent.attrs, step.position - 16);
  const to = Math.min(parent.count, step.position + 17);
  const around = await itemsAt(record, parent.first + from, to - from);
  let unique = true;
  for (let i = 0; i < around.length; i++) {
    const sib = around[i];
    if (from + i === step.position || sib.kind !== 'element') continue;
    const sk = await keysOf(record, sib);
    if (sk.some(k => k.filter === best.filter)) unique = false;
  }
  return { filter: best.filter, unique };
}
