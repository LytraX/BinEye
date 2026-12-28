import { nameHistoryEdit } from '@/bitsmixer/stores/history-hint';
/**
 * A bytes or text wire dropped on a Tree view: the Tree view takes parsed data, so
 * the drop puts a parser between them, already wired, where it overlaps nothing: to the Tree view's
 * left at its top's height when that's free, else the nearest free spot around it, in view when
 * there's room there.
 *
 * **Which parser**: Parse JSON, unless the data clearly is YAML or TOML:
 * - **the name** of the file the wire comes from (a File node's, or an Input's loaded file, through
 *   the ops before it): `.yaml` or `.yml` is Parse YAML, `.toml` Parse TOML;
 * - **else its first bytes** (an Input's own, or 4 KiB the engine gives for the wire), their first
 *   line that isn't blank or a comment: `---`, `%YAML`, `- item` or `key: value` is YAML; `key =
 *   value`, or a `[table]` with a `key = value` line after it, is TOML. Anything else, JSON.
 *
 * **XML**: a name ending in `.xml`, `.svg`, `.xsd`, `.xslt`, `.pom`, `.csproj` and the
 * like (XML_NAMES), else text that starts with `<?xml`, a comment, the doctype or a tag, or UTF-16
 * with a BOM and a `<`.
 *
 * **HTML**: a name ending in `.html` or `.htm` (`.xhtml` stays XML), else text that
 * starts, after white space and a BOM, with `<!doctype html` or `<html`, ignoring case. Checked
 * before XML's look at the first bytes, which a page would also pass.
 *
 * **JSON's dialect**, by the name alone: `.json5` is JSON5; `.jsonc`, `tsconfig*.json`,
 * `jsconfig.json`, `settings.json` and a `.json` in a `.vscode` folder are JSONC; else JSON.
 */
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import { socketsOf, type EdgeSockets, type PortRef } from '@shared/domain/edges';
import { findFreeNear } from '@shared/domain/placement';
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import {
  MONITOR_IN,
  type BmEdge,
  type BmSheet,
  type OpNode,
} from '@shared/tools/bitsmixer/projection/sheet';
import type { ImageType } from '@shared/tools/bitsmixer/image-model';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { defaultParams } from '@shared/tools/bitsmixer/projection/op-defaults';
import {
  converterOf,
  liftedPorts,
  wiredInputType,
  wiredSource,
} from '@shared/tools/bitsmixer/edit/wires';
import {
  converterOutput,
  DECODE_IMAGE,
  DRAW_SVG,
  type ActiveConverter,
} from '@shared/tools/bitsmixer/projection/converters';
import { itemOf } from '@shared/tools/bitsmixer/list-types';
import { estimatedSize } from '@shared/tools/bitsmixer/edit/node-sizes';
import { sheetNodeRect } from '@/bitsmixer/stores/node-size';

export const PARSE_JSON = 'parse.json.parse';
export const PARSE_YAML = 'parse.yaml.parse';
export const PARSE_TOML = 'parse.toml.parse';
export const PARSE_XML = 'parse.xml.parse';
export const PARSE_HTML = 'parse.html.parse';

/** The names XML files go by: XML itself and the formats built on it */
const XML_NAMES =
  /\.(xml|svg|xsd|xsl|xslt|pom|csproj|vbproj|fsproj|vcxproj|props|targets|nuspec|resx|xaml|plist|rss|atom|xhtml|wsdl|kml|gpx|opml|xlf|xliff|config)$/;
/** The room between the inserted node and the Tree view */
const GAP = 60;
/** The bytes looked at when no name says */
export const SNIFF_BYTES = 4096;

