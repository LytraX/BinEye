import i18n from 'i18next';
import type { Token, Tokens } from 'marked';
import {
  reportMarkdown,
  type ReportEscapeToken,
  type ReportSlotToken,
} from '@shared/tools/bitsmixer/projection/report-markdown';
import type { ReportNode } from '@shared/tools/bitsmixer/projection/sheet';
import { highlightedCode, reportGrammar, reportHighlighterReady } from './highlight';
import { safeImageData } from './images';
import { reportOptions } from './options';
import {
  readReportView,
  reportViewId,
  type ReportViewSettings,
} from '@shared/tools/bitsmixer/projection/report-view-options';
import { hexPairs } from '@shared/utils/hex';

export type ReportValue = (
  | { kind: 'waiting'; cancelled?: boolean }
  | { kind: 'error'; text: string }
  | { kind: 'inline' | 'paragraph'; text: string; note?: string; bytes?: Uint8Array }
  | {
      kind: 'code';
      text: string;
      language?: string;
      note?: string;
      bytes?: Uint8Array;
      decoded?: string;
    }
  | { kind: 'number'; text: string }
  | { kind: 'image'; data: string; displayWidth?: number }
  | { kind: 'list'; items: string[]; note?: string }
) & { sourceType?: string };

export type ReportValues = ReadonlyMap<string, ReportValue>;
type Attr = string | boolean;
export type ReportPart = string | ReportElement;
export interface ReportElement {
  tag: string;
  attrs: Record<string, Attr>;
  children: ReportPart[];
  imageAddress?: string;
  rawBlock?: boolean;
  /** A code element whose children are the highlighter's spans */
  highlighted?: boolean;
  /** A code element drawn plain until the highlighter is loaded */
  awaitsHighlight?: boolean;
  maxHeight?: number;
  height?: number;
  monitor?: { id: string; token: ReportSlotToken; settings: ReportViewSettings };
  layout?: { width?: string; height?: string; display?: 'block'; marginInline?: string };
}

interface ReportBlock {
  key: string;
  parts: ReportPart[];
  slots: Map<string, ReportValue | undefined>;
  images: Map<string, ReportValue | undefined>;
  headings: string[];
  previousHeadings: string;
}

export interface ReportRenderCache {
  blocks?: ReportBlock[];
  links?: string;
}

const K = 'tools.bitsmixer.nodes.report';
const utf8 = new TextEncoder();
const integer = /^-?\d+$/;
export const REPORT_BLOCK_HEIGHT = 360;
export const REPORT_TEXT_MAX = 64 * 1024;

/** What stands in a value's place until it's there */
function waitingText(value: ReportValue | undefined): string {
  const cancelled = value?.kind === 'waiting' && value.cancelled;
  return i18n.t(cancelled ? 'tools.bitsmixer.strip.cancelled' : `${K}.waiting`);
}

export function reportValueType(value: ReportValue | undefined): string | undefined {
  if (!value || value.kind === 'waiting' || value.kind === 'error') return undefined;
  return value.kind === 'image' || value.kind === 'number'
    ? value.kind
    : (value.sourceType ?? (value.kind === 'list' ? 'list' : 'text'));
}

/** A code block's `<code>`: coloured when its language is known and its text is within the cap */
function codeElement(text: string, language: string | undefined): ReportElement {
  const code = element('code', [text], language ? { class: 'language-' + language } : {});
  const grammar = reportGrammar(language);
  if (!grammar || text.length > REPORT_TEXT_MAX) return code;
  const parts = highlightedCode(grammar, text);
  return parts
    ? { ...code, children: parts, highlighted: true }
    : { ...code, awaitsHighlight: true };
}

/** Whether drawing again with the highlighter loaded would colour something */
export function reportAwaitsHighlight(parts: ReportPart[]): boolean {
  return parts.some(
    part =>
      typeof part !== 'string' &&
      !part.highlighted &&
      (part.awaitsHighlight || reportAwaitsHighlight(part.children))
  );
}

export function reportHex(bytes: Uint8Array): string {
  const rows: string[] = [];
  for (let at = 0; at < bytes.length; at += 16) rows.push(hexPairs(bytes.subarray(at, at + 16)));
  return rows.join('\n');
}

function imageLayout(entries: ReadonlyMap<string, string>): ReportElement['layout'] {
  if (entries.size === 0) return undefined;
  const size = (value: string | undefined) => value && (/^\d+$/.test(value) ? value + 'px' : value);
  const align = entries.get('align');
  return {
    width: size(entries.get('width')),
    height: size(entries.get('height')),
    ...(align
      ? {
          display: 'block',
          marginInline: align === 'center' ? 'auto' : align === 'left' ? '0 auto' : 'auto 0',
        }
      : {}),
  };
}

