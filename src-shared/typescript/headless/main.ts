/**
 * The command-line program's script: our own formats, projection and evaluator, run by the program
 * (src-cli) in an engine with no page and no Intl. It calls `run` and prints what it gives.
 */
import './globals';
import { baseName } from '../utils/path';
import { detectFileKind, DETECT_BYTES } from '../format/common/detect';
import { DocumentError, printJson, type RunError, type RunResult } from './output';
import { runBitsMixer } from './run-bitsmixer';
import { runWords } from './run-words';

/** The most a Words document's file may hold */
const WORDS_MAX = 64 * 1024 * 1024;

async function runDocument(path: string): Promise<Pick<RunResult, 'outputs' | 'notRun'>> {
  const opened = bineyeHost.openFile(path);
  if ('error' in opened) throw new DocumentError({ key: `cli.file.${opened.error}` });
  const { file, size } = opened;
  const head = size ? new Uint8Array(bineyeHost.readFile(file, 0, DETECT_BYTES)) : new Uint8Array();
  const kind = detectFileKind(head);
  if (kind === 'bitsmixer') return runBitsMixer(file, path);
  if (kind === 'unknown' || size > WORDS_MAX)
    throw new DocumentError({ key: 'messages.document.load.notToolDocument' });
  const text = new TextDecoder().decode(bineyeHost.readFile(file, 0, size));
  return { outputs: runWords(text), notRun: [] };
}

/** The program's exit codes: every value is there, one isn't, the document can't be read */
const DONE = 0;
const INCOMPLETE = 1;
const UNREADABLE = 3;

/** Runs a document: what to print, and the program's exit code */
export async function run(document: string): Promise<{ text: string; exitCode: number }> {
  const start = Date.now();
  let error: RunError | undefined;
  let found: Pick<RunResult, 'outputs' | 'notRun'> = { outputs: [], notRun: [] };
  try {
    found = await runDocument(bineyeHost.absolutePath(document));
  } catch (caught) {
    if (!(caught instanceof DocumentError)) throw caught;
    ({ error } = caught);
  }
  const ok =
    !error &&
    !found.notRun.length &&
    found.outputs.every(output => !output.error && !output.stoppedAt);
  const result: RunResult = {
    version: 1,
    document: baseName(document),
    ok,
    ...found,
    ...(error ? { error } : {}),
    ms: Date.now() - start,
  };
  return {
    text: `${printJson(result)}\n`,
    exitCode: error ? UNREADABLE : ok ? DONE : INCOMPLETE,
  };
}
