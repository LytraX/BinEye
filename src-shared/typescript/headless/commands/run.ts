/** `run`: sets a document's inputs, works out the outputs asked for, and prints them */
import { baseName } from '../../utils/path';
import { sameName } from '../../utils/names';
import type { DocumentOutput, OpenDocument, Place } from '../document';
import { didYouMean, listed, nameOf, placesCalled, quotedName, type PlaceName } from '../names';
import { printJson, type NamedNode, type NotRun, type RunOutput, type RunResult } from '../output';
import { namedValue, notesOn, valueText } from '../output-text';
import { print, tell } from '../print';
import { say } from '../texts';
import type { Command, Given } from './command';
import { DOCUMENT, FORMAT, openedOr } from './common';
import { EXIT } from './exit-codes';
import { assignments, giveInputs, openValues, type Assignment } from './run-inputs';
import { UsageError } from './usage-error';

type Answer = RunOutput | NotRun;

const wasRun = (answer: Answer): answer is RunOutput => !('kind' in answer);

/** The one output a name means, or an id */
function outputCalled(
  given: string,
  by: PlaceName['by'],
  { inputs, outputs }: OpenDocument
): DocumentOutput {
  const named = placesCalled(given, outputs, by);
  // An id has a shape no name is given in practice, so a name's option takes one too
  const found = by === 'name' && !named.length ? placesCalled(given, outputs, 'id') : named;
  if (found.length === 1) return found[0];
  if (found.length)
    throw new UsageError(say('cli.names.ambiguous', { given }), listed(found, outputs, 'out'));
  if (by === 'name' && placesCalled(given, inputs, by).length)
    throw new UsageError(say('cli.names.inputGiven', { given }));
  const text =
    say(by === 'id' ? 'cli.names.noOutputId' : 'cli.names.noOutput', { given }) +
    (by === 'id' ? '' : didYouMean(given, outputs));
  throw outputs.length
    ? new UsageError(`${text} ${say('cli.names.outputs')}`, listed(outputs, outputs, 'out'))
    : new UsageError(`${text} ${say('cli.names.noneOutputs')}`);
}

/** Every output on a sheet, by its name or its id */
function sheetOutputs(given: string, { inputs, outputs }: OpenDocument): DocumentOutput[] {
  const isOn = ({ sheet, sheetId }: Place) => sameName(sheet, given) || sheetId === given;
  const found = outputs.filter(isOn);
  if (found.length) return found;
  if (inputs.some(isOn)) throw new UsageError(say('cli.names.sheetNoOutputs', { given }));
  const sheets = [...new Set([...inputs, ...outputs].map(({ sheet }) => sheet))];
  throw new UsageError(
    say('cli.names.noSheet', { given }) + (sheets.length ? ` ${say('cli.names.sheets')}` : ''),
    sheets.map(sheet => `  --sheet ${quotedName(sheet)}`)
  );
}

/** The outputs to give, each once, in the order they were asked for */
function askedOutputs(given: Given, opened: OpenDocument): DocumentOutput[] {
  const { outputs } = opened;
  const asked = [
    ...given.values('out').map(name => outputCalled(name, 'name', opened)),
    ...given.values('out-id').map(id => outputCalled(id, 'id', opened)),
    ...given.values('sheet').flatMap(sheet => sheetOutputs(sheet, opened)),
  ];
  if (given.has('all')) {
    if (!outputs.length) throw new UsageError(say('cli.names.nothing'));
    return [...outputs];
  }
  if (asked.length) return [...new Set(asked)];
  const named = outputs.filter(({ name }) => name !== undefined);
  if (named.length) return named;
  if (!outputs.length) throw new UsageError(say('cli.names.nothing'));
  throw new UsageError(say('cli.names.nothingNamed'), listed(outputs, outputs, 'out'));
}

function secondsIn(given: Given): number | undefined {
  const [text] = given.values('max-time') as readonly (string | undefined)[];
  if (text === undefined) return undefined;
  const seconds = /^\d*\.?\d+$/.test(text) ? Number(text) : 0;
  if (seconds > 0) return seconds;
  throw new UsageError(say('cli.usage.seconds', { option: '--max-time', given: text }));
}

const placeOf = ({ sheet, sheetId, name, id }: NamedNode): NamedNode => ({
  sheet,
  sheetId,
  ...(name === undefined ? {} : { name }),
  id,
});

function resultOf(
  document: string,
  { inputs }: OpenDocument,
  set: readonly Assignment[],
  answers: readonly Answer[],
  ms: number
): RunResult {
  const outputs = answers.filter(wasRun);
  const notRun = answers.filter(answer => !wasRun(answer)) as NotRun[];
  return {
    version: 1,
    document,
    ok: !notRun.length && outputs.every(({ error, stoppedAt }) => !error && !stoppedAt),
    inputs: {
      set: set.map(({ input }) => placeOf(input)),
      saved: inputs
        .filter(input => input.name !== undefined && set.every(given => given.input !== input))
        .map(placeOf),
    },
    outputs,
    notRun,
    ms,
  };
}

/** How to ask for all the bytes of an output */
function rawHint({ by, use }: PlaceName): string {
  return say(by === 'id' ? 'cli.output.cutRawId' : 'cli.output.cutRaw', { use: quotedName(use) });
}

