/**
 * A document's sheets and nodes as an agent names them, and one node described with what is wired
 * to it: its wires in and out, and every way up from it to where its values begin
 */
import { UsageError } from '../headless/commands/usage-error';
import type { DocumentGraph, GraphChain, GraphNode, OpenDocument } from '../headless/document';
import { nameOf, placeWords } from '../headless/names';
import { nearestOnes } from '../headless/nearest';
import { say } from '../headless/texts';
import { sameName } from '../utils/names';
import { ToolRefusal } from './tool';

type GraphSheet = DocumentGraph['sheets'][number];

/** The most paths up from a node that are given */
const PATHS_MOST = 50;

/** The ids of the sheets a call names, by their names or their ids */
export function sheetsCalled(given: readonly string[], opened: OpenDocument): Set<string> {
  const { sheets } = opened.graph();
  const ids = new Set<string>();
  for (const one of given) {
    const found = sheets.filter(({ id, name }) => id === one || sameName(name, one));
    if (!found.length)
      throw new UsageError(
        `${say('cli.names.noSheet', { given: one })} ${say('cli.names.sheets')}`,
        sheets.map(({ name }) => `  ${placeWords('sheet', 'name', name)}`),
        'cli.names.noSheet'
      );
    for (const { id } of found) ids.add(id);
  }
  return ids;
}

/** A node in a sheet, both as the document has them */
export interface FoundNode {
  sheet: GraphSheet;
  node: GraphNode;
}

const nodeRef = ({ sheet, node }: FoundNode) => `${sheet.id}/${node.id}`;

/**
 * The node a call names: `SHEET/NODE`, each by its name or its id, or a node's name or id alone
 * where one node has it. Throws a `ToolRefusal` for none, or for more than one
 */
export function nodeCalled(given: string, opened: OpenDocument): FoundNode {
  const { sheets } = opened.graph();
  const all = sheets.flatMap(sheet => sheet.nodes.map(node => ({ sheet, node })));
  const isNode = (node: GraphNode, text: string) =>
    node.id === text || (node.name !== undefined && sameName(node.name, text));
  const found = new Set<FoundNode>();
  // A name may have a slash in it: each place one can be is tried
  for (let at = given.indexOf('/'); at >= 0; at = given.indexOf('/', at + 1)) {
    const [sheet, node] = [given.slice(0, at), given.slice(at + 1)];
    for (const one of all)
      if ((one.sheet.id === sheet || sameName(one.sheet.name, sheet)) && isNode(one.node, node))
        found.add(one);
  }
  if (!found.size) for (const one of all) if (isNode(one.node, given)) found.add(one);
  if (found.size === 1) return [...found][0];
  if (found.size)
    throw new ToolRefusal({
      key: 'mcp.node.ambiguous',
      text: say('mcp.node.ambiguous', {
        given,
        nodes: [...found].map(nodeRef).join(', '),
      }),
    });
  throw new ToolRefusal({
    key: 'mcp.node.unknown',
    text: `${say('mcp.node.unknown', { given })} ${nodesNear(given, opened)}`,
  });
}

/** A sheet a call names, or the nodes' own, and the nodes' ids there */
export function placeCalled(
  given: readonly string[],
  sheet: unknown,
  opened: OpenDocument
): { sheet: string; nodes: string[] } {
  const named = typeof sheet === 'string' ? [...sheetsCalled([sheet], opened)][0] : undefined;
  const found = given.map(one =>
    nodeCalled(named === undefined || one.includes('/') ? one : `${named}/${one}`, opened)
  );
  const on = named ?? found[0].sheet.id;
  const other = found.findIndex(one => one.sheet.id !== on);
  if (other >= 0) {
    const key = named === undefined ? 'mcp.edits.nodesOfTwo' : 'mcp.edits.nodeElsewhere';
    const { name } = opened.graph().sheets.find(({ id }) => id === on) ?? found[0].sheet;
    throw new ToolRefusal({ key, text: say(key, { node: given[other], sheet: name }) });
  }
  return { sheet: on, nodes: found.map(({ node }) => node.id) };
}

/** The most nodes a refusal names near one it doesn't know */
const NEAR_MOST = 5;

/**
 * What says which nodes are near one a call names and the document hasn't: those of its sheet
 * nearest by id, name or title, or the sheets where the sheet is unknown too
 */
export function nodesNear(given: string, opened: OpenDocument): string {
  const { sheets } = opened.graph();
  const at = given.indexOf('/');
  const sheetPart = at < 0 ? null : given.slice(0, at);
  const sheet =
    sheetPart === null
      ? null
      : sheets.find(({ id, name }) => id === sheetPart || sameName(name, sheetPart));
  if (sheetPart !== null && !sheet)
    return say('mcp.node.sheets', {
      given: sheetPart,
      sheets: sheets.map(({ id, name }) => `${id} (${name})`).join(', '),
    });
  const word = at < 0 ? given : given.slice(at + 1);
  const found = (sheet ? [sheet] : sheets).flatMap(one =>
    one.nodes.map(node => ({ sheet: one, node }))
  );
  // Each node by every word it can be called: its id, its name, what it is
  const byWord = new Map<string, FoundNode[]>();
  for (const one of found)
    for (const known of [one.node.id, one.node.name, one.node.title])
      if (known !== undefined) byWord.set(known, [...(byWord.get(known) ?? []), one]);
  const near = nearestOnes(word, [...byWord.keys()], NEAR_MOST).flatMap(
    known => byWord.get(known) ?? []
  );
  const nodes = [...new Set(near.length ? near : found)].slice(0, NEAR_MOST);
  const named = nodes.map(one => `${nodeRef(one)} (${one.node.name ?? one.node.title})`);
  return sheet
    ? say('mcp.node.inSheet', { sheet: sheet.name, nodes: named.join(', ') })
    : say('mcp.node.nearest', { nearest: named.join(', ') });
}