const allowed = new Set([
  'br',
  'kbd',
  'sub',
  'sup',
  'details',
  'summary',
  'p',
  'blockquote',
  'table',
  'b',
  'i',
  'em',
  'strong',
  'code',
  'mark',
  's',
  'u',
  'img',
  'a',
]);
const voids = new Set(['br', 'hr', 'img', 'input']);
const tableParts = new Set([
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'pre',
  'p',
  'blockquote',
  'ol',
  'ul',
  'li',
  'del',
  'small',
]);
const tableContainers = new Set(['table', 'thead', 'tbody', 'tr']);
const block = new Set(['p', 'div', 'pre', 'ul', 'ol', 'table', 'details', 'summary', 'blockquote']);
const names: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  copy: '©',
  reg: '®',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  trade: '™',
};

function decode(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]*);/gi, (whole, entity: string) => {
    if (!entity.startsWith('#'))
      return Object.prototype.hasOwnProperty.call(names, entity) ? names[entity] : whole;
    const n =
      entity[1].toLowerCase() === 'x'
        ? Number.parseInt(entity.slice(2), 16)
        : Number.parseInt(entity.slice(1), 10);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff)
      ? String.fromCodePoint(n)
      : '\ufffd';
  });
}

function element(
  tag: string,
  children: ReportPart[] = [],
  attrs: Record<string, Attr> = {}
): ReportElement {
  return { tag, attrs, children };
}

export function reportLink(url: string): string | null {
  const href = decode(url).trim();
  if (href.startsWith('#') && [...href].every(c => c >= ' ' && c.charCodeAt(0) !== 127))
    return href;
  try {
    const parsed = new URL(href);
    return ['https:', 'http:', 'mailto:'].includes(parsed.protocol) ? parsed.href : null;
  } catch {
    return null;
  }
}

