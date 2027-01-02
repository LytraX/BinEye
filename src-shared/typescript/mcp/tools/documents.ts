/** The tools that read a document: `describe_document`, `run_document`, `read_value` */
import { describeDocument, type Description } from '../../headless/commands/describe';
import { outputCalled, sheetOutputs } from '../../headless/commands/run';
import {
  inputsIn,
  openValues,
  type Assignment,
  type InputValue,
} from '../../headless/commands/run-inputs';
import { runResult, wasRun, type Answer } from '../../headless/commands/run-result';
import { fileKey, hasNoBytes, type OutputFile } from '../../headless/commands/run-writes';
import { UsageError } from '../../headless/commands/usage-error';
import type {
  DocumentGraph,
  DocumentInput,
  DocumentOutput,
  GraphChain,
  GraphFrame,
  GraphVariables,
  OpenDocument,
} from '../../headless/document';
import { nameOf, placesCalled } from '../../headless/names';
import {
  idOf,
  JsonText,
  type NotRun,
  type RunError,
  type RunOutput,
  type RunResult,
  type ValueWarning,
  type Warned,
} from '../../headless/output';
import type { HostEncoding } from '../../headless/host';
import { isAppServer, say } from '../../headless/texts';
import { damageWarnings, warned } from '../../headless/warnings';
import { extensionOf } from '../../tools/bitsmixer/save-name';
import { bytesToHex, hexToBytes } from '../../utils/hex';
import { wholeCharacters } from '../../utils/utf8';
import type { JsonSchema } from '../arguments';
import type { CalledDocument } from '../called';
import { fullPath } from '../documents';
import { askedFile, mayReplace, namedFile, resultMade } from '../into-files';
import { listPiece } from '../lists';
import { isTextMedia, mediaOf, PNG_MEDIA } from '../media';
import { chainOf, describeNode, nodeCalled, nodeOutputs, nodesNear, sheetsCalled } from '../nodes';
import {
  fitValue,
  Pictures,
  previewOf,
  PREVIEW_MOST,
  REPLY_BUDGET,
  Room,
  sameKey,
  sizeInReply,
  ValueFacts,
  WINDOW_MOST,
  type Preview,
} from '../replies';
import { ToolRefusal, type McpTool, type ToolAnswer, type ToolCall } from '../tool';

/** The longest a `run_document` call may be given */
const LONGEST = 3600;
/** The most bytes a `read_value` call may ask for; it gives what fits in a reply */
const WINDOW_ASKED_MOST = 64 * 1024;
const WINDOW_DEFAULT = 4096;

const OUT_OF_TIME = 'cli.output.outOfTime';

export const DOCUMENT = (): JsonSchema => ({
  type: 'string',
  description: say(isAppServer() ? 'mcp.app.document' : 'mcp.arguments.document'),
});

const ENTRY: JsonSchema = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    id: { type: 'string' },
    sheet: { type: 'string' },
    value: {
      anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }, { type: 'array' }],
    },
    text: { type: 'string' },
    file: { type: 'string' },
  },
  additionalProperties: false,
};

const INPUTS = (): JsonSchema => ({
  description: say('mcp.arguments.inputs'),
  anyOf: [
    { type: 'array', items: ENTRY },
    {
      type: 'object',
      additionalProperties: {
        anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }, { type: 'array' }],
      },
    },
  ],
});

const strings = (description: string): JsonSchema => ({
  type: 'array',
  items: { type: 'string' },
  description,
});

const ENVIRONMENTS = (): JsonSchema => strings(say('mcp.arguments.environments'));
const environmentsIn = ({ environments }: Record<string, unknown>): string[] =>
  Array.isArray(environments) ? environments.map(String) : [];

const PREVIEW = (): JsonSchema => ({
  type: 'integer',
  minimum: 16,
  maximum: PREVIEW_MOST,
  description: say('mcp.arguments.preview', { most: PREVIEW_MOST }),
});

const NODE = (): JsonSchema => ({ type: 'string', description: say('mcp.arguments.node') });

const OPEN = { type: 'object' } as const;

/** The errors and the sentences of a call: the result's own words, not the command line's */
function forServer(result: RunResult, seconds: number): RunResult {
  const fix = <T extends { error?: RunError }>(answer: T): T =>
    answer.error?.key === OUT_OF_TIME
      ? {
          ...answer,
          error: {
            ...answer.error,
            key: 'mcp.errors.outOfTime',
            text: say('mcp.errors.outOfTime', { count: seconds }),
          },
        }
      : answer;
  return {
    ...result,
    outputs: result.outputs.map(fix),
    ...(result.checks
      ? { checks: result.checks.map(check => ('kind' in check ? check : fix(check))) }
      : {}),
  };
}

