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
import {
  fileKey,
  hasNoBytes,
  reservedName,
  type OutputFile,
} from '../../headless/commands/run-writes';
import { UsageError } from '../../headless/commands/usage-error';
import type { DocumentInput, DocumentOutput, OpenDocument } from '../../headless/document';
import { nameOf, placesCalled } from '../../headless/names';
import {
  idOf,
  type NotRun,
  type RunError,
  type RunOutput,
  type RunResult,
} from '../../headless/output';
import type { HostEncoding } from '../../headless/host';
import { say } from '../../headless/texts';
import { join } from '../../tools/bitsmixer/links/rules';
import { extensionOf, safeBaseName } from '../../tools/bitsmixer/save-name';
import { bytesToHex, hexToBytes } from '../../utils/hex';
import { baseName } from '../../utils/path';
import { wholeCharacters } from '../../utils/utf8';
import type { JsonSchema } from '../arguments';
import { documentAt, fullPath } from '../documents';
import { mediaOf, type Media } from '../media';
import { describeNode, nodeCalled, nodeOutputs, sheetsCalled } from '../nodes';
import {
  fitValue,
  picturesOf,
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
import { ToolRefusal, type McpTool, type ToolCall } from '../tool';

/** The longest a `run_document` call may be given */
const LONGEST = 3600;
/** The most bytes a `read_value` call may ask for; it gives what fits in a reply */
const WINDOW_ASKED_MOST = 64 * 1024;
const WINDOW_DEFAULT = 4096;

const OUT_OF_TIME = 'cli.output.outOfTime';

/** The files this server wrote in this session: only those may be replaced without the user */
const made = new Set<string>();

const DOCUMENT = (): JsonSchema => ({ type: 'string', description: say('mcp.arguments.document') });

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
const outputOf = (text: string, opened: OpenDocument) => outputCalled(text, 'name', opened);

/**
 * The file a result goes into, given a folder: named after the result, as its bytes are. A name
 * the call has used, or a file it reads, is passed over for the next; one the system keeps for a
 * device is given an underscore
 */
function fileIn(
  opened: OpenDocument,
  output: DocumentOutput,
  answer: RunOutput,
  folder: OutputFile,
  taken: Set<string>,
  read: ReadonlySet<string>
): OutputFile | RunError {
  const head = hexToBytes(answer.hex ?? '');
  const extension =
    answer.type === 'bytes'
      ? mediaOf(head, !answer.cut, answer.formats).extension
      : answer.type === 'record'
        ? '.json'
        : answer.type === 'report'
          ? '.md'
          : answer.type === 'text'
            ? extensionOf(new TextEncoder().encode(answer.text ?? ''), !answer.cut)
            : '.txt';
  const named = safeBaseName(nameOf(output, opened.outputs).use);
  const base = reservedName(`${named}${extension}`) ? `${named}_` : named;
  let path = '';
  for (let n = 1; !path || taken.has(fileKey(path)) || read.has(fileKey(path)); n++)
    path = join(folder.path, `${base}${n > 1 ? `-${n}` : ''}${extension}`, bineyeHost.platform);
  const key = fileKey(path);
  taken.add(key);
  if (bineyeHost.fileKind(path) !== null && !made.has(key))
    return { key: 'mcp.write.exists', text: say('mcp.write.exists', { file: path }) };
  return { given: path, path };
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
    if (reservedName(file))
      throw new ToolRefusal({
        key: 'cli.write.badName',
        text: say('cli.write.badName', { name: baseName(file) }),
      });
    if (bineyeHost.fileKind(path) !== null && !made.has(key))
      throw new ToolRefusal({ key: 'mcp.write.exists', text: say('mcp.write.exists', { file }) });
    files.set(output, { given: file, path });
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

type GraphSheet = ReturnType<OpenDocument['graph']>['sheets'][number];

/**
 * A sheet's nodes from `from`, as many as fit, each with the wires into it: the parts of a sheet
 * together have each node and each wire once. `next` is where the next part begins
 */
function partOf(
  sheet: GraphSheet,
  from: number,
  room: Room
): { given: Record<string, unknown>; next: number | null } {
  const { nodes: all, wires: allWires, ...own } = sheet;
  const nodes: GraphSheet['nodes'] = [];
  const wires: GraphSheet['wires'] = [];
  room.take({ ...own, nodes: [], wires: [], part: { from, nodes: all.length } });
  let at = from;
  for (; at < all.length; at++) {
    const node = all[at];
    const into = allWires.filter(({ to }) => to.node === node.id);
    // A part has a node at least, whatever its size: the next part goes on after it
    if (!room.take({ node, into }) && nodes.length) break;
    nodes.push(node);
    wires.push(...into);
  }
  return {
    given: { ...own, nodes, wires, part: { from, nodes: all.length } },
    next: at < all.length ? at : null,
  };
}

/** One node's description within the budget: long parameters by their start, then its lists */
function fitNode(described: Record<string, unknown>, preview: Preview): Record<string, unknown> {
  if (sizeInReply(described) <= REPLY_BUDGET) return described;
  const { wiresIn, wiresOut, upstream, ...base } = described as Record<string, unknown> & {
    wiresIn: { port: string }[];
    wiresOut: { port: string }[];
    upstream: string[];
  };
  const node = { ...(base.node as Record<string, unknown>) };
  const params = { ...((node.params ?? {}) as Record<string, unknown>) };
  const cut = Object.keys(params).filter(
    key => typeof params[key] === 'string' && params[key].length > preview.textWhole
  );
  for (const key of cut) params[key] = (params[key] as string).slice(0, preview.textStart);
  if (cut.length) Object.assign(node, { params, cut });
  const room = new Room({ ...base, node });
  const place = (port: string) => ({ ref: port });
  return {
    ...base,
    node,
    wiresIn: room.fill('wiresIn', wiresIn, ({ port }) => place(port)),
    wiresOut: room.fill('wiresOut', wiresOut, ({ port }) => place(port)),
    upstream: room.fill('upstream', upstream, line => place(line.slice(0, 80))),
    ...room.said('mcp.left.describe'),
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
      inputs: { type: 'array', items: OPEN },
      outputs: { type: 'array', items: OPEN },
      checks: { type: 'array', items: OPEN },
      notRun: { type: 'array', items: OPEN },
      sheets: { type: 'array', items: OPEN },
      node: OPEN,
      input: { type: 'string' },
      results: { type: 'array', items: OPEN },
      wiresIn: { type: 'array', items: OPEN },
      wiresOut: { type: 'array', items: OPEN },
      upstream: { type: 'array', items: { type: 'string' } },
      upstreamMore: { type: 'string' },
      left: OPEN,
      error: OPEN,
    },
  }),
  call(args) {
    const path = String(args.document);
    const opened = documentAt(path);
    const document = baseName(path);
    const preview = previewOf(args.preview);
    if (typeof args.node === 'string')
      return Promise.resolve({
        value: fitNode(
          { version: 1, document, ...describeNode(nodeCalled(args.node, opened), opened) },
          preview
        ),
      });
    const only = args.sheets === undefined ? null : sheetsCalled(args.sheets as string[], opened);
    const on = ({ sheetId }: { sheetId: string }) => !only || only.has(sheetId);
    const { inputs, outputs, checks, notRun, ...base } = describeDocument(
      opened,
      document,
      args.values === true
    );
    const sheets =
      args.full === true ? opened.graph().sheets.filter(({ id }) => !only || only.has(id)) : null;
    const room = new Room(base);
    // One sheet asked for alone comes in parts, where it doesn't fit whole: the part first, and
    // the lists only with the first part
    const part = sheets?.length === 1 && only?.size === 1 ? sheets[0] : null;
    const from = typeof args.from === 'number' ? args.from : 0;
    const parted = part ? partOf(part, from, room) : null;
    const listed = <T>(items: T[]) => (parted && from > 0 ? [] : items);
    const place = (one: Description['outputs'][number]) => ({ ref: one.use, sheet: one.sheet });
    const value = {
      ...base,
      inputs: room.fill(
        'inputs',
        listed(inputs.filter(on).map(input => fitSaved(input, preview))),
        place
      ),
      outputs: room.fill('outputs', listed(outputs.filter(on)), place),
      checks: room.fill('checks', listed(checks.filter(on)), place),
      notRun: room.fill('notRun', listed(notRun.filter(on)), place),
      ...(sheets && !part
        ? { sheets: room.fill('sheets', sheets, one => ({ ref: one.id, sheet: one.name })) }
        : {}),
    };
    if (!part || !parted)
      return Promise.resolve({ value: { ...value, ...room.said('mcp.left.describe') } });
    const { given, next } = parted;
    return Promise.resolve({
      value: {
        ...value,
        sheets: [given],
        ...room.said(
          next === null ? 'mcp.left.describe' : 'mcp.left.part',
          next === null ? {} : { from: next, sheet: part.name }
        ),
      },
    });
  },
};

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
      ok: { type: 'boolean' },
      inputs: OPEN,
      outputs: { type: 'array', items: OPEN },
      checks: { type: 'array', items: OPEN },
      notRun: { type: 'array', items: OPEN },
      ms: { type: 'number' },
      left: OPEN,
      error: OPEN,
    },
  }),
  seconds: args => (typeof args.seconds === 'number' ? args.seconds : undefined),
  async call(args, call) {
    const path = String(args.document);
    const opened = documentAt(path);
    const asked = askedOutputs(args, opened);
    const { set, values } = givenValues(args, opened, call);
    const read = new Set([
      fileKey(bineyeHost.absolutePath(path)),
      ...set.flatMap(({ wanted }) => ('path' in wanted ? [fileKey(wanted.path)] : [])),
    ]);
    const files = intoFiles(args, opened, read);
    const checks =
      args.checks === true ? opened.outputs.filter(({ isCheck }) => isCheck) : undefined;
    const preview = previewOf(args.preview);
    const images = args.images === true;
    // What a reply has before its values: the inputs that kept their saved values, by their names
    const before = sizeInReply(
      opened.inputs.flatMap(({ sheet, sheetId, name, id }) =>
        name === undefined ? [] : [{ sheet, sheetId, name, id }]
      )
    );
    const facts = new ValueFacts(opened, preview, images, output => files.has(output), before);
    // A file named in the call is never a name a folder's result takes
    const taken = new Set(
      [...files.values()].flatMap(file => (file.folder ? [] : [fileKey(file.path)]))
    );
    const done = await runResult({
      document: baseName(path),
      opened,
      values,
      set,
      asked,
      checks,
      files: {
        files,
        replace: file => made.has(fileKey(file.path)),
        named: (output, answer, folder) => fileIn(opened, output, answer, folder, taken, read),
      },
      heard: facts.heard,
    });
    for (const answer of [...done.answers, ...(done.checked ?? [])])
      if (wasRun(answer) && answer.written) made.add(fileKey(answer.written.file));
    let result = forServer(done.result, typeof args.seconds === 'number' ? args.seconds : 60);
    if (args.html === true) result = withPages(result, done.answers);
    return fitRun(result, done.answers, facts, preview, images);
  },
};

