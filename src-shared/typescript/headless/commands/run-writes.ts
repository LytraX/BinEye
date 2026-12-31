/**
 * `--out NAME=FILE`: which results go into files, what is refused before anything runs, and the
 * writing itself, while the engine still has the result's sheet
 */
import { parentOf } from '../../tools/bitsmixer/links/rules';
import type { DocumentOutput, OpenDocument } from '../document';
import { refusalKind, type Refused } from '../host';
import { nameOf, placesCalled, quotedName, type PlaceName } from '../names';
import type { RunError, RunOutput } from '../output';
import { baseName } from '../../utils/path';
import { say } from '../texts';
import { noteWritten } from '../written';
import type { Given } from './command';
import { Refusal, UsageError } from './usage-error';

/** A result's file: as it was given, and in full */
export interface OutputFile {
  given: string;
  path: string;
  /** It's a folder: the file in it is named after the result */
  folder?: true;
  /** Why the result can't go into it: said on the result, which isn't written */
  refused?: RunError;
}

export interface Asked {
  output: DocumentOutput;
  file?: OutputFile;
}

/** What a result written into a file says of it, in place of its value */
export interface Written {
  file: string;
  size: number;
}

/** Types whose results have no bytes of their own: `--format raw` refuses them too */
export const hasNoBytes = (type: string | undefined) =>
  type === 'number' || type === 'bool' || type?.startsWith('list<') === true;

function outputsCalled(text: string, by: PlaceName['by'], { outputs }: OpenDocument) {
  const named = placesCalled(text, outputs, by);
  return by === 'name' && !named.length ? placesCalled(text, outputs, 'id') : named;
}

/**
 * Every way to read `--out NAME[=FILE]`: a name may have `=` in it. Null where it names no output
 * with a file, so that the name alone is looked for
 */
export function outputAndFile(
  text: string,
  by: PlaceName['by'],
  opened: OpenDocument
): { output: DocumentOutput; file: string } | null {
  const readings: { output: DocumentOutput; file?: string }[] = outputsCalled(text, by, opened).map(
    output => ({ output })
  );
  for (let at = text.indexOf('='); at >= 0; at = text.indexOf('=', at + 1)) {
    const file = text.slice(at + 1);
    for (const output of outputsCalled(text.slice(0, at), by, opened))
      readings.push({ output, file });
  }
  if (!readings.some(({ file }) => file !== undefined)) return null;
  const option = by === 'id' ? '--out-id' : '--out';
  if (readings.length > 1)
    throw new UsageError(
      say('cli.names.ambiguous', { given: text }),
      readings.map(
        ({ output, file }) =>
          `  --out-id ${quotedName(output.ref)}${file === undefined ? '' : `=${quotedName(file)}`}`
      ),
      'cli.names.ambiguous'
    );
  const [{ output, file = '' }] = readings;
  if (!file)
    throw new UsageError(
      say('cli.write.noFile', { option, name: quotedName(nameOf(output, opened.outputs).use) }),
      [],
      'cli.write.noFile'
    );
  return { output, file };
}