/** Each input's value, each file of them open until the call ends */
function givenValues(
  args: Record<string, unknown>,
  opened: OpenDocument,
  call: ToolCall
): { set: Assignment[]; values: InputValue[] } {
  if (args.inputs === undefined) return { set: [], values: [] };
  const where = say('mcp.arguments.inputsName');
  const found = inputsIn(args.inputs as object, opened, where);
  const set: Assignment[] = [];
  for (const { input, wanted } of found) {
    const name = nameOf(input, opened.inputs).use;
    if (set.some(one => one.input === input))
      throw new UsageError(say('cli.names.setTwice', { name }), [], 'cli.names.setTwice');
    if ('path' in wanted) fullPath(wanted.path);
    if (input.onlyFile && !('path' in wanted))
      throw new ToolRefusal({
        key: 'mcp.inputs.file',
        text: say('mcp.inputs.file', { name }),
      });
    set.push({ input, name, wanted });
  }
  const values: InputValue[] = [];
  for (const one of set) {
    const [value] = openValues([one], true);
    if ('file' in value.value) {
      const { file } = value.value;
      call.onEnd(() => bineyeHost.releaseFile(file));
    }
    values.push(value);
  }
  return { set, values };
}

/** An output by its name, or by its id: `SHEET/NODE` or `SHEET/NODE.PORT` */
/** The output a call names; for none, the nodes near it rather than every output */
function outputOf(text: string, opened: OpenDocument): DocumentOutput {
  try {
    return outputCalled(text, 'name', opened);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    const key = error.key;
    if (key !== 'cli.names.noOutput' && key !== 'cli.names.noOutputId') throw error;
    throw new ToolRefusal({
      key,
      text: `${say(key, { given: text })} ${nodesNear(text, opened)}`,
    });
  }
}

/** The file a result goes into, given a folder: named after the result, as its bytes are */
function fileIn(
  opened: OpenDocument,
  output: DocumentOutput,
  answer: RunOutput,
  folder: OutputFile,
  taken: Set<string>,
  read: ReadonlySet<string>
): OutputFile {
  const head = hexToBytes(answer.hex ?? '');
  const extension =
    answer.type === 'bytes'
      ? mediaOf(head, !answer.cut, answer.formats).extension
      : answer.type === 'image'
        ? PNG_MEDIA.extension
        : answer.type === 'record'
          ? '.json'
          : answer.type === 'report'
            ? '.md'
            : answer.type === 'text'
              ? extensionOf(new TextEncoder().encode(answer.text ?? ''), !answer.cut)
              : '.txt';
  return namedFile(folder.path, nameOf(output, opened.outputs).use, extension, taken, read);
}

/** The results asked into files, each told whether it may be written before anything runs */
function intoFiles(
  args: Record<string, unknown>,
  opened: OpenDocument,
  read: ReadonlySet<string>
): Map<DocumentOutput, OutputFile> {
  const files = new Map<DocumentOutput, OutputFile>();
  for (const { output: called, file } of (args.into ?? []) as { output: string; file: string }[]) {
    const output = outputOf(called, opened);
    const name = nameOf(output, opened.outputs).use;
    const path = bineyeHost.absolutePath(fullPath(file));
    const key = fileKey(path);
    if (files.has(output))
      throw new UsageError(say('cli.write.twice', { name }), [], 'cli.write.twice');
    if (hasNoBytes(output.type))
      throw new ToolRefusal({
        key: 'mcp.write.type',
        text: say('mcp.write.type', { name, type: output.type ?? '' }),
      });
    if (bineyeHost.fileKind(path) === 'folder') {
      files.set(output, { given: file, path, folder: true });
      continue;
    }
    if ([...files.values()].some(one => !one.folder && fileKey(one.path) === key))
      throw new UsageError(say('cli.write.sameFile', { file }), [], 'cli.write.sameFile');
    if (read.has(key))
      throw new ToolRefusal({ key: 'mcp.write.read', text: say('mcp.write.read', { file }) });
    files.set(output, askedFile(file, path));
  }
  return files;
}

/** The outputs a call asks for, each once; without any, every named one */
function askedOutputs(args: Record<string, unknown>, opened: OpenDocument): DocumentOutput[] {
  const { outputs } = opened;
  if (args.all === true) return [...outputs];
  const asked = [
    ...((args.outputs ?? []) as string[]).map(text => outputOf(text, opened)),
    ...((args.sheets ?? []) as string[]).flatMap(sheet => sheetOutputs(sheet, opened)),
    ...(typeof args.node === 'string' ? nodeResults(args.node, opened) : []),
    ...((args.into ?? []) as { output: string }[]).map(({ output }) => outputOf(output, opened)),
  ];
  if (asked.length) return [...new Set(asked)];
  if (args.checks === true) return [];
  const named = outputs.filter(({ name }) => name !== undefined);
  if (named.length) return named;
  throw new ToolRefusal({ key: 'mcp.run.nothing', text: say('mcp.run.nothing') });
}

function nodeResults(given: string, opened: OpenDocument): DocumentOutput[] {
  const found = nodeCalled(given, opened);
  const results = nodeOutputs(found, opened);
  if (!results.length)
    throw new ToolRefusal({
      key: 'mcp.node.noResults',
      text: say('mcp.node.noResults', { given }),
    });
  return results;
}

/** A saved value as a reply gives it: a long one's start, and how to read the rest */
function fitSaved(
  input: Description['inputs'][number],
  preview: Preview
): Description['inputs'][number] {
  const { value } = input;
  if (!value?.text || value.text.length <= preview.textWhole) return input;
  return {
    ...input,
    value: {
      ...value,
      text: value.text.slice(0, preview.textStart),
      cut: true,
      more: say('mcp.values.more', {
        output: input.use,
        most: WINDOW_MOST.toLocaleString('en'),
      }),
    } as typeof value,
  };
}

