/**
 * A document written by a tool: into a temporary file in its folder, named only once it is whole
 * (the host's createOutput, finishOutput), so a failure leaves the file as it was. The folders'
 * guard refuses a folder the user didn't allow for writing before anything is made
 */
import { fileError, fileKey } from '../headless/commands/run-writes';
import { engineCommand, type OutputFailure, type Refused } from '../headless/host';
import { say } from '../headless/texts';
import { noteWritten } from '../headless/written';
import { parentOf } from '../tools/bitsmixer/links/rules';
import { ToolRefusal } from './tool';

let writes = 0;

/** The files this server's agent made, by their keys: it may save over them with no question */
const made = new Set<string>();
export const noteMade = (path: string): void => void made.add(fileKey(path));
export const madeHere = (path: string): boolean => made.has(fileKey(path));

function refusal(failure: OutputFailure, path: string, refused: Refused = {}): ToolRefusal {
  const { key, text } = fileError(failure, path, refused);
  return new ToolRefusal({ key, text: text ?? key, values: { file: path } });
}

export const existsAlready = (path: string): ToolRefusal =>
  new ToolRefusal({
    key: 'mcp.tools.create_document.exists',
    text: say('mcp.tools.create_document.exists', { path }),
  });

/**
 * A file to write at `path`: refused for a folder the user didn't allow for writing, and, without
 * `replace`, for a file there already
 */
export function startWrite(path: string, replace: boolean): string {
  const made = bineyeHost.createOutput(path, replace);
  if ('error' in made) {
    const { error, ...refused } = made;
    if (error === 'exists') throw existsAlready(path);
    if (error === 'noFolder')
      throw new ToolRefusal({
        key: 'mcp.write.noFolder',
        text: say('mcp.write.noFolder', {
          file: path,
          folder: parentOf(path, bineyeHost.platform),
        }),
      });
    throw refusal(error, path, refused);
  }
  return made.output;
}

export function finishWrite(output: string, path: string): void {
  const done = bineyeHost.finishOutput(output);
  if ('error' in done) {
    const { error, ...refused } = done;
    throw refusal(error, path, refused);
  }
  noteWritten(path, true);
}

export function writeText(output: string, path: string, text: string): void {
  const failed = bineyeHost.writeOutput(output, text);
  if (failed) throw refusal(failed, path);
}

export function writeBytes(output: string, path: string, base64: string): void {
  const failed = bineyeHost.writeOutputBase64(output, base64);
  if (failed) throw refusal(failed, path);
}

/**
 * A BitsMixer document's container, written by the engine as the app's Save writes it: `from` the
 * document open in the engine, its entries copied and those of `drop` left out, or a new one
 */
export function writeContainer(
  output: string,
  path: string,
  manifest: string,
  from?: { doc: string; drop: readonly string[] }
): void {
  const scratch = bineyeHost.scratchFile();
  if ('error' in scratch) throw refusal('noSpace', path);
  const doc = `write-${++writes}`;
  try {
    if (from)
      engineCommand({
        cmd: 'docCompact',
        doc: from.doc,
        into: doc,
        file: scratch.file,
        manifest,
        ...(from.drop.length ? { drop: from.drop } : {}),
      });
    else {
      engineCommand({ cmd: 'docCreate', doc, file: scratch.file });
      engineCommand({ cmd: 'docSave', doc, manifest });
    }
    engineCommand({ cmd: 'docClose', doc });
    const failed = bineyeHost.writeOutputFile(output, scratch.file);
    if (failed) throw refusal(failed, path);
  } finally {
    bineyeHost.releaseFile(scratch.file);
  }
}