/** Prints the values, and says the rest; false when a value that is there has no text */
function printText(
  asked: readonly DocumentOutput[],
  answers: readonly Answer[],
  all: readonly DocumentOutput[]
): boolean {
  let whole = true;
  answers.forEach((answer, i) => {
    const name = nameOf(asked[i], all);
    if (!wasRun(answer)) {
      tell(say('cli.output.notRun', { name: name.use, text: answer.text }));
      return;
    }
    const value = valueText(answer);
    if (value !== null && !answer.error) {
      print(answers.length > 1 ? namedValue(name.use, value) : value);
      if (answers.length === 1 && !value.endsWith('\n') && bineyeHost.isTerminal('stdout'))
        print('\n');
    } else if (answer.summary) whole = false;
    const notes = notesOn(name.use, answer, rawHint(name));
    if (notes.length) tell(...notes);
  });
  return whole;
}

/** The bytes of one result, and nothing else to stdout */
function printRaw(opened: OpenDocument, name: PlaceName, answer: Answer): boolean {
  if (!wasRun(answer)) {
    tell(say('cli.output.notRun', { name: name.use, text: answer.text }));
    return false;
  }
  const { error, stoppedAt } = answer;
  const problem = error ? null : opened.writeRaw(name.use, answer);
  const { cut: _cut, summary: _summary, ...rest } = answer;
  void _cut;
  void _summary;
  const notes = notesOn(name.use, rest, '');
  if (notes.length) tell(...notes);
  if (problem !== null) tell(problem);
  return !error && !stoppedAt && problem === null;
}

async function run(given: Given): Promise<number> {
  const path = given.arguments[DOCUMENT.name];
  const format = given.values(FORMAT.name).at(0) ?? 'text';
  const seconds = secondsIn(given);
  const opened = openedOr(path, format === 'json');
  if (typeof opened === 'number') return opened;

  // Every name first: a wrong one is told before a file or stdin is read
  const asked = askedOutputs(given, opened);
  if (format === 'raw' && asked.length !== 1)
    throw new UsageError(
      say('cli.output.rawOne', { count: asked.length }),
      listed(asked, opened.outputs, 'out')
    );
  const set = assignments(given, opened);
  const values = openValues(set);
  if (seconds !== undefined) bineyeHost.setDeadline(seconds);
  await giveInputs(values, opened);

  const start = Date.now();
  const answers = await opened.run(asked);
  if (format === 'raw')
    return printRaw(opened, nameOf(asked[0], opened.outputs), answers[0])
      ? EXIT.done
      : EXIT.incomplete;
  const result = resultOf(baseName(path), opened, set, answers, Date.now() - start);
  let whole = true;
  if (format === 'json') print(`${printJson(result)}\n`);
  else whole = printText(asked, answers, opened.outputs);
  return result.ok && whole ? EXIT.done : EXIT.incomplete;
}

export const runDocument: Command = {
  name: 'run',
  summary: 'cli.commands.run.summary',
  arguments: [DOCUMENT],
  options: [
    {
      name: 'in',
      value: 'cli.commands.run.options.in.value',
      help: 'cli.commands.run.options.in.help',
      repeats: true,
    },
    {
      name: 'in-text',
      value: 'cli.commands.run.options.in-text.value',
      help: 'cli.commands.run.options.in-text.help',
      repeats: true,
    },
    {
      name: 'in-id',
      value: 'cli.commands.run.options.in-id.value',
      help: 'cli.commands.run.options.in-id.help',
      repeats: true,
    },
    {
      name: 'inputs',
      value: 'cli.commands.run.options.inputs.value',
      help: 'cli.commands.run.options.inputs.help',
    },
    {
      name: 'out',
      value: 'cli.commands.run.options.out.value',
      help: 'cli.commands.run.options.out.help',
      repeats: true,
    },
    {
      name: 'out-id',
      value: 'cli.commands.run.options.out-id.value',
      help: 'cli.commands.run.options.out-id.help',
      repeats: true,
    },
    {
      name: 'sheet',
      value: 'cli.commands.run.options.sheet.value',
      help: 'cli.commands.run.options.sheet.help',
      repeats: true,
    },
    { name: 'all', help: 'cli.commands.run.options.all.help' },
    {
      ...FORMAT,
      help: 'cli.commands.run.options.format.help',
      choices: ['text', 'json', 'raw'],
    },
    {
      name: 'max-time',
      value: 'cli.commands.run.options.max-time.value',
      help: 'cli.commands.run.options.max-time.help',
    },
  ],
  examples: [
    { line: 'run packet.bitsmixer.bineye', help: 'cli.commands.run.examples.plain' },
    {
      line: 'run packet.bitsmixer.bineye --in Packet=@capture.bin --in Key=@key.bin --out Body',
      help: 'cli.commands.run.examples.file',
    },
    {
      line: 'run packet.bitsmixer.bineye --in Packet=- --out Body --format raw > body.bin',
      help: 'cli.commands.run.examples.pipe',
    },
    {
      line: 'run packet.bitsmixer.bineye --all --format json',
      help: 'cli.commands.run.examples.all',
    },
  ],
  notes: [
    'cli.commands.run.notes.saved',
    'cli.commands.run.notes.names',
    'cli.commands.run.notes.each',
    'cli.commands.run.notes.secret',
  ],
  exitCodes: ['done', 'incomplete', 'usage', 'unreadable'],
  run,
};