/**
 * A place without what repeats: the id of a sheet that its name tells apart, and the words that call
 * it where they are its name alone
 */
function placesIn({ inputs, outputs }: OpenDocument) {
  const ids = new Map<string, Set<string>>();
  for (const { sheet, sheetId } of [...inputs, ...outputs])
    ids.set(sheet, (ids.get(sheet) ?? new Set()).add(sheetId));
  return <T extends { sheet: string; name?: string; by?: string; use?: string }>(place: T): T => {
    const brief: Record<string, unknown> = { ...place };
    if (ids.get(place.sheet)?.size === 1) delete brief.sheetId;
    if (place.by === 'name' && place.use === place.name) {
      delete brief.by;
      delete brief.use;
    }
    return brief as T;
  };
}

type GraphSheet = DocumentGraph['sheets'][number];

/** A sheet's lists, as describe_document gives them */
type Lists = Record<'inputs' | 'outputs' | 'checks' | 'notRun', unknown[]>;

/** The chains the nodes use, and those inside them, each once */
function chainsUsed(
  nodes: GraphSheet['nodes'],
  all: readonly GraphChain[],
  found = new Set<GraphChain>()
): GraphChain[] {
  for (const { chain } of nodes) {
    const used = chain && all.find(c => c.id === chain.id && c.version === chain.version);
    if (!used || found.has(used)) continue;
    found.add(used);
    chainsUsed(used.nodes, all, found);
  }
  return [...found];
}

/** One of a chain's nodes as an entry of a part; a chain without nodes is an entry too */
interface ChainEntry {
  chain: GraphChain;
  node: GraphChain['nodes'][number] | null;
}

const chainEntries = (chains: readonly GraphChain[]): ChainEntry[] =>
  chains.flatMap((chain): ChainEntry[] =>
    chain.nodes.length ? chain.nodes.map(node => ({ chain, node })) : [{ chain, node: null }]
  );

/** Chains as a part gives them: each as it begins there, with the nodes that fit */
class ChainParts {
  readonly given: GraphChain[] = [];
  private last: GraphChain | null = null;

  constructor(private readonly room: Room) {}

  /** Adds an entry where it fits, or anyway: a part has one at least */
  add({ chain, node }: ChainEntry, anyway: boolean): boolean {
    const { nodes: _nodes, wires, ...own } = chain;
    void _nodes;
    const into = node ? wires.filter(({ to }) => to.node === node.id) : [];
    const begins = this.last !== chain;
    if (!this.room.take([...(begins ? [own] : []), node, into]) && !anyway) return false;
    if (begins) this.given.push({ ...own, nodes: [], wires: [] });
    this.last = chain;
    const at = this.given[this.given.length - 1];
    if (node) at.nodes.push(node);
    at.wires.push(...into);
    return true;
  }
}

/**
 * A part of one sheet: its inputs, outputs, checks and results not run, then its nodes, each node
 * with the wires into it, its frames, then the nodes of the chains it uses, from `from` in that order and as many
 * as fit. The parts of a sheet together have each of them once. `next` is where the next part begins
 */
function partOf(
  sheet: GraphSheet,
  lists: Lists,
  chains: readonly GraphChain[],
  from: number,
  room: Room
): { lists: Lists; given: Record<string, unknown>; chains: GraphChain[]; next: number | null } {
  const { nodes: all, wires: allWires, frames: allFrames = [], ...own } = sheet;
  const names = Object.keys(lists) as (keyof Lists)[];
  const entries = [
    ...names.flatMap(list => lists[list].map(item => ({ list, item }))),
    ...all.map(node => ({ list: 'nodes' as const, item: node })),
    ...allFrames.map(frame => ({ list: 'frames' as const, item: frame })),
    ...chainEntries(chains).map(item => ({ list: 'chains' as const, item })),
  ];
  const part = { from, of: entries.length };
  const kept: Lists = { inputs: [], outputs: [], checks: [], notRun: [] };
  const nodes: GraphSheet['nodes'] = [];
  const wires: GraphSheet['wires'] = [];
  const frames: GraphFrame[] = [];
  room.take({ ...kept, sheets: [{ ...own, nodes, wires, part }], chains: [] });
  const chained = new ChainParts(room);
  let at = from;
  for (; at < entries.length; at++) {
    const { list, item } = entries[at];
    if (list === 'chains') {
      if (!chained.add(item, at === from)) break;
      continue;
    }
    const node = list === 'nodes' ? item : null;
    const into = node ? allWires.filter(({ to }) => to.node === node.id) : [];
    // A part has an entry at least, whatever its size: the next part goes on after it
    if (!room.take(node ? { node, into } : item) && at > from) break;
    if (node) {
      nodes.push(node);
      wires.push(...into);
    } else if (list === 'frames') frames.push(item);
    else kept[list as keyof Lists].push(item);
  }
  return {
    lists: kept,
    given: { ...own, nodes, wires, ...(frames.length ? { frames } : {}), part },
    chains: chained.given,
    next: at < entries.length ? at : null,
  };
}

