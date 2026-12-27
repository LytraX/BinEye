/**
 * Reads a page somebody wrote into the documentation's page model: a guide (`.mdx`) or an install
 * note (`.md`). The Markdown is parsed by `@mdx-js/rollup`; what it makes of the tree is left
 * unused, so nothing of MDX is in the app, and one model gives the page and its text form.
 *
 * A guide keeps three limits, so that it stays a text: only the documentation's own components,
 * their properties written out, and no imports, exports or `{expressions}`.
 */
import mdx from '@mdx-js/rollup';
import remarkGfm from 'remark-gfm';
import {
  DOC_COMPONENTS,
  isDocComponent,
  type DocSource,
} from '../../src-shared/typescript/docs/components';
import {
  headingId,
  plainText,
  type Block,
  type ComponentUse,
  type Inline,
} from '../../src-shared/typescript/docs/body';
import type { WrittenPage } from '../../src-shared/typescript/docs/site';

/** What the parser gives of a node: the parts read here */
interface Node {
  type: string;
  children?: Node[];
  value?: string | null;
  depth?: number;
  ordered?: boolean | null;
  /** A list item's check box */
  checked?: boolean | null;
  start?: number | null;
  url?: string;
  name?: string | null;
  attributes?: { type: string; name?: string; value?: unknown }[];
  position?: { start: { line: number; column: number } };
}

/** A link in a written page, and its line */
export interface WrittenLink {
  href: string;
  line: number;
}

/** A problem in a written page, at its line */
export class PageError extends Error {
  constructor(file: string, line: number | undefined, message: string) {
    super(`${file}${line ? `:${line}` : ''}: ${message}`);
    this.name = 'PageError';
  }
}

async function parse(file: string, text: string, format: 'md' | 'mdx'): Promise<Node> {
  let tree: Node | null = null;
  const plugin = mdx({
    format,
    remarkPlugins: [
      remarkGfm,
      () => (root: Node) => {
        tree = structuredClone(root);
        // Only the tree is wanted: an empty one compiles at once
        root.children = [];
      },
    ],
  });
  try {
    const transform = plugin.transform as (code: string, id: string) => Promise<unknown>;
    await transform(text, `${file}.${format}`);
  } catch (error) {
    const { line, reason } = error as { line?: number; reason?: string };
    throw new PageError(file, line, reason ?? (error as Error).message);
  }
  if (!tree) throw new PageError(file, undefined, 'the page was not read');
  return tree;
}

const INLINE_KINDS = { strong: 'strong', emphasis: 'em' } as const;

class Reader {
  /** Every link read so far */
  readonly links: WrittenLink[] = [];
  private readonly ids = new Set<string>();
  private readonly file: string;
  private readonly source: DocSource;

  constructor(file: string, source: DocSource) {
    this.file = file;
    this.source = source;
  }

  fail(node: Node, message: string): never {
    throw new PageError(this.file, node.position?.start.line, message);
  }

  blocks(nodes: readonly Node[]): Block[] {
    return nodes.map(node => this.block(node));
  }

  private block(node: Node): Block {
    const children = node.children ?? [];
    switch (node.type) {
      case 'heading': {
        const level = node.depth;
        if (level !== 2 && level !== 3)
          this.fail(node, `a heading of level ${level}: a page has levels 2 and 3 under its title`);
        const run = this.run(children);
        return { kind: 'heading', level, id: headingId(plainText(run), this.ids), children: run };
      }
      case 'paragraph':
        return { kind: 'paragraph', children: this.run(children) };
      case 'list':
        for (const item of children)
          if (typeof item.checked === 'boolean')
            this.fail(item, 'a list has no check boxes: a page has nothing to tick');
        return {
          kind: 'list',
          ...(node.ordered ? { start: node.start ?? 1 } : {}),
          items: children.map(item => this.blocks(item.children ?? [])),
        };
      case 'code':
        return { kind: 'code', text: node.value ?? '' };
      case 'blockquote':
        return { kind: 'quote', children: this.blocks(children) };
      case 'table': {
        const rows = children.map(row => (row.children ?? []).map(c => this.run(c.children ?? [])));
        return { kind: 'table', head: rows[0], rows: rows.slice(1) };
      }
      case 'thematicBreak':
        return { kind: 'rule' };
      case 'mdxJsxFlowElement': {
        const use = this.component(node);
        // An inline component alone on its line is a paragraph
        return DOC_COMPONENTS[use.name].inline
          ? { kind: 'paragraph', children: [use as ComponentUse<Inline[]>] }
          : use;
      }
      default:
        return this.refuse(node);
    }
  }

  private run(nodes: readonly Node[]): Inline[] {
    return nodes.map(node => this.inline(node));
  }

  private inline(node: Node): Inline {
    const children = node.children ?? [];
    switch (node.type) {
      case 'text':
        return (node.value ?? '').replace(/\s*\n\s*/g, ' ');
      case 'strong':
      case 'emphasis':
        return { kind: INLINE_KINDS[node.type], children: this.run(children) };
      case 'inlineCode':
        return { kind: 'code', children: [node.value ?? ''] };
      case 'link':
        this.links.push({ href: node.url ?? '', line: node.position?.start.line ?? 1 });
        return { kind: 'link', href: node.url ?? '', children: this.run(children) };
      case 'break':
        return { kind: 'break' };
      case 'mdxJsxTextElement': {
        const use = this.component(node);
        if (!DOC_COMPONENTS[use.name].inline)
          this.fail(node, `<${use.name}> is a block: it goes on lines of its own`);
        return use as ComponentUse<Inline[]>;
      }
      default:
        return this.refuse(node);
    }
  }

