/** `run`: sets a document's inputs, works out the outputs asked for, and prints them */
import { baseName } from '../../utils/path';
import { formatSize } from '../../utils/format-size';
import { sameName } from '../../utils/names';
import type { DocumentOutput, OpenDocument, Place } from '../document';
import {
  didYouMean,
  listed,
  nameOf,
  placesCalled,
  placeWords,
  quotedName,
  type PlaceName,
} from '../names';
import { printJson, type RunOutput, type RunResult } from '../output';
import { checkRowText, namedValue, notesOn, valueText } from '../output-text';
import { print, tell } from '../print';
import { tellWarnings } from '../warnings';
import { say } from '../texts';
import type { Command, Given } from './command';
import { DOCUMENT, FORMAT, openedOr } from './common';
import { EXIT } from './exit-codes';
import { assignments, openValues, type Assignment } from './run-inputs';
import {
  checkedFiles,
  filesRead,
  outputAndFile,
  readKeys,
  refuseReadFiles,
  type Written,
} from './run-writes';
import { runBatch } from './run-batch';
import { isWhole, placeOf, resultOf, runResult, wasRun, type Answer } from './run-result';
import { giveSecrets, secretsAsked } from './run-secrets';
import { UsageError } from './usage-error';

/** The one output a name means, or an id */
export function outputCalled(
  given: string,
  by: PlaceName['by'],
  { inputs, outputs }: OpenDocument
): DocumentOutput {
  const named = placesCalled(given, outputs, by);
  // An id has a shape no name is given in practice, so a name's option takes one too
  const found = by === 'name' && !named.length ? placesCalled(given, outputs, 'id') : named;
  if (found.length === 1) return found[0];
  if (found.length)
    throw new UsageError(
      say('cli.names.ambiguous', { given }),
      listed(found, outputs, 'out'),
      'cli.names.ambiguous'
    );
  if (by === 'name' && placesCalled(given, inputs, by).length)
    throw new UsageError(say('cli.names.inputGiven', { given }), [], 'cli.names.inputGiven');
  const key = by === 'id' ? 'cli.names.noOutputId' : 'cli.names.noOutput';
  const text = say(key, { given }) + (by === 'id' ? '' : didYouMean(given, outputs));
  throw outputs.length
    ? new UsageError(`${text} ${say('cli.names.outputs')}`, listed(outputs, outputs, 'out'), key)
    : new UsageError(`${text} ${say('cli.names.noneOutputs')}`, [], key);
}

/** Every output on a sheet, by its name or its id */
export function sheetOutputs(given: string, { inputs, outputs }: OpenDocument): DocumentOutput[] {
  const isOn = ({ sheet, sheetId }: Place) => sameName(sheet, given) || sheetId === given;
  const found = outputs.filter(isOn);
  if (found.length) return found;
  if (inputs.some(isOn))
    throw new UsageError(
      say('cli.names.sheetNoOutputs', { given }),
      [],
      'cli.names.sheetNoOutputs'
    );
  const sheets = [...new Set([...inputs, ...outputs].map(({ sheet }) => sheet))];
  throw new UsageError(
    say('cli.names.noSheet', { given }) + (sheets.length ? ` ${say('cli.names.sheets')}` : ''),
    sheets.map(sheet => `  ${placeWords('sheet', 'name', sheet)}`),
    'cli.names.noSheet'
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
    if (!outputs.length) throw new UsageError(say('cli.names.nothing'), [], 'cli.names.nothing');
    return { asked: [...outputs], files };
  }
  if (asked.length) return { asked: [...new Set(asked)], files };
  const named = outputs.filter(({ name }) => name !== undefined);
  if (named.length) return { asked: named, files };
  if (!outputs.length) throw new UsageError(say('cli.names.nothing'), [], 'cli.names.nothing');
  throw new UsageError(
    say('cli.names.nothingNamed'),
    listed(outputs, outputs, 'out'),
    'cli.names.nothingNamed'
  );
}