/** The document's variables within the budget, a long value by its start */
function fitVariables(
  { groups, ...own }: GraphVariables,
  room: Room,
  preview: Preview
): { variables: GraphVariables } {
  const short = groups.map(group => ({
    ...group,
    environments: group.environments.map(environment => {
      const values = { ...environment.values };
      const cut = Object.keys(values).filter(id => (values[id]?.length ?? 0) > preview.textWhole);
      for (const id of cut) values[id] = values[id]?.slice(0, preview.textStart) ?? null;
      return {
        ...environment,
        ...(environment.values ? { values } : {}),
        ...(cut.length ? { cut } : {}),
      };
    }),
  }));
  room.take(own);
  const fits = room.fill('variables', short, ({ id, name }) => ({ ref: `${name} (${id})` }));
  return { variables: { groups: fits, ...own } };
}

/** One node's description within the budget: long parameters by their start, then its lists */
function fitNode(described: Record<string, unknown>, preview: Preview): Record<string, unknown> {
  if (sizeInReply(described) <= REPLY_BUDGET) return described;
  const { wiresIn, wiresOut, upstream, ...base } = described as Record<string, unknown> & {
    wiresIn: { port: string }[];
    wiresOut: { port: string }[];
    upstream: string[];
  };
  const { rules, ...node } = { ...(base.node as Record<string, unknown>) } as Record<
    string,
    unknown
  > & { rules?: { id: string }[] };
  const params = { ...((node.params ?? {}) as Record<string, unknown>) };
  const cut = Object.keys(params).filter(
    key => typeof params[key] === 'string' && params[key].length > preview.textWhole
  );
  for (const key of cut) params[key] = (params[key] as string).slice(0, preview.textStart);
  if (cut.length) Object.assign(node, { params, cut });
  const room = new Room({ ...base, node });
  const place = (port: string) => ({ ref: port });
  if (rules) Object.assign(node, { rules: room.fill('rules', rules, ({ id }) => place(id)) });
  return {
    ...base,
    node,
    wiresIn: room.fill('wiresIn', wiresIn, ({ port }) => place(port)),
    wiresOut: room.fill('wiresOut', wiresOut, ({ port }) => place(port)),
    upstream: room.fill('upstream', upstream, line => place(line.slice(0, 80))),
    ...room.said('mcp.left.describe'),
  };
}

/** A chain's node described with the chain it uses, from `from` of its nodes and as many as fit */
function withChain(
  described: Record<string, unknown>,
  chain: GraphChain,
  from: number
): Record<string, unknown> {
  const entries = chainEntries([chain]);
  const part = { from, of: entries.length };
  const room = new Room({ ...described, chain: { part } });
  const parts = new ChainParts(room);
  let at = from;
  while (at < entries.length && parts.add(entries[at], at === from)) at++;
  const { nodes: _nodes, wires: _wires, ...own } = chain;
  void [_nodes, _wires];
  const given = parts.given[0] ?? { ...own, nodes: [], wires: [] };
  const { left } = room.said('mcp.left.chain', at < entries.length ? { from: at } : {}) as {
    left?: { text: string };
  };
  const before = described.left as { text: string } | undefined;
  return {
    ...described,
    chain: { ...given, part },
    ...(left
      ? { left: { ...before, ...left, text: [before?.text, left.text].filter(Boolean).join(' ') } }
      : {}),
  };
}

export const describeDocumentTool: McpTool = {
  name: 'describe_document',
  title: 'mcp.tools.describe_document.title',
  description: 'mcp.tools.describe_document.description',
  readOnly: true,
  destructive: false,
  inputSchema: () => ({
    type: 'object',
    properties: {
      document: DOCUMENT(),
      sheets: strings(say('mcp.tools.describe_document.sheets')),
      node: NODE(),
      full: { type: 'boolean', description: say('mcp.tools.describe_document.full') },
      values: { type: 'boolean', description: say('mcp.tools.describe_document.values') },
      preview: PREVIEW(),
      from: {
        type: 'integer',
        minimum: 0,
        description: say('mcp.tools.describe_document.from'),
      },
    },
    required: ['document'],
    additionalProperties: false,
  }),
  outputSchema: () => ({
    type: 'object',
    properties: {
      version: { type: 'integer' },
      document: { type: 'string' },
      revision: { type: 'string' },
      openId: { type: 'string' },
      open: { type: 'string' },
      inputs: { type: 'array', items: OPEN },
      outputs: { type: 'array', items: OPEN },
      checks: { type: 'array', items: OPEN },
      notRun: { type: 'array', items: OPEN },
      sheets: { type: 'array', items: OPEN },
      chains: { type: 'array', items: OPEN },
      variables: OPEN,
      node: OPEN,
      chain: OPEN,
      input: { type: 'string' },
      results: { type: 'array', items: OPEN },
      wiresIn: { type: 'array', items: OPEN },
      wiresOut: { type: 'array', items: OPEN },
      upstream: { type: 'array', items: { type: 'string' } },
      upstreamMore: { type: 'string' },
      warnings: { type: 'array', items: OPEN },
      left: OPEN,
      error: OPEN,
    },
  }),
  call(args, call) {
    return Promise.resolve(describeCall(args, call.document(String(args.document))));
  },
};

