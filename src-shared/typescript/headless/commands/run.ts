/** `run`: sets a document's inputs, works out the outputs asked for, and prints them */
import { baseName } from '../../utils/path';
import { formatSize } from '../../utils/format-size';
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
import {
  asWritten,
  checkedFiles,
  filesRead,
  outputAndFile,
  readKeys,
  refuseReadFiles,
  writeResult,
  type Written,
} from './run-writes';
import { runBatch } from './run-batch';
import { UsageError } from './usage-error';

export type Answer = RunOutput | NotRun;

export const wasRun = (answer: Answer): answer is RunOutput => !('kind' in answer);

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

/** The outputs to give, each once, in the order they were asked for, and those asked into files */
export function askedOutputs(
  given: Given,
  opened: OpenDocument
): { asked: DocumentOutput[]; files: { output: DocumentOutput; file: string }[] } {
  const { outputs } = opened;
  const files: { output: DocumentOutput; file: string }[] = [];
  const called = (text: string, by: PlaceName['by']) => {
    const withFile = outputAndFile(text, by, opened);
    if (!withFile) return outputCalled(text, by, opened);
    files.push(withFile);
    return withFile.output;
  };
  // The Checks alone
  if (given.has('checks') && !['out', 'out-id', 'sheet', 'all'].some(name => given.has(name)))
    return { asked: [], files };
  const asked = [
    ...given.values('out').map(name => called(name, 'name')),
    ...given.values('out-id').map(id => called(id, 'id')),
    ...given.values('sheet').flatMap(sheet => sheetOutputs(sheet, opened)),
  ];
  if (given.has('all')) {
    if (!outputs.length) throw new UsageError(say('cli.names.nothing'));
    return { asked: [...outputs], files };
  }
  if (asked.length) return { asked: [...new Set(asked)], files };
  const named = outputs.filter(({ name }) => name !== undefined);
  if (named.length) return { asked: named, files };
  if (!outputs.length) throw new UsageError(say('cli.names.nothing'));
  throw new UsageError(say('cli.names.nothingNamed'), listed(outputs, outputs, 'out'));
}

