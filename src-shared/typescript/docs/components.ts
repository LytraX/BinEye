/**
 * The components a guide can use, each with the properties it takes, the data the build finds for
 * them, and its text form. How the app draws each is `DOC_VIEWS` (src-app/features/docs/
 * doc-components.tsx). Both tables are typed by `DocComponentData`: a component that misses a part
 * doesn't compile.
 */
import type { Inline } from './body';
import type { Drawing, DrawnNode, DrawnValue } from './drawing';
import { keysData, keysText, type KeyNames, type KeysData } from './keys';
import { wrapValue, wrapWords } from './text-format';

/** An op or a node as a page names it */
export interface PageLink {
  title: string;
  address: string;
  category: string;
}

/** A node with its ports, and what it does (`line`). On its own page it's the node alone */
interface Card {
  page: PageLink;
  line: Inline[] | null;
  drawing: Drawing;
}

export interface DocComponentData {
  /** An op's name, a link to its page */
  Op: PageLink;
  /** A node's name, and a calculator operation's: links to their pages */
  Node: PageLink;
  Operation: PageLink;
  OpCard: Card;
  NodeCard: Card;
  /** An example: its graph, drawn. `open`: the document its button opens, by its name */
  Example: { caption: Inline[]; drawing: Drawing; open: string };
  /** A shortcut, as the reader's system writes it */
  Keys: KeysData;
  /** A setting's name, a link to its section of the settings screen */
  Setting: { title: string; section: string; address: string };
  /** A remark, in a frame */
  Note: Record<string, never>;
  /** `width` and `height`: its size on the page, not the file's pixels */
  Picture: { src: string; caption: string; width: number; height: number };
}

export type DocComponentName = keyof DocComponentData;

/** What the build knows, for a component that names something of it; each throws on an unknown name */
export interface DocSource {
  keyNames: KeyNames;
  /** One of the app's shortcuts, the first way to press it */
  shortcut: (id: string) => KeysData;
  setting: (id: string) => DocComponentData['Setting'];
  opLink: (id: string) => PageLink;
  opCard: (id: string) => DocComponentData['OpCard'];
  /**
   * A node by its tool's key (`selector.bit-range`, `monitor.hex`); where two tools have one of that
   * name, the guide's own tool's, or `words/reroute` to say which
   */
  nodeLink: (key: string) => PageLink;
  nodeCard: (key: string) => DocComponentData['NodeCard'];
  example: (op: string, id: string) => DocComponentData['Example'];
  /** A picture by its path from the guide */
  picture: (src: string) => Omit<DocComponentData['Picture'], 'caption'>;
}

export interface TextTools {
  /** The columns there are */
  width: number;
  run: (children: readonly Inline[]) => string;
}

interface ComponentSpec<Name extends DocComponentName> {
  /** Stands in a line of text; the others are blocks */
  inline: boolean;
  /** Holds text of its own between its tags */
  children: boolean;
  props: readonly string[];
  /** Properties of which it takes one */
  oneOf?: readonly string[];
  resolve: (props: Record<string, string>, source: DocSource) => DocComponentData[Name];
  /** In plain text, in lines; `children`: its own text's lines */
  text: (data: DocComponentData[Name], tools: TextTools, children: string[]) => string[];
}

const indent = (lines: readonly string[], by = 2) =>
  lines.map(line => (line ? ' '.repeat(by) + line : line));

/** A named value: on its name's line when it's short, else in lines under it */
function namedValue(name: string, text: string, width: number): string[] {
  if (!text.includes('\n') && name.length + text.length + 2 <= width) return [`${name}: ${text}`];
  return [`${name}:`, ...indent(wrapValue(text, width - 2))];
}

/** A name whose value is in hex says so */
const hexName = (name: string, hex: boolean | undefined) => (hex ? `${name} (hex)` : name);

const portNames = (node: DrawnNode, side: 'inputs' | 'outputs') =>
  node[side]
    .filter(port => port.label || port.words)
    .map(port => (port.words ? `${port.label} (${port.words})` : port.label))
    .join(', ');

/** A value on its own lines, or with what's known of it: "4660 = 0x1234 (16 bits, unsigned)" */
const valueText = ({ text, note }: DrawnValue, isList: boolean) => {
  if (note === undefined) return text;
  const lines = text ? text.split('\n') : [];
  return isList ? [...lines, `(${note})`].join('\n') : `${lines.join(' = ')} (${note})`;
};