function describeCall(args: Record<string, unknown>, called: CalledDocument): ToolAnswer {
  {
    const revision = called.revision();
    const opened = called.open();
    const { name: document, note } = called;
    const preview = previewOf(args.preview);
    const from = typeof args.from === 'number' ? args.from : 0;
    if (typeof args.node === 'string') {
      const found = nodeCalled(args.node, opened);
      const kept = opened
        .damaged()
        .filter(({ sheetId, id }) => sheetId === found.sheet.id && id === found.node.id);
      const value = fitNode(
        {
          ...{ version: 1, document, revision, ...note, ...describeNode(found, opened) },
          ...warned(damageWarnings(kept)),
        },
        preview
      );
      const chain = chainOf(found, opened);
      return { value: chain ? withChain(value, chain, from) : value };
    }
    const only = args.sheets === undefined ? null : sheetsCalled(args.sheets as string[], opened);
    const on = ({ sheetId }: { sheetId: string }) => !only || only.has(sheetId);
    const { inputs, outputs, checks, notRun, warnings, variables, ...described } = describeDocument(
      opened,
      document,
      args.values === true
    );
    const own = { ...described, revision, ...note };
    const sheets =
      args.full === true ? opened.graph().sheets.filter(({ id }) => !only || only.has(id)) : null;
    const room = new Room(own);
    const brief = placesIn(opened);
    const base = {
      ...own,
      ...fitWarnings(warnings?.filter(on), room, brief),
      // The later parts of a sheet go on after the one that had them
      ...(variables && !from ? fitVariables(variables, room, preview) : {}),
    };
    const lists: Lists = {
      inputs: inputs.filter(on).map(input => brief(fitSaved(input, preview))),
      outputs: outputs.filter(on).map(brief),
      checks: checks.filter(on).map(brief),
      notRun: notRun.filter(on).map(brief),
    };
    // One sheet asked for alone comes in parts, where it doesn't fit whole
    const part = sheets?.length === 1 && only?.size === 1 ? sheets[0] : null;
    if (part) {
      const parted = partOf(part, lists, chainsUsed(part.nodes, opened.graph().chains), from, room);
      const { next } = parted;
      return {
        value: {
          ...base,
          ...parted.lists,
          sheets: [parted.given],
          ...(parted.chains.length ? { chains: parted.chains } : {}),
          ...room.said(
            next === null ? 'mcp.left.describe' : 'mcp.left.part',
            next === null ? {} : { from: next, sheet: part.name }
          ),
        },
      };
    }
    const place = (one: Description['outputs'][number]) => ({
      ref: one.use ?? one.name ?? one.id,
      sheet: one.sheet,
    });
    const count = (list: { sheetId: string }[], of: string) =>
      list.filter(({ sheetId }) => sheetId === of).length;
    // What the document is first, the sheets and the Checks; then the long lists; then the graphs
    const overview = opened.graph().sheets.filter(({ id }) => !only || only.has(id));
    const given = room.fill(
      'sheets',
      overview.map(({ id, name, nodes, frames }) => ({
        id,
        name,
        nodeCount: nodes.length,
        inputCount: count(inputs, id),
        outputCount: count(outputs, id),
        ...(frames ? { frameCount: frames.length } : {}),
      })),
      one => ({ ref: one.id, sheet: one.name })
    );
    const value = {
      ...base,
      sheets: given as Record<string, unknown>[],
      checks: room.fill('checks', lists.checks as Description['checks'], place),
      inputs: room.fill('inputs', lists.inputs as Description['inputs'], place),
      outputs: room.fill('outputs', lists.outputs as Description['outputs'], place),
      notRun: room.fill('notRun', lists.notRun as Description['notRun'], place),
    };
    for (const one of sheets ? value.sheets : []) {
      const graph = overview.find(({ id }) => id === one.id);
      const { id: _id, name: _name, ...drawn } = graph ?? { id: '', name: '' };
      void [_id, _name];
      if (graph && room.take(drawn)) Object.assign(one, drawn);
      else room.leave('graphs', { ref: String(one.id), sheet: String(one.name) });
    }
    const held = opened.graph().chains;
    const chains = !sheets
      ? []
      : only
        ? chainsUsed(
            overview.flatMap(({ nodes }) => nodes),
            held
          )
        : held;
    return {
      value: {
        ...value,
        ...(chains.length
          ? { chains: room.fill('chains', chains, ({ id }) => ({ ref: id })) }
          : {}),
        ...room.said('mcp.left.describe'),
      },
    };
  }
}