const tagPattern = /<!--[\s\S]*?(?:-->|$)|<\/?[a-z][\w:-]*(?:[^<>"']|"[^"]*"|'[^']*')*>/gi;
const attributes = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

function reportTag(tag: string, inTable: boolean) {
  const read = /^<(\/?)([\w:-]+)([\s\S]*)>$/.exec(tag);
  if (!read) return;
  const [, closing, tagName, tail] = read;
  const name = tagName.toLowerCase();
  if (!allowed.has(name) && !(inTable && tableParts.has(name))) return;
  return { name, tail, closing: !!closing };
}

function* reportBlocks(tokens: Token[]) {
  const stack: string[] = [];
  let start = 0;
  for (const [index, token] of tokens.entries()) {
    if (token.type === 'html') {
      for (const [tag] of (token as Tokens.HTML).text.matchAll(tagPattern)) {
        const info = reportTag(tag, stack.includes('table'));
        if (!info) continue;
        if (info.closing) {
          if (stack.at(-1) === info.name) stack.pop();
        } else if (!voids.has(info.name) && !info.tail.endsWith('/')) stack.push(info.name);
      }
    }
    if (!stack.length) {
      yield tokens.slice(start, index + 1);
      start = index + 1;
    }
  }
  if (start < tokens.length) yield tokens.slice(start);
}

/** Builds only allow-listed elements. The stack joins raw open and close tags across tokens. */
export function renderReport(
  node: ReportNode,
  values: ReportValues,
  stored: ReadonlyMap<string, ReportValue> = new Map(),
  cache?: ReportRenderCache,
  views?: ReadonlyMap<string, ReportValue>
): ReportPart[] {
  const images = new Map(node.images.map(image => [image.url, stored.get(image.source)]));
  const headings = new Set<string>();
  const parsed = reportMarkdown(node);
  let slotReads: ReportBlock['slots'] | undefined;
  let imageReads: ReportBlock['images'] | undefined;

  function image(address: string, alt: string, title?: string): ReportElement {
    const saved = images.get(address);
    imageReads?.set(address, saved);
    const data = safeImageData(saved?.kind === 'image' ? saved.data : address);
    const attrs = { alt, ...(title ? { title } : {}) };
    if (data) return element('img', [], { ...attrs, src: data });
    if (images.has(address) && (!saved || saved.kind === 'waiting'))
      return element('span', [alt || i18n.t(`${K}.storedImage`), ' · ' + waitingText(saved)], {
        class: 'report-slot-waiting',
      });
    if (saved?.kind === 'error')
      return element('span', [alt || i18n.t(`${K}.storedImage`), ' · ', saved.text], {
        class: 'report-slot-error',
      });
    const url = reportLink(address);
    if (!url || !/^https?:/.test(url)) return element('span', [alt || i18n.t(`${K}.noImage`)]);
    return {
      ...element('span', [alt || i18n.t(`${K}.externalImage`), ' · ', address], {
        class: 'report-image-placeholder',
      }),
      imageAddress: address,
    };
  }

  function slot(token: ReportSlotToken): ReportPart[] {
    const { name } = token;
    const source = values.get(name);
    slotReads?.set(name, source);
    const type = reportValueType(source) ?? source?.sourceType;
    const settings = source && readReportView(token.options, type);
    const id = reportViewId(node.id, name, token.occurrence ?? 0);
    if (settings && !views && cache)
      return [{ ...element('div'), monitor: { id, token, settings } }];
    const exported = settings && views?.get(id);
    const value = exported || source;
    if (!value) return [element('span', [name], { class: 'report-slot-unwired' })];
    if (value.kind === 'waiting')
      return [element('span', [waitingText(value)], { class: 'report-slot-waiting' })];
    if (value.kind === 'error')
      return [element('span', [value.text], { class: 'report-slot-error' })];
    const { entries } = reportOptions(type, token.options);
    if (value.kind === 'image') {
      const picture = image(value.data, name);
      return [
        {
          ...picture,
          layout: settings
            ? value.displayWidth
              ? { width: value.displayWidth + 'px', height: 'auto' }
              : undefined
            : imageLayout(entries),
        },
      ];
    }
    if (value.kind === 'number') {
      const base = Number(entries.get('base') ?? 10);
      const text = integer.test(value.text)
        ? BigInt(value.text).toString(base)
        : base !== 10 && Number.isFinite(Number(value.text))
          ? Number(value.text).toString(base)
          : value.text;
      const separator = base === 10 ? ',' : ' ';
      const group = base === 10 ? /\B(?=(?:\d{3})+(?!\d))/g : /\B(?=(?:[\da-f]{4})+(?![\da-f]))/g;
      return [
        entries.get('group') === 'on' && integer.test(value.text)
          ? text.replace(group, separator)
          : text,
      ];
    }
    const as = exported ? 'code' : entries.get('as');
    const height = settings?.height ?? Number(entries.get('height') ?? 0);
    let drawn: ReportPart;
    if (value.kind === 'list') {
      drawn =
        as === 'table'
          ? element('table', [
              element(
                'tbody',
                value.items.map(item => element('tr', [element('td', [item])]))
              ),
            ])
          : element(
              as === 'numbered' ? 'ol' : 'ul',
              value.items.map(item => element('li', [item]))
            );
    } else if (as === 'hex' || as === 'code' || (value.kind === 'code' && (!as || as === 'auto'))) {
      const format = value.kind === 'code' ? value.language : undefined;
      const language =
        as === 'hex'
          ? 'hex'
          : (entries.get('lang') ??
            (as === 'code' && format === 'hex' && !exported ? undefined : format));
      const text =
        as === 'hex'
          ? reportHex(value.bytes ?? utf8.encode(value.text))
          : as === 'code' && value.kind === 'code' && format === 'hex'
            ? (value.decoded ?? value.text)
            : value.text;
      drawn = {
        ...element('pre', [codeElement(text, language)]),
        maxHeight: height || REPORT_BLOCK_HEIGHT,
      };
    } else {
      const text = (value.kind === 'code' ? value.decoded : undefined) ?? value.text;
      const tag =
        as === 'quote'
          ? 'blockquote'
          : height || value.kind === 'paragraph' || text.includes('\n')
            ? 'p'
            : null;
      drawn = tag
        ? { ...element(tag, [text], { class: 'report-slot-text' }), height: height || undefined }
        : text;
    }
    return value.note
      ? [drawn, element('small', [value.note], { class: 'report-slot-note' })]
      : [drawn];
  }

  function render(tokens: Token[]): ReportPart[] {
    const root: ReportPart[] = [];
    const stack: { name: string; content: ReportPart[] }[] = [];
    const add = (...items: ReportPart[]) => (stack.at(-1)?.content ?? root).push(...items);

    function raw(text: string, isBlock: boolean) {
      const addText = (text: string) => {
        const container = stack.at(-1);
        const content = container ? decode(text) : text;
        if (content && !(container && tableContainers.has(container.name) && !content.trim()))
          add(content);
      };
      let end = 0;
      for (const match of text.matchAll(tagPattern)) {
        const start = match.index;
        const tag = match[0];
        addText(text.slice(end, start));
        end = start + tag.length;
        const inTable = stack.some(item => item.name === 'table');
        const read = reportTag(tag, inTable);
        if (!read) {
          add(tag);
          continue;
        }
        const { closing, name, tail } = read;
        if (closing) {
          const last = stack.at(-1);
          if (last?.name === name) stack.pop();
          else add(tag);
          continue;
        }
        const attrs = new Map<string, string>();
        for (const [, key, quoted, single, plain] of tail.matchAll(attributes)) {
          const lower = key.toLowerCase();
          if (!attrs.has(lower)) attrs.set(lower, decode(quoted ?? single ?? plain ?? ''));
        }
        const title = attrs.get('title');
        if (name === 'img') {
          const picture = image(attrs.get('src') ?? '', attrs.get('alt') ?? '', title);
          const options = ['width', 'height', 'align'].flatMap(key =>
            attrs.has(key) ? [`${key}=${attrs.get(key)}`] : []
          );
          if (options.length)
            picture.layout = imageLayout(reportOptions('image', options.join(',')).entries);
          add(picture);
          continue;
        }
        const href = name === 'a' ? reportLink(attrs.get('href') ?? '') : null;
        const align = attrs.get('align');
        const language = attrs.get('class');
        const el = element(name === 'a' && !href ? 'span' : name, [], {
          ...(href ? { href } : {}),
          ...(title ? { title } : {}),
          ...(name === 'details' && attrs.has('open') ? { open: true } : {}),
          ...(inTable &&
          (name === 'td' || name === 'th') &&
          align &&
          /^(left|center|right)$/.test(align)
            ? { align }
            : {}),
          ...(inTable && name === 'code' && language && /^language-[\w+-]+$/.test(language)
            ? { class: language }
            : {}),
        });
        el.rawBlock = isBlock;
        add(el);
        if (!voids.has(name) && !tail.endsWith('/')) stack.push({ name, content: el.children });
      }
      addText(text.slice(end));
    }

    for (const token of tokens) {
      switch (token.type) {
        case 'space':
          break;
        case 'reportSlot':
          add(...slot(token as ReportSlotToken));
          break;
        case 'reportEscape':
          add((token as ReportEscapeToken).text);
          break;
        case 'html': {
          const html = token as Tokens.HTML | Tokens.Tag;
          raw(html.text, html.block);
          break;
        }
        case 'text':
        case 'escape': {
          const text = token as Tokens.Text;
          add(...(text.tokens ? render(text.tokens) : [decode(text.text)]));
          break;
        }
        case 'paragraph': {
          const content = render((token as Tokens.Paragraph).tokens);
          add(...(stack.at(-1)?.name === 'p' ? content : paragraph(content)));
          break;
        }
        case 'heading': {
          const { depth, tokens: inline } = token as Tokens.Heading;
          const content = render(inline);
          const label =
            plainText(content)
              .toLowerCase()
              .trim()
              .replace(/[^\p{L}\p{N}\s_-]/gu, '')
              .replace(/\s+/g, '-') || 'section';
          let id = label;
          for (let n = 1; headings.has(id); n++) id = `${label}-${n}`;
          headings.add(id);
          add(...paragraph(content, 'h' + depth, { id }));
          break;
        }
        case 'br':
        case 'hr':
          add(element(token.type));
          break;
        case 'strong':
        case 'em':
        case 'del':
          add(element(token.type, render((token as Tokens.Strong).tokens)));
          break;
        case 'blockquote':
          add(element('blockquote', render((token as Tokens.Blockquote).tokens)));
          break;
        case 'codespan':
          add(element('code', [(token as Tokens.Codespan).text]));
          break;
        case 'code': {
          const { text, lang } = token as Tokens.Code;
          const language = /^[\w+#-]+/.exec(lang ?? '')?.[0];
          add({
            ...element('pre', [codeElement(text, language)]),
            maxHeight: REPORT_BLOCK_HEIGHT,
          });
          break;
        }
        case 'link': {
          const { href, title, tokens: inline } = token as Tokens.Link;
          const url = reportLink(href);
          const content = render(inline);
          add(
            ...(url
              ? [element('a', content, { href: url, ...(title ? { title: decode(title) } : {}) })]
              : content)
          );
          break;
        }
        case 'image': {
          const { href, title, text } = token as Tokens.Image;
          add(image(decode(href), decode(text), title ? decode(title) : undefined));
          break;
        }
        case 'list': {
          const { ordered, start, items } = token as Tokens.List;
          add(
            element(
              ordered ? 'ol' : 'ul',
              items.map(item =>
                element('li', [
                  ...(item.task
                    ? [
                        element('input', [], {
                          type: 'checkbox',
                          checked: !!item.checked,
                          disabled: true,
                        }),
                        ' ',
                      ]
                    : []),
                  ...render(item.tokens),
                ])
              ),
              ordered && start !== 1 ? { start: String(start) } : {}
            )
          );
          break;
        }
        case 'table': {
          const { header, rows, align } = token as Tokens.Table;
          const row = (cells: Tokens.TableCell[], head: boolean) =>
            element(
              'tr',
              cells.map((cell, i) =>
                element(
                  head ? 'th' : 'td',
                  render(cell.tokens),
                  align[i] ? { align: align[i] } : {}
                )
              )
            );
          add(
            element('table', [
              element('thead', [row(header, true)]),
              element(
                'tbody',
                rows.map(cells => row(cells, false))
              ),
            ])
          );
          break;
        }
        default:
          add(token.raw);
      }
    }
    return root;
  }
  if (!cache) return render(parsed.tokens);
  const links = JSON.stringify([
    node.syntax,
    parsed.tokens.links,
    node.images.map(image => image.url),
  ]);
  const before = new Map<string, ReportBlock[]>();
  if (cache.links === links) {
    for (const old of cache.blocks ?? []) {
      const { key } = old;
      const same = before.get(key);
      if (same) same.push(old);
      else before.set(key, [old]);
    }
  }
  const blocks = Array.from(reportBlocks(parsed.tokens), (tokens): ReportBlock => {
    const key = tokens
      .map(
        token => token.type + '\0' + (parsed.blockOccurrences.get(token) ?? '') + '\0' + token.raw
      )
      .join('\0');
    const old = before.get(key)?.shift();
    const previousHeadings = [...headings].join('\0');
    if (
      old &&
      (old.headings.length === 0 || old.previousHeadings === previousHeadings) &&
      [...old.slots].every(([name, value]) => values.get(name) === value) &&
      [...old.images].every(([address, value]) => images.get(address) === value) &&
      !(reportHighlighterReady() && reportAwaitsHighlight(old.parts))
    ) {
      for (const name of old.headings) headings.add(name);
      return old;
    }
    slotReads = new Map();
    imageReads = new Map();
    const prior = new Set(headings);
    const parts = render(tokens);
    return {
      key,
      parts,
      slots: slotReads,
      images: imageReads,
      previousHeadings,
      headings: [...headings].filter(name => !prior.has(name)),
    };
  });
  cache.links = links;
  cache.blocks = blocks;
  return blocks.flatMap(block => block.parts);
}

function paragraph(parts: ReportPart[], tag = 'p', attrs: Record<string, Attr> = {}): ReportPart[] {
  const result: ReportPart[] = [];
  let line: ReportPart[] = [];
  let properties = attrs;
  const flush = () => {
    if (line.some(part => typeof part !== 'string' || part.trim())) {
      const needsFlow =
        tag === 'p' && line.some(part => typeof part !== 'string' && inlineDisclosure(part));
      result.push(
        needsFlow ? element('div', line, { class: 'report-flow' }) : element(tag, line, properties)
      );
      properties = {};
    }
    line = [];
  };
  for (const part of parts.flatMap(inlineFlow)) {
    if (flowBlock(part)) {
      flush();
      result.push(part);
    } else line.push(part);
  }
  flush();
  return result;
}

function inlineDisclosure(part: ReportElement): boolean {
  return part.rawBlock === false && (part.tag === 'details' || part.tag === 'summary');
}

function flowBlock(part: ReportPart): boolean {
  return typeof part !== 'string' && block.has(part.tag) && !inlineDisclosure(part);
}

/** Lift a formatted block out of a surrounding inline emphasis or link. */
function inlineFlow(part: ReportPart): ReportPart[] {
  if (typeof part === 'string' || flowBlock(part) || !part.children.length || part.imageAddress)
    return [part];
  const parts = part.children.flatMap(inlineFlow);
  if (!parts.some(flowBlock)) return [part];
  const result: ReportPart[] = [];
  let chunk: ReportPart[] = [];
  for (const child of parts) {
    if (flowBlock(child)) {
      if (chunk.length) result.push({ ...part, children: chunk });
      result.push(child);
      chunk = [];
    } else chunk.push(child);
  }
  if (chunk.length) result.push({ ...part, children: chunk });
  return result;
}

export function plainText(parts: ReportPart[]): string {
  return parts.map(part => (typeof part === 'string' ? part : plainText(part.children))).join('');
}
