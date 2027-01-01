/**
 * @jest-environment node
 */
import { en } from '@shared/i18n/languages/en/en';
import { say, speakToAgents } from '../headless/texts';

/** A text's keys, each with its plural forms as one */
function keysOf(texts: object, at: string): string[] {
  return Object.entries(texts).flatMap(([name, value]) =>
    typeof value === 'object' && value !== null
      ? keysOf(value as object, `${at}.${name}`)
      : [`${at}.${name}`.replace(/_(one|other)$/, '')]
  );
}

/**
 * Every key whose sentence an MCP reply can carry: the server's own, the command line's for names,
 * values, files, writes and results, which the tools share, and the app's, which the engine's
 * errors and the documents' are said in
 */
const REPLY_KEYS = [
  ...keysOf(en.mcp, 'mcp').filter(key => !key.startsWith('mcp.cli.')),
  ...(['names', 'input', 'file', 'source', 'output', 'write', 'notRun', 'report'] as const).flatMap(
    group => keysOf(en.cli[group], `cli.${group}`)
  ),
  'cli.usage.didYouMean',
  ...keysOf(en.tools.bitsmixer, 'tools.bitsmixer'),
  ...keysOf(en.messages, 'messages'),
];

/**
 * The command line's alone: what only its text form prints beside a result, and what only its
 * options lead to. None of them is reached through a tool
 */
const COMMAND_LINE_ONLY = new Set([
  // Notes the text form prints on stderr; JSON gives `cut` and the size instead
  'cli.output.cut',
  'cli.output.cutItems',
  'cli.output.cutRaw',
  'cli.output.cutRawId',
  'cli.output.cutList',
  'cli.output.summary.noJson',
  // --format raw
  'cli.output.rawOne',
  'cli.output.rawFiles',
  'cli.output.rawChecks',
  // --out NAME=FILE, --allow-writes and --overwrite: a tool checks its `into` with its own words
  'cli.write.notAllowed',
  'cli.write.exists',
  'cli.write.noFile',
  'cli.write.readToo',
  'cli.write.read.document',
  'cli.write.read.input',
  'cli.write.read.inputs',
  'cli.write.read.secretsFile',
  'cli.write.read.each',
  'cli.write.done',
  // --in NAME=@FILE and stdin: a tool takes a file as {"file"}
  'cli.input.noFileName',
  'cli.input.file',
  'cli.input.stdin',
  'cli.input.stdinTwice',
  'cli.input.stdinSpace',
  // --inputs FILE: its file as a whole; its entries are a tool's `inputs` too
  'cli.input.json',
  'cli.input.jsonTooLarge',
]);

/** An option of the command line; the server's own two are what a refusal tells the user to give it */
const OPTION = /--(?!allow-read\b|allow-write\b)[a-z]/;

describe('a reply of the MCP server', () => {
  beforeAll(() => speakToAgents('files'));

  it('lists keys of every kind it can carry', () => {
    expect(REPLY_KEYS).toEqual(
      expect.arrayContaining(['cli.names.inputGiven', 'cli.output.outOfTime', 'mcp.run.nothing'])
    );
    for (const key of COMMAND_LINE_ONLY) expect(REPLY_KEYS).toContain(key);
  });

  it('never says an option of the command line', () => {
    const said = REPLY_KEYS.filter(key => !COMMAND_LINE_ONLY.has(key)).flatMap(key => {
      const text = say(key as 'cli.names.inputGiven', { count: 2 });
      return OPTION.test(text) ? [`${key}: ${text}`] : [];
    });
    expect(said).toEqual([]);
  });
});