export const runDocumentTool: McpTool = {
  name: 'run_document',
  title: 'mcp.tools.run_document.title',
  description: 'mcp.tools.run_document.description',
  readOnly: false,
  destructive: false,
  inputSchema: () => ({
    type: 'object',
    properties: {
      document: DOCUMENT(),
      inputs: INPUTS(),
      environments: ENVIRONMENTS(),
      outputs: strings(say('mcp.tools.run_document.outputs')),
      sheets: strings(say('mcp.tools.run_document.sheets')),
      node: NODE(),
      all: { type: 'boolean', description: say('mcp.tools.run_document.all') },
      checks: { type: 'boolean', description: say('mcp.tools.run_document.checks') },
      into: {
        type: 'array',
        description: say('mcp.tools.run_document.into'),
        items: {
          type: 'object',
          properties: { output: { type: 'string' }, file: { type: 'string' } },
          required: ['output', 'file'],
          additionalProperties: false,
        },
      },
      preview: PREVIEW(),
      images: { type: 'boolean', description: say('mcp.tools.run_document.images') },
      html: { type: 'boolean', description: say('mcp.tools.run_document.html') },
      seconds: {
        type: 'number',
        minimum: 1,
        maximum: LONGEST,
        description: say('mcp.tools.run_document.seconds'),
      },
    },
    required: ['document'],
    additionalProperties: false,
  }),
  outputSchema: () => ({
    type: 'object',
    properties: {
      version: { type: 'integer' },
      document: { type: 'string' },
      revision: { type: 'string' },
      openId: { type: 'string' },
      open: { type: 'string' },
      ok: { type: 'boolean' },
      inputs: OPEN,
      outputs: { type: 'array', items: OPEN },
      checks: { type: 'array', items: OPEN },
      notRun: { type: 'array', items: OPEN },
      warnings: { type: 'array', items: OPEN },
      ms: { type: 'number' },
      left: OPEN,
      error: OPEN,
    },
  }),
  seconds: args => (typeof args.seconds === 'number' ? args.seconds : undefined),
  async call(args, call) {
    const called = call.document(String(args.document));
    const revision = called.revision();
    const opened = called.open(environmentsIn(args));
    const asked = askedOutputs(args, opened);
    const { set, values } = givenValues(args, opened, call);
    const read = new Set([
      ...(called.path === null ? [] : [fileKey(called.path)]),
      ...set.flatMap(({ wanted }) => ('path' in wanted ? [fileKey(wanted.path)] : [])),
    ]);
    const files = intoFiles(args, opened, read);
    const checks =
      args.checks === true ? opened.outputs.filter(({ isCheck }) => isCheck) : undefined;
    const preview = previewOf(args.preview);
    const images = args.images === true;
    const brief = placesIn(opened);
    // What a reply has before its values: the inputs that kept their saved values, by their names
    const before = sizeInReply(
      opened.inputs.flatMap(({ sheet, sheetId, name, id }) =>
        name === undefined ? [] : [brief({ sheet, sheetId, name, id })]
      )
    );
    const facts = new ValueFacts(opened, preview, images, output => files.has(output), before);
    // A file named in the call is never a name a folder's result takes
    const taken = new Set(
      [...files.values()].flatMap(file => (file.folder ? [] : [fileKey(file.path)]))
    );
    const done = await runResult({
      document: called.name,
      opened,
      values,
      set,
      asked,
      checks,
      files: {
        files,
        replace: file => mayReplace(file.path),
        named: (output, answer, folder) => fileIn(opened, output, answer, folder, taken, read),
      },
      heard: facts.heard,
    });
    for (const answer of [...done.answers, ...(done.checked ?? [])])
      if (wasRun(answer) && answer.written) resultMade(answer.written.file);
    let result = forServer(done.result, typeof args.seconds === 'number' ? args.seconds : 60);
    if (args.html === true) result = withPages(result, done.answers);
    const { inputs } = result;
    result = { ...result, inputs: { set: inputs.set.map(brief), saved: inputs.saved.map(brief) } };
    return fitRun(result, { revision, ...called.note }, done.answers, facts, preview, images);
  },
};

/** The warnings that fit in a reply; none where there are none */
function fitWarnings(
  warnings: readonly ValueWarning[] = [],
  room: Room,
  brief = (warning: ValueWarning) => warning
): Warned {
  if (!warnings.length) return {};
  const place = (one: ValueWarning) => ({ ref: idOf(one), sheet: one.sheet });
  return { warnings: room.fill('warnings', warnings, place).map(brief) };
}

/** A run's result within a reply's budget, and the pictures that come with it */
function fitRun(
  result: RunResult,
  /** The document's revision, which the tools that change it take, and whether it's open */
  own: { revision: string } & CalledDocument['note'],
  answers: readonly Answer[],
  facts: ValueFacts,
  preview: Preview,
  images: boolean
) {
  const ran = answers.filter(wasRun);
  const fitted = result.outputs.map((entry, i) =>
    fitValue(entry, ran[i], facts.of(ran[i]), preview, images)
  );
  const pictures = new Map(fitted.map(({ value, picture }) => [value, picture]));
  const { outputs: _outputs, checks, notRun, warnings, ...whole } = result;
  void _outputs;
  const room = new Room({ ...whole, ...own });
  const base = { ...whole, ...own, ...fitWarnings(warnings, room) };
  const place = (one: Record<string, unknown>) => ({
    ref: idOf(one as unknown as NotRun),
    sheet: String(one.sheet),
  });
  const given = new Pictures();
  const kept = room.fillOnce(
    'outputs',
    fitted.map(({ value }, i) => ({
      value,
      key: sameKey(value, ran[i].source),
    })),
    place,
    value => given.of(value, pictures.get(value))
  );
  const content = given.content;
  const checked = checks?.map(check =>
    'kind' in check ? check : fitValue(check, check, {}, preview, false).value
  );
  const value = {
    ...base,
    outputs: kept,
    ...(checked
      ? { checks: room.fill('checks', checked as unknown as Record<string, unknown>[], place) }
      : {}),
    notRun: room.fill('notRun', notRun as unknown as Record<string, unknown>[], place),
  };
  return { value: { ...value, ...room.said('mcp.left.run') }, content };
}