  private component(node: Node): ComponentUse<Block[]> {
    const name = node.name ?? '';
    if (!isDocComponent(name)) {
      this.fail(
        node,
        `<${name}> isn't one of the documentation's components (${Object.keys(DOC_COMPONENTS).join(', ')})`
      );
    }
    const spec = DOC_COMPONENTS[name];
    const props: Record<string, string> = {};
    for (const { type, name: prop, value } of node.attributes ?? []) {
      if (type !== 'mdxJsxAttribute' || prop === undefined || typeof value !== 'string')
        this.fail(node, `<${name}>: a property is written out (name="value"), not an expression`);
      if (!spec.props.includes(prop) && !spec.oneOf?.includes(prop))
        this.fail(node, `<${name}> has no property "${prop}"`);
      if (prop in props) this.fail(node, `<${name}> has the property "${prop}" twice`);
      props[prop] = value;
    }
    for (const prop of spec.props)
      if (!props[prop]) this.fail(node, `<${name}> needs the property "${prop}"`);
    if (spec.oneOf && spec.oneOf.filter(prop => props[prop]).length !== 1)
      this.fail(node, `<${name}> takes one of the properties ${spec.oneOf.join(' and ')}`);
    const children = node.children ?? [];
    if (children.length && !spec.children)
      this.fail(node, `<${name}> holds nothing: write <${name} … />`);
    if (!children.length && spec.children) this.fail(node, `<${name}> is empty`);
    let data;
    try {
      data = spec.resolve(props, this.source);
    } catch (error) {
      const { message } = error as Error;
      this.fail(node, `<${name}>: ${message}`);
    }
    return {
      kind: 'component',
      name,
      data,
      ...(children.length ? { children: this.blocks(children) } : {}),
    } as ComponentUse<Block[]>;
  }

  private refuse(node: Node): never {
    switch (node.type) {
      case 'mdxjsEsm':
        return this.fail(node, 'a guide has no imports and no exports');
      case 'mdxFlowExpression':
      case 'mdxTextExpression':
        return this.fail(node, 'a guide has no {expressions}: write the text itself');
      case 'image':
        return this.fail(node, 'a picture is <Picture src="…" caption="…" />');
      default:
        return this.fail(node, `"${node.type}" isn't something a page can hold`);
    }
  }
}

/** An install note: its first heading is the title, its first paragraph says what it's about */
export async function readNote(
  file: string,
  text: string,
  source: DocSource
): Promise<WrittenPage & { links: WrittenLink[] }> {
  const reader = new Reader(file, source);
  const { children = [] } = await parse(file, text, 'md');
  const [title, lead, ...rest] = children;
  if (title?.type !== 'heading' || title.depth !== 1 || lead?.type !== 'paragraph')
    throw new PageError(file, 1, 'an install note starts with its title and a paragraph');
  const [first, about] = reader.blocks([{ ...title, type: 'paragraph' }, lead]);
  return {
    title: first.kind === 'paragraph' ? plainText(first.children) : '',
    description: about.kind === 'paragraph' ? about.children : [],
    words: [],
    body: reader.blocks(rest),
    links: reader.links,
  };
}

const FRONT = /^---\r?\n([\s\S]*?)\r?\n---(?=\r?\n)/;
const FRONT_NAMES = ['title', 'description', 'order', 'words'];

const textOf = (node: Node): string => node.value ?? (node.children ?? []).map(textOf).join('');

/** Why a title or a description, which show as they are written, isn't plain text; or null */
async function markupIn(file: string, value: string): Promise<string | null> {
  if (/^(["'])(?:(?!\1).)*\1$/.test(value)) return 'quotes around it';
  return textOf(await parse(file, value, 'md')) === value ? null : 'Markdown in it';
}

/** A guide: between its first two `---` its title, description, order and search words */
export async function readGuide(
  file: string,
  text: string,
  source: DocSource
): Promise<WrittenPage & { order: number; links: WrittenLink[] }> {
  const front = FRONT.exec(text);
  if (!front) throw new PageError(file, 1, 'a guide starts with --- title, description, order ---');
  const values: Record<string, string> = {};
  for (const [i, line] of front[1].split(/\r?\n/).entries()) {
    const [, name, value] = /^(\w+):\s*(.+?)\s*$/.exec(line) ?? [];
    if (!name || !FRONT_NAMES.includes(name))
      throw new PageError(
        file,
        i + 2,
        `"${line}": a line here is one of ${FRONT_NAMES.join(', ')}`
      );
    if (name in values) throw new PageError(file, i + 2, `the guide's ${name} is there twice`);
    const markup = name === 'title' || name === 'description' ? await markupIn(file, value) : null;
    if (markup)
      throw new PageError(file, i + 2, `the ${name} has ${markup}: it shows as it is written`);
    values[name] = value;
  }
  for (const name of ['title', 'description', 'order'])
    if (!values[name]) throw new PageError(file, 1, `the guide has no ${name}`);
  const order = Number(values.order);
  if (!Number.isInteger(order)) throw new PageError(file, 1, 'the order is a whole number');
  // Its lines stay, empty, so a problem is said at the file's own line
  const body = text.replace(FRONT, part => part.replace(/[^\n]/g, ''));
  const { children = [] } = await parse(file, body, 'mdx');
  const reader = new Reader(file, source);
  return {
    title: values.title,
    description: [values.description],
    order,
    words: values.words ? values.words.split(/,\s*/) : [],
    body: reader.blocks(children),
    links: reader.links,
  };
}