export function secondsIn(given: Given): number | undefined {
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
export const isWhole = (answer: Answer): boolean =>
  wasRun(answer) && !answer.error && !answer.stoppedAt && answer.check?.passed !== false;

/** A result as JSON has it: the text the text form prints isn't one of its fields */
function asJson(answer: RunOutput): RunOutput {
  const {
    shown: _shown,
    note: _note,
    page: _page,
    inPage: _inPage,
    whole: _whole,
    ...rest
  } = answer;
  void [_shown, _note, _page, _inPage, _whole];
  return rest;
}

/** What of an answer only a page draws: one each in the result's `notRun`, on the answer's node */
const inPageOf = (answer: RunOutput): NotRun[] =>
  (answer.inPage ?? []).map(text => ({ ...placeOf(answer), kind: `monitor.${answer.type}`, text }));

export function resultOf(
  document: string,
  { inputs }: OpenDocument,
  set: readonly Assignment[],
  answers: readonly Answer[],
  checks: readonly Answer[] | undefined,
  ms: number
): RunResult {
  const outputs = answers.filter(wasRun);
  const notRun = [
    ...(answers.filter(answer => !wasRun(answer)) as NotRun[]),
    ...outputs.flatMap(inPageOf),
  ];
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

/** Where a result went: a line to stderr, with what else there is to say of it */
function tellWritten(name: string, answer: RunOutput, written: Written): void {
  const { cut: _cut, summary: _summary, ...rest } = answer;
  void [_cut, _summary];
  const facts = { name, file: written.file, size: formatSize(written.size) };
  const done = say('cli.write.done', facts);
  tell(done, ...notesOn(name, rest, ''));
}

/** Prints the values, and says the rest; false when a value that is there has no text */
function printText(
  asked: readonly DocumentOutput[],
  answers: readonly Answer[],
  all: readonly DocumentOutput[]
): boolean {
  let whole = true;
  const printed = answers.filter(answer => !wasRun(answer) || !answer.written).length;
  answers.forEach((answer, i) => {
    const name = nameOf(asked[i], all);
    if (!wasRun(answer)) {
      tell(say('cli.output.notRun', { name: name.use, text: answer.text }));
      return;
    }
    if (answer.written) {
      tellWritten(name.use, answer, answer.written);
      return;
    }
    const value = valueText(answer);
    if (value !== null && !answer.error) {
      print(printed > 1 ? namedValue(name.use, value) : value);
      if (printed === 1 && !value.endsWith('\n') && bineyeHost.isTerminal('stdout')) print('\n');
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
  if (problem !== null) tell(problem.text ?? problem.key);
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
  if (given.has('each') || given.has('in-each')) return runBatch(given, opened, format);

  // Every name first: a wrong one is told before a file or stdin is read, or a file written
  const { asked, files: intoFiles } = askedOutputs(given, opened);
  const files = checkedFiles(intoFiles, given, opened.outputs);
  const printed = asked.filter(output => !files.has(output));
  if (format === 'raw' && !asked.length && given.has('checks'))
    throw new UsageError(say('cli.output.rawChecks'));
  if (format === 'raw' && printed.length !== 1 && !(files.size && !printed.length))
    throw new UsageError(
      [
        say('cli.output.rawOne', { count: printed.length }),
        ...(files.size ? [say('cli.output.rawFiles')] : []),
      ].join(' '),
      listed(printed, opened.outputs, 'out')
    );
  const set = assignments(given, opened);
  refuseReadFiles(files.values(), readKeys(filesRead(path, set, given)));
  const values = openValues(set);
  if (seconds !== undefined) bineyeHost.setDeadline(seconds);
  await giveInputs(values, opened);

  const start = Date.now();
  const checks = given.has('checks') ? opened.outputs.filter(({ isCheck }) => isCheck) : undefined;
  const done = new Map<DocumentOutput, Answer>();
  if (format === 'json') running = { path, opened, set, asked, checks, answers: done, start };
  const replace = given.has('overwrite');
  await opened.run([...new Set([...asked, ...(checks ?? [])])], async (output, answer) => {
    const file = files.get(output);
    // The engine has this result's sheet only until the next one is run
    const name = nameOf(output, opened.outputs).use;
    const write =
      file && wasRun(answer) && (await writeResult(opened, name, answer, file, replace));
    done.set(
      output,
      !write || !wasRun(answer)
        ? answer
        : 'written' in write
          ? asWritten(answer, write.written)
          : { ...answer, error: write.error }
    );
  });
  running = undefined;
  const answers = asked.map(output => done.get(output) as Answer);
  const checked = checks?.map(output => done.get(output) as Answer);
  if (format === 'raw') {
    let whole = true;
    answers.forEach((answer, i) => {
      const name = nameOf(asked[i], opened.outputs);
      if (!files.has(asked[i])) whole = printRaw(opened, name, answer) && whole;
      else if (wasRun(answer) && answer.written) tellWritten(name.use, answer, answer.written);
      else {
        whole = false;
        if (!wasRun(answer)) tell(say('cli.output.notRun', { name: name.use, text: answer.text }));
        else tell(...notesOn(name.use, answer, ''));
      }
    });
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
    {
      name: 'each',
      value: 'cli.commands.run.options.each.value',
      help: 'cli.commands.run.options.each.help',
    },
    {
      name: 'in-each',
      value: 'cli.commands.run.options.in-each.value',
      help: 'cli.commands.run.options.in-each.help',
    },
    { name: 'stop', help: 'cli.commands.run.options.stop.help' },
    { name: 'allow-writes', help: 'cli.commands.run.options.allow-writes.help' },
    { name: 'overwrite', help: 'cli.commands.run.options.overwrite.help' },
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
    {
      line: 'run packet.bitsmixer.bineye --in Packet=@capture.bin --out Body=body.bin --allow-writes',
      help: 'cli.commands.run.examples.write',
    },
    {
      line: 'run packet.bitsmixer.bineye --each "in/*.bin" --in-each Packet --out Body=out/{name}.txt --allow-writes',
      help: 'cli.commands.run.examples.each',
    },
  ],
  notes: [
    'cli.commands.run.notes.saved',
    'cli.commands.run.notes.names',
    'cli.commands.run.notes.each',
    'cli.commands.run.notes.checks',
    'cli.commands.run.notes.patch',
    'cli.commands.run.notes.report',
    'cli.commands.run.notes.batch',
    'cli.commands.run.notes.write',
    'cli.commands.run.notes.save',
    'cli.commands.run.notes.secret',
  ],
  exitCodes: ['done', 'incomplete', 'usage', 'unreadable', 'refused'],
  run,
};
