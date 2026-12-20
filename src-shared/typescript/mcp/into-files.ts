/**
 * The files a call's results are asked into (`into` of `run_document`, `file` of `export_sheet`): a
 * folder gets a name from the result, and a file this server didn't make is never replaced
 */
import { fileKey, reservedName, type OutputFile } from '../headless/commands/run-writes';
import { say } from '../headless/texts';
import { join } from '../tools/bitsmixer/links/rules';
import { safeBaseName } from '../tools/bitsmixer/save-name';
import { baseName } from '../utils/path';
import { ToolRefusal } from './tool';

/** The files this server wrote in this session: only those may be replaced without the user */
const made = new Set<string>();
export const resultMade = (path: string): void => void made.add(fileKey(path));
export const mayReplace = (path: string): boolean => made.has(fileKey(path));

/**
 * A file there already that isn't this server's is told as `refused`, so that a call's other
 * results still come; a name the system has no file of ends the call
 */
export function askedFile(given: string, path: string): OutputFile {
  const kind = bineyeHost.fileKind(path);
  if (kind === 'folder') return { given, path, folder: true };
  if (reservedName(given))
    throw new ToolRefusal({
      key: 'cli.write.badName',
      text: say('cli.write.badName', { name: baseName(given) }),
    });
  if (kind === null || mayReplace(path)) return { given, path };
  const refused = { key: 'mcp.write.exists', text: say('mcp.write.exists', { file: given }) };
  return { given, path, refused };
}

/**
 * A file in a folder, named after its result. A name in `taken`, which gets this one, and a file this
 * server didn't make are passed over for the next; one the system keeps for a device is given an
 * underscore
 */
export function namedFile(
  folder: string,
  name: string,
  extension: string,
  taken = new Set<string>(),
  read: ReadonlySet<string> = new Set()
): OutputFile {
  const named = safeBaseName(name);
  const base = reservedName(`${named}${extension}`) ? `${named}_` : named;
  const free = (key: string, path: string) =>
    !taken.has(key) && !read.has(key) && (made.has(key) || bineyeHost.fileKind(path) === null);
  let path = '';
  for (let n = 1; !path || !free(fileKey(path), path); n++)
    path = join(folder, `${base}${n > 1 ? `-${n}` : ''}${extension}`, bineyeHost.platform);
  taken.add(fileKey(path));
  return { given: path, path };
}
