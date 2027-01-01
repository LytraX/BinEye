/**
 * `run --each PATTERN --in-each NAME`: the document run once for each file a pattern matches, in one
 * engine, so what doesn't depend on the file is worked out once. A line for each file, then the
 * counts
 */
import type { DocumentInput, DocumentOutput, OpenDocument } from '../document';
import { filesMatching, isDriveRelative, nameAndExtension } from '../glob';
import { nameOf } from '../names';
import { printJson, type RunResult } from '../output';
import { notesOn, valueText } from '../output-text';
import { print, tell } from '../print';
import { listWords, say } from '../texts';
import { tellWarnings } from '../warnings';
import type { Given } from './command';
import { EXIT } from './exit-codes';
import { askedOutputs, secondsIn } from './run';
import { assignments, giveInputs, inputCalled, openedFile, openValues } from './run-inputs';
import { runResult, wasRun, type Answer } from './run-result';
import { giveSecrets, secretsAsked } from './run-secrets';
import {
  checkedFiles,
  fileKey,
  filesRead,
  readKeys,
  refuseReadFiles,
  type OutputFile,
} from './run-writes';
import { UsageError, ValueRefusal } from './usage-error';

const OUT_OF_TIME = 'cli.output.outOfTime';
/** The most characters of a value the text form's line shows */
const SHOWN = 60;

interface Counts {
  files: number;
  ok: number;
  failed: number;
}

/** The batch under way, for a time-out to say which file it stopped in */
let under: { file: string; json: boolean; counts: Counts; start: number } | undefined;

const countsOf = ({ files, ok, failed }: Counts, ms: number) => ({
  version: 1,
  files,
  ok,
  failed,
  left: files - ok - failed,
  ms,
});

function countsLine(counts: Counts, json: boolean, ms: number): string {
  const all = countsOf(counts, ms);
  return json ? `${oneLine(all)}\n` : `${say('cli.batch.counts', { ...all, count: all.files })}\n`;
}

/** JSON on one line: the text form's lines have none inside a string */
const oneLine = (value: unknown) => printJson(value).replace(/\n */g, '');

/**
 * What a batch that `--max-time` stopped while the script computed prints: the file it was in, and
 * the counts. Null when no batch is under way
 */
export function stoppedBatch(): string | null {
  if (!under) return null;
  const { file, json, counts, start } = under;
  const text = say(OUT_OF_TIME);
  const failed = { ...counts, failed: counts.failed + 1 };
  return (
    (json
      ? `${oneLine({ file, ok: false, error: { key: OUT_OF_TIME, text } })}\n`
      : `${say('cli.batch.line', { file, results: text })}\n`) +
    countsLine(failed, json, Date.now() - start)
  );
}

/** A result in a few words, for the text form's line of its file */
function shortly(name: string, answer: Answer): string {
  if (!wasRun(answer)) return say('cli.batch.failed', { name, text: answer.text });
  if (answer.written) return say('cli.batch.written', { name, file: answer.written.file });
  if (answer.covered) {
    const names = listWords(answer.covered);
    return say('cli.batch.failed', {
      name,
      text: say('tools.bitsmixer.covered.madeWith', { names }),
    });
  }
  const why = answer.error?.text ?? answer.error?.key ?? answer.stoppedAt?.text;
  if (why) return say('cli.batch.failed', { name, text: why });
  if (answer.check)
    return say('cli.batch.value', {
      name,
      value: say(answer.check.passed ? 'cli.batch.passed' : 'cli.batch.notPassed'),
    });
  const value = (valueText(answer) ?? '').split(/\r\n|[\r\n]/)[0];
  return say('cli.batch.value', {
    name,
    value: value.length > SHOWN ? `${value.slice(0, SHOWN)}…` : value,
  });
}

/** Each result's file for one input file, its `{name}` and `{ext}` put in */
function filesFor(
  templates: readonly { output: DocumentOutput; file: string }[],
  path: string
): { output: DocumentOutput; file: string }[] {
  const { name, ext } = nameAndExtension(path);
  return templates.map(({ output, file }) => ({
    output,
    file: file.split('{name}').join(name).split('{ext}').join(ext),
  }));
}