/** A Report's page as HTML beside its Markdown, where the call asks for it */
function withPages(result: RunResult, answers: readonly Answer[]): RunResult {
  const pages = new Map(
    answers.flatMap(answer =>
      wasRun(answer) && answer.page !== undefined ? [[answer.id, answer.page] as const] : []
    )
  );
  return {
    ...result,
    outputs: result.outputs.map(output => {
      const page = pages.get(output.id);
      return page === undefined || !output.report
        ? output
        : { ...output, report: { ...output.report, html: page } };
    }) as RunOutput[],
  };
}

const ENCODINGS: readonly HostEncoding[] = ['utf-8', 'utf-16le', 'utf-16be'];

/** An input by its name or its id, where no output has the name */
function inputOf(text: string, opened: OpenDocument): DocumentInput | null {
  const named = placesCalled(text, opened.inputs, 'name');
  const found = named.length ? named : placesCalled(text, opened.inputs, 'id');
  return found.length === 1 ? found[0] : null;
}

/** What `read_value` reads: an output, or an input's own value */
function valueCalled(
  text: string,
  opened: OpenDocument
): { output: DocumentOutput | null; input?: DocumentInput } {
  try {
    return { output: outputOf(text, opened) };
  } catch (error) {
    const input = inputOf(text, opened);
    if (!input) throw error;
    return { output: opened.inputValue(input), input };
  }
}

export const readValueTool: McpTool = {
  name: 'read_value',
  title: 'mcp.tools.read_value.title',
  description: 'mcp.tools.read_value.description',
  readOnly: true,
  destructive: false,
  inputSchema: () => ({
    type: 'object',
    properties: {
      document: DOCUMENT(),
      output: { type: 'string', description: say('mcp.tools.read_value.output') },
      inputs: INPUTS(),
      environments: ENVIRONMENTS(),
      offset: { type: 'integer', minimum: 0, description: say('mcp.tools.read_value.offset') },
      length: {
        type: 'integer',
        minimum: 1,
        maximum: WINDOW_ASKED_MOST,
        default: WINDOW_DEFAULT,
        description: say('mcp.tools.read_value.length', { most: WINDOW_MOST }),
      },
      as: { type: 'string', enum: ['hex', 'text'], description: say('mcp.tools.read_value.as') },
      encoding: {
        type: 'string',
        enum: ENCODINGS,
        description: say('mcp.tools.read_value.encoding'),
      },
    },
    required: ['document', 'output'],
    additionalProperties: false,
  }),
  outputSchema: () => ({
    type: 'object',
    properties: {
      version: { type: 'integer' },
      sheet: { type: 'string' },
      id: { type: 'string' },
      name: { type: 'string' },
      port: { type: 'string' },
      input: { type: 'boolean' },
      openId: { type: 'string' },
      open: { type: 'string' },
      type: { type: 'string' },
      media: OPEN,
      size: { type: 'integer' },
      offset: { type: 'integer' },
      length: { type: 'integer' },
      hex: { type: 'string' },
      picture: OPEN,
      text: { type: 'string' },
      encoding: { type: 'string' },
      form: { type: 'string' },
      more: { type: 'string' },
      warnings: { type: 'array', items: OPEN },
      error: OPEN,
    },
  }),
  async call(args, call) {
    const called = call.document(String(args.document));
    const opened = called.open(environmentsIn(args));
    const { output, input } = valueCalled(String(args.output), opened);
    const { values } = givenValues(args, opened, call);
    const offset = typeof args.offset === 'number' ? args.offset : 0;
    const asked = typeof args.length === 'number' ? args.length : WINDOW_DEFAULT;
    const place = {
      version: 1,
      sheet: (output ?? input)?.sheet ?? '',
      id: (output ?? input)?.id ?? '',
      ...(input?.name === undefined ? {} : { name: input.name }),
      ...(output?.port === undefined || input ? {} : { port: output.port }),
      ...(input ? { input: true } : {}),
      ...called.note,
    };
    // An input saved as text is read as describe_document gives it, in its characters
    const saved = input?.saved();
    if (!output || saved?.text !== undefined) {
      const form = saved?.form === undefined ? {} : { form: saved.form };
      return {
        value: windowOfText(
          { ...place, ...form },
          input?.type ?? '',
          saved?.text ?? '',
          offset,
          asked
        ),
      };
    }
    const done = await runResult({ document: '', opened, values, set: [], asked: [output] });
    Object.assign(place, warned(done.result.warnings ?? []));
    const [answer] = done.answers;
    if (!wasRun(answer)) throw new ToolRefusal({ key: 'mcp.value.notRun', text: answer.text });
    if (answer.error) {
      const error =
        answer.error.key === OUT_OF_TIME
          ? forServer(done.result, 60).outputs[0].error
          : answer.error;
      throw new ToolRefusal({ key: error?.key ?? '', text: error?.text ?? error?.key ?? '' });
    }
    const type = answer.type ?? '';
    // A list is read as its items, by their place in it
    if (type.startsWith('list<') && answer.size !== undefined) {
      const piece = listPiece(
        opened,
        answer.size,
        offset,
        items => items.length <= asked && sizeInReply(items) <= WINDOW_MOST * 2
      );
      if (piece) {
        const next = offset + piece.items.length;
        return {
          value: {
            ...place,
            type,
            size: piece.count,
            offset,
            length: piece.items.length,
            items: piece.items,
            ...(next < piece.count ? { more: say('mcp.values.nextItem', { offset: next }) } : {}),
          },
        };
      }
    }
    if (answer.picture) return { value: { ...place, type, picture: answer.picture } };
    // Only bytes and text are read by their bytes: those of a number, a record or a list are the
    // engine's own way of keeping them, where a reply gives what they are
    if (type !== 'bytes' && type !== 'text')
      return { value: windowOfText(place, type, valueText(answer), offset, asked) };
    const encoding = (args.encoding as HostEncoding | undefined) ?? 'utf-8';
    const media =
      answer.type === 'bytes'
        ? { media: mediaOf(hexToBytes(answer.hex ?? ''), !answer.cut, answer.formats) }
        : {};
    const isText =
      answer.type === 'text' || (media.media !== undefined && isTextMedia(media.media));
    const as = args.as === 'hex' || args.as === 'text' ? args.as : isText ? 'text' : 'hex';
    // UTF-16 is read in units of two bytes from the value's start
    const start = as === 'text' && encoding !== 'utf-8' ? offset - (offset % 2) : offset;
    const first = opened.readWindow(start, Math.min(asked, WINDOW_MOST));
    if (first === null)
      return { value: windowOfText(place, answer.type ?? '', valueText(answer), offset, asked) };
    if ('key' in first) throw new ToolRefusal({ key: first.key, text: first.text ?? first.key });
    // Text can take more than its bytes in JSON: a window that doesn't fit is read shorter
    for (let length = first.bytes.length; ; length = Math.floor(length / 2)) {
      const whole = first.bytes.subarray(0, length);
      // A window that ends inside a character stops before it: the next one begins with it
      const bytes =
        as === 'text' && start + length < first.size
          ? whole.subarray(0, wholeEnd(whole, encoding, start))
          : whole;
      // A mark at a piece's start is a character of the text, not a byte order mark
      const decoder = new TextDecoder(encoding, { ignoreBOM: start > 0 });
      const value = {
        ...place,
        type: answer.type ?? '',
        ...media,
        size: first.size,
        offset: start,
        length: bytes.length,
        ...(as === 'hex' ? { hex: bytesToHex(bytes) } : { text: decoder.decode(bytes), encoding }),
        ...(start + bytes.length < first.size
          ? { more: say('mcp.values.next', { offset: start + bytes.length }) }
          : {}),
      };
      if (sizeInReply(value) <= REPLY_BUDGET || length <= 1) return { value };
    }
  },
};