/** A node as a wire's other end names it */
function end(node: GraphNode | undefined, id: string, port: string) {
  return {
    id,
    ...(node?.name === undefined ? {} : { name: node.name }),
    title: node?.title ?? id,
    port,
  };
}

/** A node in a line of the way up: its name and what it is, or what it is alone, and its id */
function step(node: GraphNode | undefined, id: string): string {
  if (!node) return id;
  return node.name === undefined ? `${node.title} (${id})` : `${node.name} (${node.title}, ${id})`;
}

/** A node on the way up, and the one it feeds */
interface Way {
  id: string;
  text: string;
  after?: Way;
}

function* stepsOf(first: Way): Generator<Way> {
  for (let way: Way | undefined = first; way; way = way.after) yield way;
}

function isPassed(id: string, way: Way): boolean {
  for (const step of stepsOf(way)) if (step.id === id) return true;
  return false;
}

/**
 * Every way up from a node to where its values begin, a line each: `website (Input, n2) → Generate
 * QR (n1).image → The QR (Image view, n3)`. A port is named where it isn't a node's only output
 */
function pathsUp({ sheet, node }: FoundNode): { lines: string[]; more: boolean } {
  const byId = new Map(sheet.nodes.map(one => [one.id, one]));
  const outPorts = new Map<string, Set<string>>();
  for (const { from } of sheet.wires)
    outPorts.set(from.node, (outPorts.get(from.node) ?? new Set()).add(from.port));
  const shown = (id: string, port?: string) => {
    const text = step(byId.get(id), id);
    return port !== undefined && (outPorts.get(id)?.size ?? 0) > 1 ? `${text}.${port}` : text;
  };
  const lines: string[] = [];
  // The ways not gone yet, the next one last
  const left: Way[] = [{ id: node.id, text: shown(node.id) }];
  for (let way = left.pop(); way; way = left.pop()) {
    if (lines.length >= PATHS_MOST) return { lines, more: true };
    const after = way;
    const ways = sheet.wires.filter(
      ({ from, to }) => to.node === after.id && !isPassed(from.node, after)
    );
    if (!ways.length && after.after)
      lines.push(Array.from(stepsOf(after), ({ text }) => text).join(' → '));
    for (const { from } of ways.reverse())
      left.push({ id: from.node, text: shown(from.node, from.port), after });
  }
  return { lines, more: false };
}

/** One node: what it is, what it gives, its wires each way, and the ways up to its values */
export function describeNode(found: FoundNode, opened: OpenDocument) {
  const { sheet, node } = found;
  const byId = new Map(sheet.nodes.map(one => [one.id, one]));
  const results = opened.outputs
    .filter(({ sheetId, id }) => sheetId === sheet.id && id === node.id)
    .map(output => ({
      output: nameOf(output, opened.outputs).use,
      ...(output.port === undefined ? {} : { port: output.port }),
      ...(output.type === undefined ? {} : { type: output.type }),
      title: output.title,
    }));
  const input = opened.inputs.find(({ sheetId, id }) => sheetId === sheet.id && id === node.id);
  const { lines, more } = pathsUp(found);
  return {
    node: { sheet: sheet.name, sheetId: sheet.id, ...node },
    ...(input ? { input: nameOf(input, opened.inputs).use } : {}),
    results,
    wiresIn: sheet.wires
      .filter(({ to }) => to.node === node.id)
      .map(({ from, to, ...sides }) => ({
        port: to.port,
        from: end(byId.get(from.node), from.node, from.port),
        ...sides,
      })),
    wiresOut: sheet.wires
      .filter(({ from }) => from.node === node.id)
      .map(({ from, to, ...sides }) => ({
        port: from.port,
        to: end(byId.get(to.node), to.node, to.port),
        ...sides,
      })),
    upstream: lines,
    ...(more ? { upstreamMore: say('mcp.node.paths', { count: PATHS_MOST }) } : {}),
  };
}

/** The chain a chain's node uses, as the document holds it */
export function chainOf({ node }: FoundNode, opened: OpenDocument): GraphChain | undefined {
  const { chain } = node;
  return chain && opened.graph().chains.find(c => c.id === chain.id && c.version === chain.version);
}

/** The results of one node, by the ids `run_document` takes */
export const nodeOutputs = ({ sheet, node }: FoundNode, opened: OpenDocument) =>
  opened.outputs.filter(({ sheetId, id }) => sheetId === sheet.id && id === node.id);