export function secondsIn(given: Given): number | undefined {
  const [text] = given.values('max-time') as readonly (string | undefined)[];
  if (text === undefined) return undefined;
  const seconds = /^\d*\.?\d+$/.test(text) ? Number(text) : 0;
  if (seconds > 0) return seconds;
  throw new UsageError(
    say('cli.usage.seconds', { option: '--max-time', given: text }),
    [],
    'cli.usage.seconds'
  );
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
  const { error, covered, shown } = answer;
  if (shown !== undefined) bineyeHost.write('stdout', shown);
  const problem =
    error || covered || shown !== undefined ? null : opened.writeRaw(name.use, answer);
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
  const opened = openedOr(path, format === 'json', given.values('environment'));
  if (typeof opened === 'number') return opened;
  if (given.has('each') || given.has('in-each')) return runBatch(given, opened, format);

  // Every name first: a wrong one is told before a file or stdin is read, or a file written
  const { asked, files: intoFiles } = askedOutputs(given, opened);
  const files = checkedFiles(intoFiles, given, opened.outputs);
  const printed = asked.filter(output => !files.has(output));
  if (format === 'raw' && !asked.length && given.has('checks'))
    throw new UsageError(say('cli.output.rawChecks'), [], 'cli.output.rawChecks');
  if (format === 'raw' && printed.length !== 1 && !(files.size && !printed.length))
    throw new UsageError(
      [
        say('cli.output.rawOne', { count: printed.length }),
        ...(files.size ? [say('cli.output.rawFiles')] : []),
      ].join(' '),
      listed(printed, opened.outputs, 'out'),
      'cli.output.rawOne'
    );
  const checks = given.has('checks') ? opened.outputs.filter(({ isCheck }) => isCheck) : undefined;
  const secrets = secretsAsked(given, opened, asked);
  const set = assignments(given, opened);
  refuseReadFiles(files.values(), readKeys(filesRead(path, set, given)));
  const warnings = await giveSecrets(secrets, opened, [...asked, ...(checks ?? [])]);
  const values = openValues(set);
  if (seconds !== undefined) bineyeHost.setDeadline(seconds);

  const done = new Map<DocumentOutput, Answer>();
  if (format === 'json')
    running = { path, opened, set, asked, checks, answers: done, start: Date.now() };
  const overwrite = given.has('overwrite');
  const { answers, checked, result } = await runResult({
    document: baseName(path),
    opened,
    values,
    set,
    asked,
    checks,
    files: { files, replace: () => overwrite },
    warnings,
    done,
  });
  running = undefined;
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
    tellWarnings(result);
    return whole && (checked ?? []).every(isWhole) ? EXIT.done : EXIT.incomplete;
  }
  let whole = true;
  if (format === 'json') print(`${printJson(result)}\n`);
  else {
    whole = printText(asked, answers, opened.outputs);
    if (checked) tellChecks(checked);
    tellWarnings(result);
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
      name: 'secrets-file',
      value: 'cli.commands.run.options.secrets-file.value',
      help: 'cli.commands.run.options.secrets-file.help',
    },
    {
      name: 'secret-env',
      value: 'cli.commands.run.options.secret-env.value',
      help: 'cli.commands.run.options.secret-env.help',
      repeats: true,
    },
    { name: 'secrets-env', help: 'cli.commands.run.options.secrets-env.help' },
    { name: 'device-secrets', help: 'cli.commands.run.options.device-secrets.help' },
    {
      name: 'device-secret',
      value: 'cli.commands.run.options.device-secret.value',
      help: 'cli.commands.run.options.device-secret.help',
      repeats: true,
    },
    {
      name: 'device-password-env',
      value: 'cli.commands.run.options.device-password-env.value',
      help: 'cli.commands.run.options.device-password-env.help',
    },
    {
      name: 'password-env',
      value: 'cli.commands.run.options.password-env.value',
      help: 'cli.commands.run.options.password-env.help',
    },
    {
      name: 'show-secret',
      value: 'cli.commands.run.options.show-secret.value',
      help: 'cli.commands.run.options.show-secret.help',
      repeats: true,
    },
    {
      name: 'environment',
      value: 'cli.commands.run.options.environment.value',
      help: 'cli.commands.run.options.environment.help',
      repeats: true,
    },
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
    {
      line: 'run webhook.bitsmixer.bineye --secrets-file .env --checks',
      help: 'cli.commands.run.examples.secrets',
    },
    {
      line: 'run webhook.bitsmixer.bineye --secret-env API_KEY --out Signature --show-secret Signature',
      help: 'cli.commands.run.examples.showSecret',
    },
    {
      line: 'run orders.bitsmixer.bineye --environment Staging --secrets-env --checks',
      help: 'cli.commands.run.examples.environment',
    },
    {
      line: 'run webhook.bitsmixer.bineye --device-secrets --checks',
      help: 'cli.commands.run.examples.device',
    },
  ],
  notes: [
    'cli.commands.run.notes.saved',
    'cli.commands.run.notes.names',
    'cli.commands.run.notes.each',
    'cli.commands.run.notes.checks',
    'cli.commands.run.notes.patch',
    'cli.commands.run.notes.report',
    'cli.commands.run.notes.damaged',
    'cli.commands.run.notes.batch',
    'cli.commands.run.notes.write',
    'cli.commands.run.notes.save',
    'cli.commands.run.notes.secret',
    'cli.commands.run.notes.covered',
  ],
  exitCodes: ['done', 'incomplete', 'usage', 'unreadable', 'refused'],
  run,
};