/** A file as the file system tells files apart: through its links, and without case where it has none */
export function fileKey(path: string): string {
  const full = bineyeHost.realPath(path) ?? bineyeHost.absolutePath(path);
  const key = bineyeHost.platform === 'windows' ? full.replace(/\//g, '\\') : full;
  return bineyeHost.caselessAt(parentOf(full, bineyeHost.platform)) ? key.toLowerCase() : key;
}

const sameFile = (a: string, b: string) => fileKey(a) === fileKey(b);

/** A file the run reads, and what it is to the run, in words */
export interface ReadFile {
  path: string;
  what: string;
}

/** The files a run reads: the document, and those of `--in NAME=@FILE`, `--inputs` and `--secrets-file` */
export function filesRead(
  document: string,
  set: readonly { name: string; wanted: object }[],
  given: Given
): ReadFile[] {
  return [
    { path: document, what: say('cli.write.read.document') },
    ...set.flatMap(({ name, wanted }) =>
      'path' in wanted && typeof wanted.path === 'string'
        ? [{ path: wanted.path, what: say('cli.write.read.input', { name }) }]
        : []
    ),
    ...given.values('inputs').map(path => ({ path, what: say('cli.write.read.inputs') })),
    ...given
      .values('secrets-file')
      .map(path => ({ path, what: say('cli.write.read.secretsFile') })),
  ];
}

/** The files a run reads, by their `fileKey`: what each is to the run */
export const readKeys = (read: readonly ReadFile[]) =>
  new Map(read.map(file => [fileKey(file.path), file.what]));

/** Refuses a result's file that the run reads too: it would be replaced while, or before, it's read */
export function refuseReadFiles(files: Iterable<OutputFile>, reads: Map<string, string>): void {
  for (const { given, path } of files) {
    const what = reads.get(fileKey(path));
    if (what !== undefined)
      throw new UsageError(
        say('cli.write.readToo', { file: given, what }),
        [],
        'cli.write.readToo'
      );
  }
}

/**
 * The files the results go into, each told whether it may be written before anything is read or
 * run. Throws a `UsageError`, or a `Refusal` for what only an option allows
 */
export function checkedFiles(
  asked: readonly { output: DocumentOutput; file: string }[],
  given: Given,
  all: readonly DocumentOutput[]
): Map<DocumentOutput, OutputFile> {
  const files = new Map<DocumentOutput, OutputFile>();
  for (const { output, file } of asked) {
    const name = nameOf(output, all).use;
    const path = bineyeHost.absolutePath(file);
    const known = files.get(output);
    if (known && !sameFile(known.path, path))
      throw new UsageError(say('cli.write.twice', { name }), [], 'cli.write.twice');
    const taken = [...files].find(
      ([other, { path: used }]) => other !== output && sameFile(used, path)
    );
    if (taken) throw new UsageError(say('cli.write.sameFile', { file }), [], 'cli.write.sameFile');
    if (hasNoBytes(output.type))
      throw new UsageError(
        say('cli.write.type', { name, type: output.type }),
        [],
        'cli.write.type'
      );
    files.set(output, { given: file, path });
  }
  if (!files.size) return files;
  if (!given.has('allow-writes'))
    throw new Refusal(
      say('cli.write.notAllowed', { file: [...files.values()][0].given }),
      'cli.write.notAllowed'
    );
  for (const { given: file, path } of files.values()) {
    if (reservedName(file))
      throw new Refusal(say('cli.write.badName', { name: baseName(file) }), 'cli.write.badName');
    const kind = bineyeHost.fileKind(path);
    if (kind === 'folder')
      throw new Refusal(say('cli.write.isFolder', { file }), 'cli.write.isFolder');
    if (kind !== null && !given.has('overwrite'))
      throw new Refusal(say('cli.write.exists', { file }), 'cli.write.exists');
    const folder = parentOf(path, bineyeHost.platform);
    if (bineyeHost.fileKind(folder) !== 'folder')
      throw new Refusal(say('cli.write.noFolder', { file, folder }), 'cli.write.noFolder');
  }
  return files;
}

/**
 * Why a file can't be written, as a result's error; `refused`, what the folders' check said. The
 * folder named is the given path's: nothing of where it leads is told
 */
export function fileError(given: string, file: string, refused: Refused = {}): RunError {
  const [failure, code] = given.split(':');
  // A file or folder that changed since the run began: the run did start
  const changed = failure === 'exists' || failure === 'noFolder' || failure === 'isFolder';
  const key = `cli.write.${failure}${changed ? 'Now' : refusalKind(failure, refused)}`;
  const { platform } = bineyeHost;
  const folder = refused.allowed ?? parentOf(bineyeHost.absolutePath(file), platform);
  const values = {
    file,
    folder,
    name: baseName(file),
    ...(code !== undefined ? { code } : {}),
    ...(refused.drive ? { drive: refused.drive } : {}),
  };
  return { key, values: { file }, text: say(key as 'cli.write.denied', values) };
}

/**
 * Whether Windows can't have a file of this name (folders.h's reservedName). Given as typed: making a
 * path whole drops a trailing dot or space
 */
export function reservedName(path: string): boolean {
  if (bineyeHost.platform !== 'windows') return false;
  // `C:name` is a name on drive C, in the folder the program is in there
  const name = baseName(path.replace(/^[a-z]:(?![\\/])/i, ''));
  if (/[. ]$/.test(name) || name.includes(':')) return true;
  return /^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9]|LPT[1-9]) *$/i.test(name.split('.')[0]);
}

/**
 * Writes a result into its file, while `run` answers it: what `--format raw` gives for it, or the
 * text of an answer that has no bytes (a Check, a Diff). Nothing of a result that has an error, or
 * that a secret covers
 */
export async function writeResult(
  opened: OpenDocument,
  name: string,
  answer: RunOutput,
  { given, path }: OutputFile,
  replace: boolean
): Promise<{ written: Written } | { error: RunError } | null> {
  if (answer.error || answer.covered) return null;
  const created = bineyeHost.createOutput(path, replace);
  if ('error' in created) return { error: fileError(created.error, given, created) };
  const { output } = created;
  let problem: RunError | null;
  // A Report's page as the app saves it: HTML for a file named so, else Markdown
  const html = answer.page !== undefined && /\.html?$/i.test(path);
  const text = html ? answer.page : answer.shown;
  const write = (piece: string) => bineyeHost.writeOutput(output, piece);
  if (answer.whole && !html) {
    const failure = await answer.whole(write);
    problem = failure ? fileError(failure, given) : null;
  } else if (text !== undefined) {
    const failure = write(text);
    problem = failure ? fileError(failure, given) : null;
  } else problem = opened.writeRaw(name, answer, { output, file: given });
  if (problem) {
    bineyeHost.dropOutput(output);
    return { error: problem };
  }
  const done = bineyeHost.finishOutput(output);
  if ('error' in done) return { error: fileError(done.error, given, done) };
  noteWritten(path);
  return { written: { file: path, size: done.size } };
}

/** A result written into a file: what JSON says of it, without the value that is in the file */
export function asWritten(answer: RunOutput, written: Written): RunOutput {
  const {
    hex: _hex,
    text: _text,
    record: _record,
    items: _items,
    summary: _summary,
    cut: _cut,
    diff,
    entropy,
    report: _report,
    whole: _whole,
    ...rest
  } = answer;
  void [_hex, _text, _record, _items, _summary, _cut, _report, _whole];
  let shownDiff = diff;
  if (diff?.mode === 'lines') {
    const { patch: _patch, cut: _diffCut, ...facts } = diff;
    void [_patch, _diffCut];
    shownDiff = facts as typeof diff;
  }
  const shownEntropy =
    entropy &&
    (entropy.mode === 'entropy'
      ? { mode: entropy.mode, bitsPerByte: entropy.bitsPerByte, blockSize: entropy.blockSize }
      : { mode: entropy.mode });
  return {
    ...rest,
    ...(shownDiff ? { diff: shownDiff } : {}),
    ...(shownEntropy ? { entropy: shownEntropy as typeof entropy } : {}),
    written,
  };
}
