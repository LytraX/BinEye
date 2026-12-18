/**
 * A run of an open document, without printing: its inputs given, the outputs asked for worked out,
 * those asked into files written, and the result of section 4's shape. `run`, its batch and the
 * MCP server's `run_document` all run through here
 */
import type { DocumentOutput, OpenDocument } from '../document';
import { nameOf } from '../names';
import type { NamedNode, NotRun, RunOutput, RunResult } from '../output';
import { giveInputs, type Assignment, type InputValue } from './run-inputs';
import { asWritten, writeResult, type OutputFile } from './run-writes';

export type Answer = RunOutput | NotRun;

export const wasRun = (answer: Answer): answer is RunOutput => !('kind' in answer);

/** Whether an answer is whole: a value with no error, not stopped, and a Check that passed */
export const isWhole = (answer: Answer): boolean =>
  wasRun(answer) && !answer.error && !answer.stoppedAt && answer.check?.passed !== false;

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
}

export const NO_FILES: FilesFor = { files: new Map(), replace: () => false };

/**
 * Works out `outputs` on a document whose inputs are given, writing those asked into files as each
 * is answered, while the engine still has its sheet. `done` has each answer as it comes
 */
export async function runAnswers(
  opened: OpenDocument,
  outputs: readonly DocumentOutput[],
  { files, replace }: FilesFor = NO_FILES,
  done = new Map<DocumentOutput, Answer>()
): Promise<Map<DocumentOutput, Answer>> {
  await opened.run([...new Set(outputs)], async (output, answer) => {
    const file = files.get(output);
    const name = nameOf(output, opened.outputs).use;
    const write =
      file && wasRun(answer) && (await writeResult(opened, name, answer, file, replace(file)));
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
  /** Hears of each answer as it comes, for a caller that is stopped to say what was done */
  done?: Map<DocumentOutput, Answer>;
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
  done,
}: RunAsked): Promise<RunDone> {
  await giveInputs(values, opened);
  const start = Date.now();
  const answered = await runAnswers(opened, [...asked, ...(checks ?? [])], files, done);
  const answers = asked.map(output => answered.get(output) as Answer);
  const checked = checks?.map(output => answered.get(output) as Answer);
  return {
    answers,
    checked,
    result: resultOf(document, opened, set, answers, checked, Date.now() - start),
  };
}
