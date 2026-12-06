import type { Token, Tokens } from 'marked';
import {
  reportMarkdown,
  type ReportEscapeToken,
  type ReportSlotToken,
} from '@shared/tools/bitsmixer/projection/report-markdown';
import type { ReportNode } from '@shared/tools/bitsmixer/projection/sheet';
import { safeImageData } from './report-images';

export type ReportValue =
  | { kind: 'waiting' }
  | { kind: 'error'; text: string }
  | { kind: 'inline' | 'paragraph'; text: string; note?: string }
  | { kind: 'code'; text: string; language?: string; note?: string }
  | { kind: 'image'; data: string }
  | { kind: 'list'; items: string[]; note?: string };

export type ReportValues = ReadonlyMap<string, ReportValue>;
type Attr = string | boolean;
export type ReportPart = string | ReportElement;
export interface ReportElement {
  tag: string;
  attrs: Record<string, Attr>;
  children: ReportPart[];
  imageAddress?: string;
}

const allowed = new Set([
  'br',
  'kbd',
  'sub',
  'sup',
  'details',
  'summary',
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
const block = new Set(['p', 'pre', 'ul', 'ol', 'table', 'details', 'blockquote']);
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

/** Builds only allow-listed elements. The stack joins raw open and close tags across tokens. */
export function renderReport(
  node: ReportNode,
  values: ReportValues,
  stored: ReadonlyMap<string, ReportValue> = new Map()
): ReportPart[] {
  const images = new Map(node.images.map(image => [image.url, stored.get(image.source)]));
  const headings = new Set<string>();

  function image(address: string, alt: string, title?: string): ReportElement {
    const saved = images.get(address);
    const data = safeImageData(saved?.kind === 'image' ? saved.data : address);
    const attrs = { alt, ...(title ? { title } : {}) };
    if (data) return element('img', [], { ...attrs, src: data });
    if (images.has(address) && (!saved || saved.kind === 'waiting'))
      return element('span', [alt || 'Stored image', ' · Waiting…'], {
        class: 'report-slot-waiting',
      });
    if (saved?.kind === 'error')
      return element('span', [alt || 'Stored image', ' · ', saved.text], {
        class: 'report-slot-error',
      });
    const url = reportLink(address);
    if (!url || !/^https?:/.test(url)) return element('span', [alt || 'Image unavailable']);
    return {
      ...element('span', [alt || 'External image', ' · ', address], {
        class: 'report-image-placeholder',
      }),
      imageAddress: address,
    };
  }

  function slot(name: string): ReportPart[] {
    const value = values.get(name);
    if (!value) return [element('span', [name], { class: 'report-slot-unwired' })];
    if (value.kind === 'waiting')
      return [element('span', ['Waiting…'], { class: 'report-slot-waiting' })];
    if (value.kind === 'error')
      return [element('span', [value.text], { class: 'report-slot-error' })];
    if (value.kind === 'image') return [image(value.data, name)];
    let drawn: ReportPart;
    if (value.kind === 'list') {
      drawn = element(
        'ul',
        value.items.map(item => element('li', [item]))
      );
    } else if (value.kind === 'code') {
      drawn = element('pre', [
        element(
          'code',
          [value.text],
          value.language ? { class: 'language-' + value.language } : {}
        ),
      ]);
    } else {
      drawn =
        value.kind === 'paragraph'
          ? element('p', [value.text], { class: 'report-slot-text' })
          : value.text;
    }
    return value.note
      ? [drawn, element('small', [value.note], { class: 'report-slot-note' })]
      : [drawn];
  }

  function render(tokens: Token[]): ReportPart[] {
    const root: ReportPart[] = [];
    const stack: { name: string; content: ReportPart[] }[] = [];
    const add = (...items: ReportPart[]) => (stack.at(-1)?.content ?? root).push(...items);

    function raw(text: string) {
      let end = 0;
      for (const match of text.matchAll(tagPattern)) {
        const start = match.index;
        const tag = match[0];
        add(text.slice(end, start));
        end = start + tag.length;
        if (tag.startsWith('<!--')) {
          add(tag);
          continue;
        }
        const read = /^<(\/?)([\w:-]+)([\s\S]*)>$/.exec(tag);
        if (!read) {
          add(tag);
          continue;
        }
        const [, closing, tagName, tail] = read;
        const name = tagName.toLowerCase();
        if (!allowed.has(name)) {
          add(tag);
          continue;
        }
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
          add(image(attrs.get('src') ?? '', attrs.get('alt') ?? '', title));
          continue;
        }
        const href = name === 'a' ? reportLink(attrs.get('href') ?? '') : null;
        const el = element(name === 'a' && !href ? 'span' : name, [], {
          ...(href ? { href } : {}),
          ...(title ? { title } : {}),
          ...(name === 'details' && attrs.has('open') ? { open: true } : {}),
        });
        add(el);
        if (!voids.has(name) && !tail.endsWith('/')) stack.push({ name, content: el.children });
      }
      if (end < text.length) add(text.slice(end));
    }

    for (const token of tokens) {
      switch (token.type) {
        case 'space':
          break;
        case 'reportSlot':
          add(...slot((token as ReportSlotToken).name));
          break;
        case 'reportEscape':
          add((token as ReportEscapeToken).text);
          break;
        case 'html':
          raw((token as Tokens.HTML | Tokens.Tag).text);
          break;
        case 'text':
        case 'escape': {
          const text = token as Tokens.Text;
          add(...(text.tokens ? render(text.tokens) : [decode(text.text)]));
          break;
        }
        case 'paragraph':
          add(...paragraph(render((token as Tokens.Paragraph).tokens)));
          break;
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
        case 'blockquote':
          add(element(token.type, render((token as Tokens.Strong).tokens)));
          break;
        case 'codespan':
          add(element('code', [decode((token as Tokens.Codespan).text)]));
          break;
        case 'code': {
          const { text, lang } = token as Tokens.Code;
          const language = /^[\w+-]+/.exec(lang ?? '')?.[0];
          add(
            element('pre', [
              element('code', [text], language ? { class: 'language-' + language } : {}),
            ])
          );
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
  return render(reportMarkdown(node).tokens);
}

function paragraph(parts: ReportPart[], tag = 'p', attrs: Record<string, Attr> = {}): ReportPart[] {
  const result: ReportPart[] = [];
  let line: ReportPart[] = [];
  let properties = attrs;
  const flush = () => {
    if (line.some(part => typeof part !== 'string' || part.trim())) {
      result.push(element(tag, line, properties));
      properties = {};
    }
    line = [];
  };
  for (const part of parts.flatMap(inlineFlow)) {
    if (typeof part !== 'string' && block.has(part.tag)) {
      flush();
      result.push(part);
    } else line.push(part);
  }
  flush();
  return result;
}

/** Lift a formatted block out of a surrounding inline emphasis or link. */
function inlineFlow(part: ReportPart): ReportPart[] {
  if (typeof part === 'string' || block.has(part.tag) || !part.children.length || part.imageAddress)
    return [part];
  const parts = part.children.flatMap(inlineFlow);
  if (!parts.some(child => typeof child !== 'string' && block.has(child.tag))) return [part];
  const result: ReportPart[] = [];
  let chunk: ReportPart[] = [];
  for (const child of parts) {
    if (typeof child !== 'string' && block.has(child.tag)) {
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