/** The parser a file's name says, or null when it says none */
export function parserForName(name: string | null | undefined): string | null {
  if (!name) return null;
  const n = name.toLowerCase();
  if (n.endsWith('.yaml') || n.endsWith('.yml')) return PARSE_YAML;
  if (n.endsWith('.toml')) return PARSE_TOML;
  if (n.endsWith('.json') || n.endsWith('.json5') || n.endsWith('.jsonc')) return PARSE_JSON;
  if (n.endsWith('.html') || n.endsWith('.htm')) return PARSE_HTML;
  if (XML_NAMES.test(n)) return PARSE_XML;
  return null;
}

/** Parse JSON's dialect for a file's name: 'json5', 'jsonc', or null (JSON) */
export function dialectForName(name: string | null | undefined): 'json5' | 'jsonc' | null {
  if (!name) return null;
  const n = name.toLowerCase().replace(/\\/g, '/');
  const base = n.slice(n.lastIndexOf('/') + 1);
  if (base.endsWith('.json5')) return 'json5';
  if (base.endsWith('.jsonc')) return 'jsonc';
  if (!base.endsWith('.json')) return null;
  if (/^tsconfig.*\.json$/.test(base) || base === 'jsconfig.json' || base === 'settings.json')
    return 'jsonc';
  if (/(^|\/)\.vscode\/[^/]+$/.test(n)) return 'jsonc';
  return null;
}

const TOML_KEY = String.raw`(?:[A-Za-z0-9_-]+|"[^"\n]*"|'[^'\n]*')`;
const TOML_HEADER = new RegExp(
  String.raw`^\[\[?\s*${TOML_KEY}(?:\s*\.\s*${TOML_KEY})*\s*\]\]?\s*(?:#.*)?$`
);
const TOML_PAIR = new RegExp(String.raw`^${TOML_KEY}(?:\s*\.\s*${TOML_KEY})*\s*=\s*\S`);
const YAML_PAIR = /^(?:"[^"\n]*"|'[^'\n]*'|[^\s:{}[\],#"'&*!|>%@`][^:\n]*?)\s*:(?:\s|$)/;

/** A look at the first bytes (the module's comment says what it finds) */
export function parserForText(head: Uint8Array): string {
  // UTF-16 with a BOM and a `<` first: XML
  if (
    head.length >= 4 &&
    ((head[0] === 0xff && head[1] === 0xfe && head[2] === 0x3c && head[3] === 0) ||
      (head[0] === 0xfe && head[1] === 0xff && head[2] === 0 && head[3] === 0x3c))
  )
    return PARSE_XML;
  let text = new TextDecoder('utf-8', { fatal: false }).decode(head.subarray(0, SNIFF_BYTES));
  if (text.startsWith('ο»Ώ')) text = text.slice(1);
  // An HTML page: its doctype or its html element first
  if (/^\s*<(!doctype\s+html[\s>]|html[\s>])/i.test(text)) return PARSE_HTML;
  // `<?xml`, or a tag (a name, a comment, the doctype) as the first thing
  if (/^\s*<(\?xml[\s?]|!--|!DOCTYPE[\s>]|[A-Za-z_:\u00C0-\uFFFD])/.test(text)) return PARSE_XML;
  const lines = text.split(/\r?\n/).map(l => l.trim());
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.startsWith('#')) continue;
    if (/^(---|\.\.\.|%YAML|%TAG)(\s|$)/.test(line)) return PARSE_YAML;
    if (TOML_PAIR.test(line)) return PARSE_TOML;
    if (TOML_HEADER.test(line)) {
      // `[1]` is JSON too: a table is TOML when a key = value follows it
      const rest = lines.slice(i + 1).find(l => l && !l.startsWith('#'));
      if (rest && (TOML_PAIR.test(rest) || TOML_HEADER.test(rest))) return PARSE_TOML;
      return PARSE_JSON;
    }
    if (/^-(\s|$)/.test(line) || YAML_PAIR.test(line)) return PARSE_YAML;
    return PARSE_JSON;
  }
  return PARSE_JSON;
}

/**
 * Where the wire's data comes from: the File or Input node it starts at, through the ops before
 * it (each op's first wired input), and that source's file name if it has one
 */
