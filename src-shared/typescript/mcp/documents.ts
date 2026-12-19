/**
 * The documents a server keeps open between calls, as a batch keeps its one: one engine, and what
 * doesn't depend on the inputs worked out once. A document whose file changed is opened again, and
 * the oldest is let go past a few
 */
import { fileKey } from '../headless/commands/run-writes';
import { openDocument, type OpenDocument } from '../headless/document';
import { withDocumentText } from '../headless/document-error';
import { isHostFailure } from '../headless/host';
import { DocumentError } from '../headless/output';
import { say } from '../headless/texts';
import { baseName } from '../utils/path';
import type { CalledDocument } from './called';
import { revisionOf } from './revision';
import { ToolRefusal } from './tool';

/** Each holds its sheets, its engine's copy and its file */
const MOST_OPEN = 4;

interface Kept {
  key: string;
  stamp: string | null;
  opened: OpenDocument;
}

const kept: Kept[] = [];
let opening = 0;

/** Why a document can't be read, as a tool's error */
function refusal(error: DocumentError, path: string): ToolRefusal {
  const said = withDocumentText(error.error);
  // A file's own errors have its path in them
  const text = said.key.startsWith('cli.file.') ? said.text : `“${path}”: ${said.text}`;
  return new ToolRefusal({ key: said.key, text, ...(said.values ? { values: said.values } : {}) });
}

/**
 * A path an agent gave, which must be whole: a relative one would be taken from the folder its
 * client started the server in, which the agent doesn't know. Throws a `ToolRefusal`
 */
export function fullPath(path: string): string {
  const whole =
    bineyeHost.platform === 'windows'
      ? /^([A-Za-z]:[\\/]|[\\/]{2})/.test(path)
      : path.startsWith('/');
  if (!whole)
    throw new ToolRefusal({ key: 'mcp.path.relative', text: say('mcp.path.relative', { path }) });
  return path;
}

/**
 * The document kept under a key, with its own values, or the one `open` gives for the engine's id:
 * a new one where its stamp changed. Throws a `ToolRefusal` that names it `called`, for one that
 * can't be read
 */
export function keptDocument(
  key: string,
  stamp: string | null,
  called: string,
  open: (engineId: string) => OpenDocument
): OpenDocument {
  const at = kept.findIndex(one => one.key === key);
  if (at >= 0) {
    const [one] = kept.splice(at, 1);
    // The stamp only spares opening one that changed: an edit can keep its time and size
    let same = false;
    if (stamp !== null && one.stamp === stamp) {
      try {
        same = one.opened.reopen();
      } catch (error) {
        one.opened.close();
        if (error instanceof DocumentError) throw refusal(error, called);
        throw error;
      }
    } else one.opened.close();
    if (same) {
      one.opened.reset();
      kept.push(one);
      return one.opened;
    }
  }
  let opened: OpenDocument;
  try {
    opened = open(`mcp-${++opening}`);
  } catch (error) {
    if (error instanceof DocumentError) throw refusal(error, called);
    throw error;
  }
  kept.push({ key, stamp, opened });
  while (kept.length > MOST_OPEN) kept.shift()?.opened.close();
  return opened;
}

/**
 * The document at a path, with its own values: the one an earlier call opened, unless its file
 * changed since. Throws a `ToolRefusal` for one that can't be read
 */
export function documentAt(path: string): OpenDocument {
  const full = bineyeHost.absolutePath(fullPath(path));
  return keptDocument(fileKey(full), bineyeHost.fileStamp(full), path, id =>
    openDocument(full, id)
  );
}

/** The document a path names, as its file has it */
export function calledFile(given: string): CalledDocument {
  const path = bineyeHost.absolutePath(fullPath(given));
  return {
    name: baseName(path),
    path,
    note: bineyeHost.openInApp(path) ? { open: say('mcp.openInApp') } : {},
    revision: () => revisionOf(path),
    open: () => documentAt(given),
  };
}

/**
 * Lets go of the files each one holds, at the end of a call: their folders are the user's again.
 * One that can't be let go of is closed and opened anew at its next call, and the others still let
 * go of theirs
 */
export function releaseDocuments(): void {
  for (const one of [...kept]) {
    try {
      one.opened.release();
    } catch (error) {
      if (!isHostFailure(error)) throw error;
      kept.splice(kept.indexOf(one), 1);
      closeQuietly(one.opened);
    }
  }
}

/** Closes it; a failure of the engine's or the host's leaves nothing more to be done */
function closeQuietly(opened: OpenDocument): void {
  try {
    opened.close();
  } catch (error) {
    if (!isHostFailure(error)) throw error;
  }
}

/** Lets go of every one: a call stopped while it computed may have left one half given */
export function forgetDocuments(): void {
  for (const { opened } of kept.splice(0)) closeQuietly(opened);
}

/** How many are open, for a test */
export const openCount = (): number => kept.length;
