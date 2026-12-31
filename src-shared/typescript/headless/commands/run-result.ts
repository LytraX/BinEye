/**
 * A run of an open document, without printing: its inputs given, the outputs asked for worked out,
 * those asked into files written, and the result of section 4's shape. `run`, its batch and the
 * MCP server's `run_document` all run through here
 */
import type { DocumentOutput, OpenDocument } from '../document';
import { nameOf } from '../names';
import type { NamedNode, NotRun, RunError, RunOutput, RunResult, ValueWarning } from '../output';
import { damageWarnings, pictureNameWarnings, warned } from '../warnings';
import { giveInputs, type Assignment, type InputValue } from './run-inputs';
import { asWritten, writeResult, type OutputFile } from './run-writes';

export type Answer = RunOutput | NotRun;

export const wasRun = (answer: Answer): answer is RunOutput => !('kind' in answer);

/** Whether an answer is whole: a value that is given, with no error, not stopped, and a Check that passed */
export const isWhole = (answer: Answer): boolean =>
  wasRun(answer) &&
  !answer.error &&
  !answer.covered &&
  !answer.stoppedAt &&
  answer.check?.passed !== false;

export const placeOf = ({ sheet, sheetId, name, id }: NamedNode): NamedNode => ({
  sheet,
  sheetId,
  ...(name === undefined ? {} : { name }),
  id,
});

/** A result as JSON has it: the text the text form prints isn't one of its fields */
function asJson(answer: RunOutput): RunOutput {
  const {
    shown: _shown,
    note: _note,
    page: _page,
    inPage: _inPage,
    whole: _whole,
    source: _source,
    formats: _formats,
    ...rest
  } = answer;
  void [_shown, _note, _page, _inPage, _whole, _source, _formats];
  return rest;
}

/** What of an answer only a page draws: one each in the result's `notRun`, on the answer's node */
const inPageOf = (answer: RunOutput): NotRun[] =>
  (answer.inPage ?? []).map(text => ({ ...placeOf(answer), kind: `monitor.${answer.type}`, text }));

export function resultOf(
  document: string,
  { inputs }: OpenDocument,
  set: readonly Pick<Assignment, 'input'>[],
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

/** Where results go into files, and which of those files may be replaced */
export interface FilesFor {
  files: ReadonlyMap<DocumentOutput, OutputFile>;
  replace: (file: OutputFile) => boolean;
  /**
   * The file in a folder that a result goes into, named once its value is known; an error for one
   * that can't be
   */
  named?: (output: DocumentOutput, answer: RunOutput, folder: OutputFile) => OutputFile | RunError;
}

/** Hears of an answer while the engine still has its value: `readWindow` reads it */
export type Heard = (output: DocumentOutput, answer: Answer) => void | Promise<void>;

export const NO_FILES: FilesFor = { files: new Map(), replace: () => false };

/**
 * Works out `outputs` on a document whose inputs are given, writing those asked into files as each
 * is answered, while the engine still has its sheet. `done` has each answer as it comes
 */
export async function runAnswers(
  opened: OpenDocument,
  outputs: readonly DocumentOutput[],
  { files, replace, named }: FilesFor = NO_FILES,
  done = new Map<DocumentOutput, Answer>(),
  heard?: Heard
): Promise<Map<DocumentOutput, Answer>> {
  await opened.run([...new Set(outputs)], async (output, answer) => {
    // Before the file is written: writing reads the value through windows of its own
    await heard?.(output, answer);
    const given = files.get(output);
    const file =
      given?.refused ??
      (given?.folder && named && wasRun(answer) && !answer.error
        ? named(output, answer, given)
        : given);
    const name = nameOf(output, opened.outputs).use;
    const write =
      file &&
      wasRun(answer) &&
      ('key' in file
        ? { error: file }
        : await writeResult(opened, name, answer, file, replace(file)));
    done.set(
      output,
      !write || !wasRun(answer)
        ? answer
        : 'written' in write
          ? asWritten(answer, write.written)
          : { ...answer, error: write.error }
    );
  });
  return done;
}

export interface RunAsked {
  /** What the result calls the document */
  document: string;
  opened: OpenDocument;
  /** The inputs' values, opened; `set` says which inputs the result lists as set */
  values: readonly InputValue[];
  set: readonly Pick<Assignment, 'input'>[];
  asked: readonly DocumentOutput[];
  /** The Checks to run besides, when they're asked for */
  checks?: readonly DocumentOutput[];
  files?: FilesFor;
  /** What there is to say already, of what the document was given */
  warnings?: readonly ValueWarning[];
  /** Hears of each answer as it comes, for a caller that is stopped to say what was done */
  done?: Map<DocumentOutput, Answer>;
  heard?: Heard;
}

export interface RunDone {
  answers: Answer[];
  checked?: Answer[];
  result: RunResult;
}

/**
 * Gives the inputs and runs: the answers in the order asked, and the result. A value an input
 * won't take throws a `ValueRefusal` before anything runs
 */
export async function runResult({
  document,
  opened,
  values,
  set,
  asked,
  checks,
  files,
  warnings = [],
  done,
  heard,
}: RunAsked): Promise<RunDone> {
  await giveInputs(values, opened);
  const start = Date.now();
  const answered = await runAnswers(opened, [...asked, ...(checks ?? [])], files, done, heard);
  const answers = asked.map(output => answered.get(output) as Answer);
  const checked = checks?.map(output => answered.get(output) as Answer);
  return {
    answers,
    checked,
    result: {
      ...resultOf(document, opened, set, answers, checked, Date.now() - start),
      ...warned([
        ...warnings,
        ...damageWarnings(opened.damaged([...asked, ...(checks ?? [])])),
        ...opened.lacks(),
        ...pictureNameWarnings(answers.filter(wasRun)),
      ]),
    },
  };
}