export function sourceOf(
  sheet: Pick<BmSheet, 'nodes' | 'edges'>,
  from: PortRef
): { node: string; name: string | null; inline: Uint8Array | null } | null {
  let at: string | null = from.node;
  for (let guard = 0; at && guard < 64; guard++) {
    const n = sheet.nodes.find(x => x.id === at);
    if (!n) return null;
    if (n.kind === 'file' || n.kind === 'input') {
      const src = n.source ? useSourceStore.getState().sources[n.source] : undefined;
      const ref = src?.ref as
        | { kind?: string; name?: string; origin?: { name?: string } }
        | undefined;
      const name = ref?.kind === 'file' ? (ref.name ?? null) : (ref?.origin?.name ?? null);
      const value = src?.value as { text?: string; hex?: string } | null | undefined;
      let inline: Uint8Array | null = null;
      if (value && typeof value.text === 'string') {
        inline = new TextEncoder().encode(value.text.slice(0, SNIFF_BYTES));
      } else if (value && typeof value.hex === 'string') {
        const hex = value.hex.replace(/[^0-9a-fA-F]/g, '').slice(0, 2 * SNIFF_BYTES);
        inline = new Uint8Array(hex.length >> 1);
        for (let i = 0; i < inline.length; i++)
          inline[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
      }
      return { node: n.id, name, inline };
    }
    if (n.kind !== 'op') return null;
    const e = sheet.edges.find(x => x.to.node === n.id);
    at = e ? e.from.node : null;
  }
  return null;
}

/** The parser to put between `from` and a Tree view, when it can be told now; null: ask the engine */
export function parserNow(sheet: Pick<BmSheet, 'nodes' | 'edges'>, from: PortRef): string | null {
  const src = sourceOf(sheet, from);
  if (!src) return null;
  const byName = parserForName(src.name);
  if (byName) return byName;
  // An Input's own bytes, when the wire is its own
  if (src.node === from.node && src.inline) return parserForText(src.inline);
  return null;
}

/** The parser for the wire's data, from its first bytes in the engine (Parse JSON when it can't) */
export async function parserFromEngine(from: PortRef): Promise<string> {
  try {
    const end = engineEndOf(useSheetStore.getState(), from);
    if (!end) return PARSE_JSON;
    const client = await runtime.ensureClient({ now: true });
    const w = await client.request(end.node, end.port, 0, SNIFF_BYTES, { priority: 10 }).result;
    return parserForText(w.bytes);
  } catch {
    return PARSE_JSON;
  }
}

type Canvas = Pick<NodeCanvasEngine, 'getNodeRect' | 'getContainerRect' | 'getViewport'>;

/** Each node's box on the sheet: as the canvas measured it, else by its estimated size */
function rectsOn(engine: Canvas) {
  return (id: string) => {
    const n = useSheetStore.getState().nodes.find(x => x.id === id);
    return engine.getNodeRect(id) ?? (n ? sheetNodeRect(n) : null);
  };
}

/** The free spot nearest to `wanted`, in the visible area when there's room there */
function freeNear(
  engine: Canvas,
  size: { width: number; height: number },
  wanted: { x: number; y: number }
): { x: number; y: number } {
  const rectOf = rectsOn(engine);
  const existing = useSheetStore.getState().nodes.flatMap(n => rectOf(n.id) ?? []);
  const rect = engine.getContainerRect();
  const { x, y, zoom } = engine.getViewport();
  const within = rect
    ? {
        left: -x / zoom,
        top: -y / zoom,
        right: (rect.width - x) / zoom,
        bottom: (rect.height - y) / zoom,
      }
    : undefined;
  return findFreeNear(size, existing, wanted, { within });
}

/** Inserts `op` (a parser) between `from` and the Tree view `tree`; its id, or null when it couldn't */
export function insertParseJson(
  engine: Canvas,
  from: PortRef,
  tree: string,
  op: string = PARSE_JSON,
  sockets: EdgeSockets = {}
): string | null {
  nameHistoryEdit('insertParse');
  const store = useSheetStore.getState();
  const target = store.nodes.find(n => n.id === tree);
  if (target?.kind !== 'monitor.tree') return null;
  const rectOf = rectsOn(engine);
  const size = estimatedSize({ kind: 'op', op });
  const treeRect = rectOf(tree) ?? { x: target.x, y: target.y, width: 0, height: 0 };
  const at = freeNear(engine, size, {
    x: Math.round(treeRect.x - size.width - GAP),
    y: Math.round(treeRect.y),
  });
  const id = store.addNode({ kind: 'op', op }, at);
  // Parse JSON in the dialect the file's name says
  if (op === PARSE_JSON) {
    const dialect = dialectForName(sourceOf(useSheetStore.getState(), from)?.name);
    if (dialect) useSheetStore.getState().setParam(id, 'dialect', dialect);
  }
  const s = useSheetStore.getState();
  if (
    !s.connect(from, { node: id, port: 'in' }, socketsOf({ fromTwin: sockets.fromTwin })) ||
    !s.connect(
      { node: id, port: 'out' },
      { node: tree, port: MONITOR_IN },
      socketsOf({ toTwin: sockets.toTwin })
    )
  ) {
    s.removeNode(id);
    return null;
  }
  return id;
}

/** Text to number, put between a text wire and a number port it's dropped on */
export const TEXT_TO_NUMBER = 'bridge.text.to-number';

/**
 * Text (or a list of texts) dropped on a number port ( 1.2's converter, as a node): Text
 * to number between them, left of the target, its mark and separator shown to be chosen. The new
 * node's id, or null when the wires can't be made
 */
export function insertTextToNumber(
  engine: Canvas,
  from: PortRef,
  to: PortRef,
  sockets: EdgeSockets = {}
): string | null {
  nameHistoryEdit('insertParse');
  const store = useSheetStore.getState();
  const target = store.nodes.find(n => n.id === to.node);
  if (!target) return null;
  const rectOf = rectsOn(engine);
  const size = estimatedSize({ kind: 'op', op: TEXT_TO_NUMBER });
  const targetRect = rectOf(to.node) ?? { x: target.x, y: target.y, width: 0, height: 0 };
  const at = freeNear(engine, size, {
    x: Math.round(targetRect.x - size.width - GAP),
    y: Math.round(targetRect.y),
  });
  const id = store.addNode({ kind: 'op', op: TEXT_TO_NUMBER }, at);
  const s = useSheetStore.getState();
  if (
    !s.connect(from, { node: id, port: 'in' }, socketsOf({ fromTwin: sockets.fromTwin })) ||
    !s.connect({ node: id, port: 'out' }, to, socketsOf({ toTwin: sockets.toTwin }))
  ) {
    s.removeNode(id);
    return null;
  }
  return id;
}

/**
 * A wire's converter turned into a node (its chip's *Turn into a node*): an ordinary
 * Decode text or Encode text node with the converter's parameters (and its op's version, when a
 * newer BinEye wrote it), between the wire's two ends
 * (halfway, where it overlaps nothing), wired to both; the wire, and the chip with it, go. Removing
 * the node later leaves the two ends unconnected, never a wrong wire. With `drawSvg` a Decode image
 * that drew an SVG becomes a Draw SVG. The new node's id, or null
 */
export function turnIntoNode(engine: Canvas, edge: BmEdge, drawSvg = false): string | null {
  const store = useSheetStore.getState();
  const live = store.edges.find(e => e.to.node === edge.to.node && e.to.port === edge.to.port);
  const conv = live ? converterOf(store, live) : null;
  const a = store.nodes.find(n => n.id === edge.from.node);
  const b = store.nodes.find(n => n.id === edge.to.node);
  if (!live || !conv || !a || !b) return null;
  const rectOf = rectsOn(engine);
  const { op, params, opVersion }: Pick<ActiveConverter, 'op' | 'params' | 'opVersion'> = conv;
  const added = drawSvg
    ? ({ kind: 'op', op: DRAW_SVG } as const)
    : ({ kind: 'op', op, params: { ...params }, opVersion } as const);
  const size = estimatedSize(added);
  const ra = rectOf(a.id) ?? { x: a.x, y: a.y, width: 0, height: 0 };
  const rb = rectOf(b.id) ?? { x: b.x, y: b.y, width: 0, height: 0 };
  const mid = {
    x: Math.round((ra.x + ra.width + rb.x) / 2 - size.width / 2),
    y: Math.round((ra.y + rb.y) / 2),
  };
  const at = freeNear(engine, size, mid);
  const id = store.addNode(added, at);
  const s = useSheetStore.getState();
  s.disconnect(live.to);
  if (
    !s.connect(live.from, { node: id, port: 'in' }, socketsOf({ fromTwin: live.fromTwin })) ||
    !s.connect({ node: id, port: converterOutput(op) }, live.to, socketsOf({ toTwin: live.toTwin }))
  ) {
    // Put the wire back as it was, its converter with it
    s.removeNode(id);
    useSheetStore.setState(st => ({ edges: [...st.edges.filter(e => e !== live), live] }));
    return null;
  }
  return id;
}

/**
 * *Turn into Draw SVG* on a Decode image that drew an SVG: a Draw SVG in its place, with its
 * picture's wires, selected if that was. Its other outputs have no value for an SVG, so their wires
 * go with it.
 * The Draw SVG's id, or null
 */
export function turnIntoDrawSvg(nodeId: string): string | null {
  const before = useSheetStore.getState();
  const node = before.nodes.find(n => n.id === nodeId);
  if (node?.kind !== 'op' || node.op !== DECODE_IMAGE) return null;
  nameHistoryEdit('turnIntoDrawSvg');
  const id = before.addNode({ kind: 'op', op: DRAW_SVG }, { x: node.x, y: node.y });
  if (!id) return null;
  const s = useSheetStore.getState();
  const file = before.edges.find(e => e.to.node === nodeId && e.to.port === 'in');
  if (file) s.connect(file.from, { node: id, port: 'in' }, socketsOf(file));
  for (const wire of before.edges.filter(e => e.from.node === nodeId && e.from.port === PIXELS))
    s.connect({ node: id, port: PIXELS }, wire.to, socketsOf(wire));
  s.removeNode(nodeId);
  if (before.selected.includes(nodeId))
    s.setSelected(before.selected.map(n => (n === nodeId ? id : n)));
  return id;
}

/** Decode image's output with the pixels, and the types of the files it reads */
const PIXELS = 'image';
export const DECODED_TYPES: ReadonlySet<ImageType> = new Set(['png', 'jpeg', 'gif', 'bmp', 'webp']);

/**
 * *Show pixels* on an Image view of a file: the view shows what a Decode image makes of that file.
 * One that reads it already, best with nothing of its own set; else a new one to the view's left.
 * The Decode image's id, or null when the wires can't be made
 */
export function showPixels(engine: Canvas, viewId: string): string | null {
  const store = useSheetStore.getState();
  const to = { node: viewId, port: MONITOR_IN };
  const view = store.nodes.find(n => n.id === viewId);
  const wire = store.edges.find(e => e.to.node === to.node && e.to.port === to.port);
  if (!view || !wire) return null;
  nameHistoryEdit('showPixels');
  const file = JSON.stringify(wiredSource(store, to));
  const own = (n: OpNode) =>
    Object.entries(n.params).filter(
      ([id, value]) => value !== specOf(n.op)?.params.find(p => p.id === id)?.default
    ).length;
  const found = store.nodes
    .filter(n => n.kind === 'op')
    .filter(
      n =>
        n.op === DECODE_IMAGE &&
        JSON.stringify(wiredSource(store, { node: n.id, port: 'in' })) === file
    )
    .sort((a, b) => own(a) - own(b))[0];
  if (found)
    return store.connect({ node: found.id, port: PIXELS }, to, socketsOf({ toTwin: wire.toTwin }))
      ? found.id
      : null;
  const added = { kind: 'op', op: DECODE_IMAGE } as const;
  const size = estimatedSize(added);
  const rect = rectsOn(engine)(viewId) ?? { x: view.x, y: view.y, width: 0, height: 0 };
  const id = store.addNode(
    added,
    freeNear(engine, size, {
      x: Math.round(rect.x - size.width - GAP),
      y: Math.round(rect.y),
    })
  );
  const s = useSheetStore.getState();
  if (
    !s.connect(wire.from, { node: id, port: 'in' }, socketsOf({ fromTwin: wire.fromTwin })) ||
    !s.connect({ node: id, port: PIXELS }, to, socketsOf({ toTwin: wire.toTwin }))
  ) {
    s.removeNode(id);
    return null;
  }
  return id;
}

const ARITHMETIC = 'math.arithmetic.two';
const REDUCE = 'list.reduce.numbers';
/** Arithmetic's operations that Reduce has over a whole list */
const REDUCES: Record<string, 'sum' | 'product'> = { add: 'sum', mul: 'product' };

/**
 * What Reduce would do with the list an Arithmetic runs on, item by item: `sum` or `product` when a
 * list of numbers is wired into its A, nothing into B, and it adds or multiplies; else null
 */
export function reduceFor(
  sheet: Pick<BmSheet, 'nodes' | 'edges'>,
  nodeId: string
): 'sum' | 'product' | null {
  const node = sheet.nodes.find(n => n.id === nodeId);
  if (node?.kind !== 'op' || node.op !== ARITHMETIC) return null;
  if (sheet.edges.some(e => e.to.node === nodeId && e.to.port === 'b')) return null;
  if (!liftedPorts(sheet, nodeId).includes('a')) return null;
  if (itemOf(wiredInputType(sheet, { node: nodeId, port: 'a' })) !== 'number') return null;
  // A document may leave out a parameter at its default
  const spec = specOf(node.op);
  const { operation } = { ...(spec ? defaultParams(spec) : {}), ...node.params };
  return (typeof operation === 'string' && REDUCES[operation]) || null;
}

/**
 * *Use Reduce* on such an Arithmetic: a Reduce under it takes its place in the wires. The list is
 * wired to it, and the wires after the Arithmetic that take one number move to it. One that takes
 * only a list stays, and then the Arithmetic keeps its list too, or what follows it would have no
 * value. The Arithmetic stays, with its settings. The Reduce's id, or null
 */
export function putReduce(engine: Canvas, nodeId: string): string | null {
  const before = useSheetStore.getState();
  const by = reduceFor(before, nodeId);
  const node = before.nodes.find(n => n.id === nodeId);
  const list = before.edges.find(e => e.to.node === nodeId && e.to.port === 'a');
  if (!by || !node || !list) return null;
  nameHistoryEdit('useReduce');
  const added = { kind: 'op', op: REDUCE, params: { by } } as const;
  const rect = rectsOn(engine)(nodeId) ?? { x: node.x, y: node.y, width: 0, height: 0 };
  const id = before.addNode(
    added,
    freeNear(engine, estimatedSize(added), {
      x: Math.round(rect.x),
      y: Math.round(rect.y + rect.height + GAP),
    })
  );
  const s = useSheetStore.getState();
  if (!s.connect(list.from, { node: id, port: 'in' }, socketsOf(list))) {
    s.removeNode(id);
    return null;
  }
  for (const wire of before.edges.filter(e => e.from.node === nodeId))
    s.connect({ node: id, port: 'out' }, wire.to, socketsOf(wire));
  if (!useSheetStore.getState().edges.some(e => e.from.node === nodeId)) s.disconnect(list.to);
  return id;
}