/** A run's result within a reply's budget, and the pictures that come with it */
function fitRun(
  result: RunResult,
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
  const { outputs: _outputs, checks, notRun, ...base } = result;
  void _outputs;
  const room = new Room(base);
  const place = (one: Record<string, unknown>) => ({
    ref: idOf(one as unknown as NotRun),
    sheet: String(one.sheet),
  });
  const kept = room.fillOnce(
    'outputs',
    fitted.map(({ value }, i) => ({
      value,
      // A form tells two values apart only where the reply gives their text
      key: sameKey(value, ran[i].source, value.text === undefined ? undefined : ran[i].form),
    })),
    place
  );
  // Only those of the results given, which then say where theirs is
  const content = picturesOf(
    kept,
    kept.map(one => pictures.get(one))
  );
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
      type: { type: 'string' },
      media: OPEN,
      size: { type: 'integer' },
      offset: { type: 'integer' },
      length: { type: 'integer' },
      hex: { type: 'string' },
      text: { type: 'string' },
      encoding: { type: 'string' },
      form: { type: 'string' },
      more: { type: 'string' },
      error: OPEN,
    },
  }),
  async call(args, call) {
    const opened = documentAt(String(args.document));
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
    const [answer] = done.answers;
    if (!wasRun(answer)) throw new ToolRefusal({ key: 'mcp.value.notRun', text: answer.text });
    if (answer.error) {
      const error =
        answer.error.key === OUT_OF_TIME
          ? forServer(done.result, 60).outputs[0].error
          : answer.error;
      throw new ToolRefusal({ key: error?.key ?? '', text: error?.text ?? error?.key ?? '' });
    }
    const encoding = (args.encoding as HostEncoding | undefined) ?? 'utf-8';
    const first = opened.readWindow(offset, Math.min(asked, WINDOW_MOST));
    if (first === null)
      return { value: windowOfText(place, answer.type ?? '', valueText(answer), offset, asked) };
    if ('key' in first) throw new ToolRefusal({ key: first.key, text: first.text ?? first.key });
    const media =
      answer.type === 'bytes'
        ? { media: mediaOf(hexToBytes(answer.hex ?? ''), !answer.cut, answer.formats) }
        : {};
    const isText =
      answer.type === 'text' || (media.media !== undefined && isTextMedia(media.media));
    const as = args.as === 'hex' || args.as === 'text' ? args.as : isText ? 'text' : 'hex';
    // Text can take more than its bytes in JSON: a window that doesn't fit is read shorter
    for (let length = first.bytes.length; ; length = Math.floor(length / 2)) {
      const whole = first.bytes.subarray(0, length);
      // A window that ends inside a character stops before it: the next one begins with it
      const bytes =
        as === 'text' && encoding === 'utf-8' && offset + length < first.size
          ? whole.subarray(0, wholeCharacters(whole))
          : whole;
      const value = {
        ...place,
        type: answer.type ?? '',
        ...media,
        size: first.size,
        offset,
        length: bytes.length,
        ...(as === 'hex'
          ? { hex: bytesToHex(bytes) }
          : { text: new TextDecoder(encoding).decode(bytes), encoding }),
        ...(offset + bytes.length < first.size
          ? { more: say('mcp.values.next', { offset: offset + bytes.length }) }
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
  const { entropy, diff, check, items, record } = answer;
  return JSON.stringify(entropy ?? diff ?? check ?? items ?? record ?? '');
}

/** Whether a type detected in bytes is text an agent reads as it is */
const isTextMedia = ({ type }: Media) =>
  type.startsWith('text/') ||
  type === 'application/json' ||
  type === 'application/xml' ||
  type === 'image/svg+xml';