export async function runBatch(
  given: Given,
  opened: OpenDocument,
  format: string
): Promise<number> {
  const [pattern] = given.values('each');
  const [inputName] = given.values('in-each');
  if (pattern === undefined || inputName === undefined) {
    const key = pattern === undefined ? 'cli.batch.needsEach' : 'cli.batch.needsInEach';
    throw new UsageError(say(key), [], key);
  }
  if (format === 'raw') throw new UsageError(say('cli.batch.raw'), [], 'cli.batch.raw');
  if (pattern === '-') throw new UsageError(say('cli.batch.stdin'), [], 'cli.batch.stdin');
  const json = format === 'json';
  const input: DocumentInput = inputCalled(inputName, opened);
  const { asked, files: templates } = askedOutputs(given, opened);
  for (const { output, file } of templates)
    if (!file.includes('{name}'))
      throw new UsageError(
        say('cli.batch.oneFile', { name: nameOf(output, opened.outputs).use, file }),
        [],
        'cli.batch.oneFile'
      );
  const checks = given.has('checks') ? opened.outputs.filter(({ isCheck }) => isCheck) : undefined;
  const secrets = secretsAsked(given, opened, asked);
  const set = assignments(given, opened);
  const eachName = nameOf(input, opened.inputs).use;
  if (set.some(one => one.input === input))
    throw new UsageError(say('cli.names.setTwice', { name: eachName }), [], 'cli.names.setTwice');
  if (isDriveRelative(pattern, bineyeHost.platform))
    throw new UsageError(
      say('cli.batch.driveRelative', { pattern, drive: pattern.slice(0, 2) }),
      [],
      'cli.batch.driveRelative'
    );
  const paths = filesMatching(pattern, bineyeHost.platform);
  if (!paths.length) throw new UsageError(say('cli.batch.none', { pattern }), [], 'cli.batch.none');
  // Every file each result would be written into, told before anything runs
  const into = new Map<string, Map<DocumentOutput, OutputFile>>();
  const taken = new Map<string, string>();
  for (const path of paths) {
    const files = checkedFiles(filesFor(templates, path), given, opened.outputs);
    for (const { path: file, given: shown } of files.values()) {
      const key = fileKey(file);
      const other = taken.get(key);
      if (other !== undefined)
        throw new UsageError(
          say('cli.batch.sameFile', { file: shown, a: other, b: path }),
          [],
          'cli.batch.sameFile'
        );
      taken.set(key, path);
    }
    into.set(path, files);
  }
  if (templates.length) {
    const reads = readKeys([
      ...filesRead(given.arguments.document, set, given),
      ...paths.map(path => ({ path, what: say('cli.write.read.each') })),
    ]);
    for (const files of into.values()) refuseReadFiles(files.values(), reads);
  }
  const seconds = secondsIn(given);
  const warnings = await giveSecrets(secrets, opened, [...asked, ...(checks ?? [])]);
  await giveInputs(openValues(set), opened);
  if (seconds !== undefined) bineyeHost.setDeadline(seconds);
  const replace = given.has('overwrite');
  const stop = given.has('stop');
  const counts: Counts = { files: paths.length, ok: 0, failed: 0 };
  const start = Date.now();
  const told = new Set<string>();
  for (const path of paths) {
    under = { file: path, json, counts, start };
    let result: RunResult | { ok: false; error: { key: string; text: string } };
    let file: string | undefined;
    let shown: string[] = [];
    let coveredNotes: string[] = [];
    try {
      const opening = openedFile(path, true);
      file = opening.file;
      const ran = await runResult({
        document: path,
        opened,
        values: [{ input, name: eachName, value: { ...opening, called: path } }],
        set: [...set, { input }],
        asked,
        checks,
        files: { files: into.get(path) ?? new Map(), replace: () => replace },
        warnings,
      });
      const answers = [...ran.answers, ...(ran.checked ?? [])];
      const outputs = [...asked, ...(checks ?? [])];
      const named = new Map<DocumentOutput, Answer>();
      outputs.forEach((output, i) => named.set(output, answers[i]));
      shown = [...named].map(([output, answer]) =>
        shortly(nameOf(output, opened.outputs).use, answer)
      );
      coveredNotes = [...named].flatMap(([output, answer]) =>
        wasRun(answer) && answer.covered
          ? notesOn(nameOf(output, opened.outputs).use, { ...answer, written: undefined }, '')
          : []
      );
      result = ran.result;
    } catch (error) {
      // Anything else isn't this file's own: the command stops
      if (!(error instanceof ValueRefusal)) throw error;
      result = { ok: false, error: { key: error.key, text: error.message } };
      shown = [error.message];
    } finally {
      if (file !== undefined) bineyeHost.releaseFile(file);
    }
    if (result.ok) counts.ok += 1;
    else counts.failed += 1;
    under = undefined;
    if (json) {
      // The file in place of the document's name, which every line would repeat
      const { document: _document, ...rest } = { document: '', ...result };
      void _document;
      print(`${oneLine({ file: path, ...rest })}\n`);
    } else {
      print(`${say('cli.batch.line', { file: path, results: shown.join('; ') })}\n`);
      if ('warnings' in result) tellWarnings(result, told);
      for (const line of coveredNotes.filter(one => !told.has(one))) {
        tell(line);
        told.add(line);
      }
    }
    const outOfTime =
      'outputs' in result &&
      [...result.outputs, ...(result.checks ?? [])].some(
        answer => wasRun(answer) && answer.error?.key === OUT_OF_TIME
      );
    if (outOfTime || (stop && !result.ok)) break;
  }
  print(countsLine(counts, json, Date.now() - start));
  return counts.ok === counts.files ? EXIT.done : EXIT.incomplete;
}
