/** `run`: sets a document's inputs, works out the outputs asked for, and prints them */
import { baseName } from '../../utils/path';
import { sameName } from '../../utils/names';
import type { DocumentOutput, OpenDocument, Place } from '../document';
import { didYouMean, listed, nameOf, placesCalled, quotedName, type PlaceName } from '../names';
import { printJson, type NamedNode, type NotRun, type RunOutput, type RunResult } from '../output';
import { checkRowText, namedValue, notesOn, valueText } from '../output-text';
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
  // The Checks alone
  if (given.has('checks') && !['out', 'out-id', 'sheet', 'all'].some(name => given.has(name)))
    return [];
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

/** Whether an answer is whole: a value with no error, not stopped, and a Check that passed */
const isWhole = (answer: Answer): boolean =>
  wasRun(answer) && !answer.error && !answer.stoppedAt && answer.check?.passed !== false;

/** A result as JSON has it: the text the text form prints isn't one of its fields */
function asJson(answer: RunOutput): RunOutput {
  const { shown: _shown, note: _note, ...rest } = answer;
  void _shown;
  void _note;
  return rest;
}

function resultOf(
  document: string,
  { inputs }: OpenDocument,
  set: readonly Assignment[],
  answers: readonly Answer[],
  checks: readonly Answer[] | undefined,
  ms: number
): RunResult {
  const outputs = answers.filter(wasRun);
  const notRun = answers.filter(answer => !wasRun(answer)) as NotRun[];
  return {
    version: 1,
    document,
    ok: answers.every(isWhole) && (checks ?? []).every(isWhole),
    inputs: {
      set: set.map(({ input }) => placeOf(input)),
      saved: inputs
        .filter(input => input.name !== undefined && set.every(given => given.input !== input))
        .map(placeOf),
    },
    outputs: outputs.map(asJson),
    ...(checks ? { checks: checks.map(check => (wasRun(check) ? asJson(check) : check)) } : {}),
    notRun,
    ms,
  };
}

/** What every Check found, to stderr: how many passed, then why each other didn't */
function tellChecks(checks: readonly Answer[]): void {
  if (!checks.length) {
    tell(say('cli.check.none'));
    return;
  }
  const failed = checks.filter(check => !isWhole(check));
  const lines = [
    say('cli.check.summary', {
      count: checks.length,
      passed: checks.length - failed.length,
      failed: failed.length,
    }),
  ];
  for (const check of failed) {
    const at = { sheet: check.sheet, check: check.name ?? check.id };
    if (!wasRun(check)) {
      lines.push(`  ${say('cli.check.failure', { ...at, text: check.text })}`);
      continue;
    }
    const why = check.error?.text ?? check.stoppedAt?.text;
    if (why) lines.push(`  ${say('cli.check.failure', { ...at, text: why })}`);
    for (const row of check.check?.rows.filter(({ passed }) => !passed) ?? [])
      lines.push(`  ${say('cli.check.failure', { ...at, text: checkRowText(row) })}`);
  }
  tell(...lines);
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
  const { error, shown } = answer;
  if (shown !== undefined) bineyeHost.write('stdout', shown);
  const problem = error || shown !== undefined ? null : opened.writeRaw(name.use, answer);
  const { cut: _cut, summary: _summary, ...rest } = answer;
  void _cut;
  void _summary;
  const notes = notesOn(name.use, rest, '');
  if (notes.length) tell(...notes);
  if (problem !== null) tell(problem);
  return isWhole(answer) && problem === null;
}

/** A run under way, for a time-out to print what it had done */
let running:
  | {
      path: string;
      opened: OpenDocument;
      set: readonly Assignment[];
      asked: readonly DocumentOutput[];
      checks?: readonly DocumentOutput[];
      answers: Map<DocumentOutput, Answer>;
      start: number;
    }
  | undefined;

/**
 * The result of a run in JSON that `--max-time` stopped while the script computed, with what was
 * done; the rest has the time-out as its error. Null when no run in JSON is under way
 */
export function stoppedRun(): RunResult | null {
  if (!running) return null;
  const { path, opened, set, asked, checks, answers, start } = running;
  const error = { key: 'cli.output.outOfTime', text: say('cli.output.outOfTime') };
  const answerOf = (output: DocumentOutput): Answer =>
    answers.get(output) ?? {
      ...placeOf(output),
      ...(output.port === undefined ? {} : { port: output.port }),
      error,
    };
  return resultOf(
    baseName(path),
    opened,
    set,
    asked.map(answerOf),
    checks?.map(answerOf),
    Date.now() - start
  );
}

async function run(given: Given): Promise<number> {
  const path = given.arguments[DOCUMENT.name];
  const format = given.values(FORMAT.name).at(0) ?? 'text';
  const seconds = secondsIn(given);
  const opened = openedOr(path, format === 'json');
  if (typeof opened === 'number') return opened;

  // Every name first: a wrong one is told before a file or stdin is read
  const asked = askedOutputs(given, opened);
  if (format === 'raw' && !asked.length && given.has('checks'))
    throw new UsageError(say('cli.output.rawChecks'));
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
  const checks = given.has('checks') ? opened.outputs.filter(({ isCheck }) => isCheck) : undefined;
  const done = new Map<DocumentOutput, Answer>();
  if (format === 'json') running = { path, opened, set, asked, checks, answers: done, start };
  const all = await opened.run([...new Set([...asked, ...(checks ?? [])])], (output, answer) =>
    done.set(output, answer)
  );
  running = undefined;
  const answerOf = new Map(
    all.map(answer => [
      `${answer.sheetId}/${answer.id}${answer.port === undefined ? '' : `.${answer.port}`}`,
      answer,
    ])
  );
  const answers = asked.map(({ ref }) => answerOf.get(ref) as Answer);
  const checked = checks?.map(({ ref }) => answerOf.get(ref) as Answer);
  if (format === 'raw') {
    const whole = printRaw(opened, nameOf(asked[0], opened.outputs), answers[0]);
    if (checked) tellChecks(checked);
    return whole && (checked ?? []).every(isWhole) ? EXIT.done : EXIT.incomplete;
  }
  const result = resultOf(baseName(path), opened, set, answers, checked, Date.now() - start);
  let whole = true;
  if (format === 'json') print(`${printJson(result)}\n`);
  else {
    whole = printText(asked, answers, opened.outputs);
    if (checked) tellChecks(checked);
  }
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
    { name: 'checks', help: 'cli.commands.run.options.checks.help' },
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
    { line: 'run packet.bitsmixer.bineye --checks', help: 'cli.commands.run.examples.checks' },
  ],
  notes: [
    'cli.commands.run.notes.saved',
    'cli.commands.run.notes.names',
    'cli.commands.run.notes.each',
    'cli.commands.run.notes.checks',
    'cli.commands.run.notes.patch',
    'cli.commands.run.notes.secret',
  ],
  exitCodes: ['done', 'incomplete', 'usage', 'unreadable'],
  run,
};