/** A part of a value that is text only, within a reply's budget */
function windowOfText(
  place: Record<string, unknown>,
  type: string,
  text: string,
  offset: number,
  length: number
): Record<string, unknown> {
  const part = text.slice(offset, offset + Math.min(length, WINDOW_MOST));
  return {
    ...place,
    type,
    size: text.length,
    offset,
    length: part.length,
    text: part,
    ...(offset + part.length < text.length
      ? { more: say('mcp.values.next', { offset: offset + part.length }) }
      : {}),
  };
}

/** What a value with no bytes of its own is, as text: an answer's own fields as JSON */
function valueText(answer: RunOutput): string {
  if (answer.number !== undefined) return String(answer.number);
  if (answer.bool !== undefined) return String(answer.bool);
  if (answer.text !== undefined) return answer.text;
  if (answer.report) return answer.report.markdown;
  const { entropy, diff, check, items, record, summary, hex } = answer;
  if (record instanceof JsonText) return record.text;
  // A number too wide for JSON, and what else has only its bytes
  if (!entropy && !diff && !check && !items && !summary && hex !== undefined) return hex;
  return JSON.stringify(entropy ?? diff ?? check ?? items ?? summary ?? '');
}

/**
 * Where a piece of text that starts `start` bytes into its value ends on a whole character: the
 * next piece begins with the rest. A UTF-16 piece ends on a unit, and before a high surrogate,
 * whose pair is in the next unit
 */
function wholeEnd(bytes: Uint8Array, encoding: HostEncoding, start: number): number {
  if (encoding === 'utf-8') return wholeCharacters(bytes);
  let end = bytes.length - ((start + bytes.length) % 2);
  if (end >= 2) {
    const [a, b] = [bytes[end - 2], bytes[end - 1]];
    const unit = encoding === 'utf-16le' ? a | (b << 8) : (a << 8) | b;
    if (unit >= 0xd800 && unit <= 0xdbff) end -= 2;
  }
  // A piece shorter than a character is given as it is, so that a next one begins after it
  return end > 0 ? end : bytes.length;
}
