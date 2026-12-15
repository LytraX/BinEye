/**
 * The components a guide can use, each with the properties it takes, the data the build finds for
 * them, and its text form. How the app draws each is `DOC_VIEWS` (src-app/features/docs/
 * doc-components.tsx). Both tables are typed by `DocComponentData`: a component that misses a part
 * doesn't compile.
 */
import type { Inline } from './body';
import type { Drawing, DrawnNode } from './drawing';
import { wrapValue, wrapWords } from './text-format';

/** An op as a page names it */
export interface OpLink {
  title: string;
  address: string;
  category: string;
}

export interface DocComponentData {
  /** An op's name, a link to its page */
  Op: OpLink;
  /** An op's node with its ports, and what it does. On the op's own page it's the node alone */
  OpCard: { op: OpLink; line: Inline[] | null; drawing: Drawing };
  /** An op's example: its graph, drawn. `open`: what *Open in BitsMixer* opens */
  Example: { caption: Inline[]; drawing: Drawing; open: string };
  /** A shortcut, as the reader's system writes it */
  Keys: { keys: string[] };
  /** A remark, in a frame */
  Note: Record<string, never>;
  /** `width` and `height`: its size on the page, not the file's pixels */
  Picture: { src: string; caption: string; width: number; height: number };
}

export type DocComponentName = keyof DocComponentData;

/** What the build knows, for a component that names something of it; each throws on an unknown name */
export interface DocSource {
  opLink: (id: string) => OpLink;
  opCard: (id: string) => DocComponentData['OpCard'];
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
  node[side].map(port => `${port.label} (${port.words})`).join(', ');

function drawingText(drawing: Drawing, width: number): string[] {
  const title = (id: string) => drawing.nodes.find(n => n.id === id)?.title ?? id;
  const inner = width - 2;
  return drawing.nodes.flatMap(node => {
    if (node.kind !== 'op')
      return indent(
        namedValue(
          hexName(node.title, node.value?.form === 'hex'),
          node.error ?? node.value?.text ?? '',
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
    ]);
  });
}

export const DOC_COMPONENTS: { [Name in DocComponentName]: ComponentSpec<Name> } = {
  Op: {
    inline: true,
    children: false,
    props: ['id'],
    resolve: ({ id }, source) => source.opLink(id),
    text: ({ title }) => [title],
  },
  OpCard: {
    inline: false,
    children: false,
    props: ['id'],
    resolve: ({ id }, source) => source.opCard(id),
    text: ({ op, line, drawing }, { width, run }) => {
      const [node] = drawing.nodes;
      const ins = portNames(node, 'inputs');
      const outs = portNames(node, 'outputs');
      return [
        ...(line ? wrapWords(`${op.title}: ${run(line)}`, width) : []),
        ...wrapWords(
          [ins && `In: ${ins}`, outs && `Out: ${outs}`].filter(Boolean).join('\n'),
          width
        ),
      ];
    },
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
    props: ['keys'],
    resolve: ({ keys }) => ({ keys: keys.split('+') }),
    text: ({ keys }) => {
      const written = keys.join('+');
      return [
        keys.includes('Ctrl') ? `${written} (${written.replace('Ctrl', 'Cmd')} on macOS)` : written,
      ];
    },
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