const holdsList = ({ inputs, outputs }: DrawnNode) =>
  [...inputs, ...outputs].some(({ type }) => type.startsWith('list'));

function drawingText(drawing: Drawing, width: number): string[] {
  const title = (id: string) => drawing.nodes.find(n => n.id === id)?.title ?? id;
  const inner = width - 2;
  return drawing.nodes.flatMap(node => {
    if (node.kind === 'input' || node.kind === 'result')
      return indent(
        namedValue(
          hexName(node.title, node.value?.form === 'hex'),
          node.error ?? (node.value ? valueText(node.value, holdsList(node)) : ''),
          inner
        )
      );
    const from = drawing.wires.filter(w => w.to.node === node.id).map(w => title(w.from.node));
    const head = from.length ? `${node.title}, from ${from.join(' and ')}` : node.title;
    return indent([
      ...wrapWords(head, inner),
      ...node.params
        .filter(p => p.value !== undefined)
        .flatMap(p => indent(namedValue(hexName(p.label, p.hex), p.value ?? '', inner - 2))),
      ...(node.value ? indent(valueText(node.value, false).split('\n')) : []),
    ]);
  });
}

function cardText({ page, line, drawing }: Card, { width, run }: TextTools): string[] {
  const [node] = drawing.nodes;
  const ins = portNames(node, 'inputs');
  const outs = portNames(node, 'outputs');
  return [
    ...(line ? wrapWords(`${page.title}: ${run(line)}`, width) : []),
    ...(ins || outs
      ? wrapWords([ins && `In: ${ins}`, outs && `Out: ${outs}`].filter(Boolean).join('\n'), width)
      : []),
  ];
}

export const DOC_COMPONENTS: { [Name in DocComponentName]: ComponentSpec<Name> } = {
  Op: {
    inline: true,
    children: false,
    props: ['id'],
    resolve: ({ id }, source) => source.opLink(id),
    text: ({ title }) => [title],
  },
  Node: {
    inline: true,
    children: false,
    props: ['id'],
    resolve: ({ id }, source) => source.nodeLink(id),
    text: ({ title }) => [title],
  },
  Operation: {
    inline: true,
    children: false,
    props: ['id'],
    resolve: ({ id }, source) => source.nodeLink(`operation.${id}`),
    text: ({ title }) => [title],
  },
  OpCard: {
    inline: false,
    children: false,
    props: ['id'],
    resolve: ({ id }, source) => source.opCard(id),
    text: cardText,
  },
  NodeCard: {
    inline: false,
    children: false,
    props: ['id'],
    resolve: ({ id }, source) => source.nodeCard(id),
    text: cardText,
  },
  Example: {
    inline: false,
    children: false,
    props: ['op', 'id'],
    resolve: ({ op, id }, source) => source.example(op, id),
    text: ({ caption, drawing }, { width, run }) => [
      ...wrapWords(run(caption), width),
      '',
      ...drawingText(drawing, width),
    ],
  },
  Keys: {
    inline: true,
    children: false,
    props: [],
    oneOf: ['keys', 'id'],
    resolve: ({ keys, id }, source) =>
      id ? source.shortcut(id) : keysData({ keys: [keys] }, source.keyNames),
    text: keys => [keysText(keys)],
  },
  Setting: {
    inline: true,
    children: false,
    props: ['id'],
    resolve: ({ id }, source) => source.setting(id),
    text: ({ title, section }) => [`${title} (${section})`],
  },
  Note: {
    inline: false,
    children: true,
    props: [],
    resolve: () => ({}),
    text: (_, __, children) => indent(children, 4),
  },
  Picture: {
    inline: false,
    children: false,
    props: ['src', 'caption'],
    resolve: ({ src, caption }, source) => ({ ...source.picture(src), caption }),
    text: ({ caption }, { width }) => wrapWords(`[${caption}]`, width),
  },
};

export const isDocComponent = (name: string): name is DocComponentName =>
  Object.keys(DOC_COMPONENTS).includes(name);

/** Its text, whichever component it is: the table's entry gets its own data */
export function componentText<Name extends DocComponentName>(
  name: Name,
  data: DocComponentData[Name],
  tools: TextTools,
  children: string[]
): string[] {
  return DOC_COMPONENTS[name].text(data, tools, children);
}
