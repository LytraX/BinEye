/** The tools that read a document: `describe_document`, `run_document`, `read_value` */
import { describeDocument } from '../../headless/commands/describe';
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
import type { DocumentOutput, OpenDocument } from '../../headless/document';
import { nameOf } from '../../headless/names';
import type { RunError, RunOutput, RunResult } from '../../headless/output';
import type { HostEncoding } from '../../headless/host';
import { say } from '../../headless/texts';
import { bytesToHex } from '../../utils/hex';
import { baseName } from '../../utils/path';
import type { JsonSchema } from '../arguments';
import { documentAt, fullPath } from '../documents';
import { ToolRefusal, type McpTool, type ToolCall } from '../tool';

/** The longest a `run_document` call may be given */
const LONGEST = 3600;
/** The most bytes one `read_value` call gives */
const WINDOW_MOST = 64 * 1024;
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
    if ([...files.values()].some(one => fileKey(one.path) === key))
      throw new UsageError(say('cli.write.sameFile', { file }), [], 'cli.write.sameFile');
    if (hasNoBytes(output.type))
      throw new ToolRefusal({
        key: 'mcp.write.type',
        text: say('mcp.write.type', { name, type: output.type ?? '' }),
      });
    if (read.has(key))
      throw new ToolRefusal({ key: 'mcp.write.read', text: say('mcp.write.read', { file }) });
    if (reservedName(file))
      throw new ToolRefusal({
        key: 'cli.write.badName',
        text: say('cli.write.badName', { name: baseName(file) }),
      });
    const kind = bineyeHost.fileKind(path);
    if (kind === 'folder')
      throw new ToolRefusal({
        key: 'cli.write.isFolder',
        text: say('cli.write.isFolder', { file }),
      });
    if (kind !== null && !made.has(key))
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
    ...((args.into ?? []) as { output: string }[]).map(({ output }) => outputOf(output, opened)),
  ];
  if (asked.length) return [...new Set(asked)];
  if (args.checks === true) return [];
  const named = outputs.filter(({ name }) => name !== undefined);
  if (named.length) return named;
  throw new ToolRefusal({ key: 'mcp.run.nothing', text: say('mcp.run.nothing') });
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
      full: { type: 'boolean', description: say('mcp.tools.describe_document.full') },
      values: { type: 'boolean', description: say('mcp.tools.describe_document.values') },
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
      error: OPEN,
    },
  }),
  call(args) {
    const path = String(args.document);
    const opened = documentAt(path);
    const description = describeDocument(opened, baseName(path), args.values === true);
    return Promise.resolve({
      value: {
        ...description,
        ...(args.full === true ? { sheets: opened.graph().sheets } : {}),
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
    const done = await runResult({
      document: baseName(path),
      opened,
      values,
      set,
      asked,
      checks,
      files: { files, replace: file => made.has(fileKey(file.path)) },
    });
    for (const answer of done.answers)
      if (wasRun(answer) && answer.written) made.add(fileKey(answer.written.file));
    let result = forServer(done.result, typeof args.seconds === 'number' ? args.seconds : 60);
    if (args.html === true) result = withPages(result, done.answers);
    return { value: result as unknown as Record<string, unknown> };
  },
};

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
        maximum: WINDOW_MOST,
        default: WINDOW_DEFAULT,
        description: say('mcp.tools.read_value.length'),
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
      port: { type: 'string' },
      type: { type: 'string' },
      size: { type: 'integer' },
      offset: { type: 'integer' },
      length: { type: 'integer' },
      hex: { type: 'string' },
      text: { type: 'string' },
      encoding: { type: 'string' },
      error: OPEN,
    },
  }),
  async call(args, call) {
    const opened = documentAt(String(args.document));
    const output = outputOf(String(args.output), opened);
    const { values } = givenValues(args, opened, call);
    const offset = typeof args.offset === 'number' ? args.offset : 0;
    const length = typeof args.length === 'number' ? args.length : WINDOW_DEFAULT;
    const done = await runResult({
      document: '',
      opened,
      values,
      set: [],
      asked: [output],
    });
    const [answer] = done.answers;
    const place = {
      version: 1,
      sheet: output.sheet,
      id: output.id,
      ...(output.port === undefined ? {} : { port: output.port }),
    };
    if (!wasRun(answer)) throw new ToolRefusal({ key: 'mcp.value.notRun', text: answer.text });
    if (answer.error) {
      const error =
        answer.error.key === OUT_OF_TIME
          ? forServer(done.result, 60).outputs[0].error
          : answer.error;
      throw new ToolRefusal({ key: error?.key ?? '', text: error?.text ?? error?.key ?? '' });
    }
    const window = opened.readWindow(offset, length);
    const as = args.as === 'text' ? 'text' : 'hex';
    const encoding = (args.encoding as HostEncoding | undefined) ?? 'utf-8';
    if (window === null) {
      // A value with no bytes of its own: its text, as the result gives it
      const text = valueText(answer);
      const part = text.slice(offset, offset + length);
      return {
        value: {
          ...place,
          type: answer.type ?? '',
          size: text.length,
          offset,
          length: part.length,
          text: part,
        },
      };
    }
    if ('key' in window)
      throw new ToolRefusal({ key: window.key, text: window.text ?? window.key });
    const { bytes, size } = window;
    return {
      value: {
        ...place,
        type: answer.type ?? '',
        size,
        offset,
        length: bytes.length,
        ...(as === 'hex'
          ? { hex: bytesToHex(bytes) }
          : { text: new TextDecoder(encoding).decode(bytes), encoding }),
      },
    };
  },
};

/** What a value with no bytes of its own is, as text */
function valueText(answer: RunOutput): string {
  if (answer.number !== undefined) return String(answer.number);
  if (answer.bool !== undefined) return String(answer.bool);
  if (answer.text !== undefined) return answer.text;
  return JSON.stringify(answer.items ?? answer.record ?? '');
}
