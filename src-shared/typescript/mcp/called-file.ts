/**
 * A document a call names by its file's path. A change of it is written over the file, through a
 * temporary file named once it is whole, and only over the revision the agent read
 */
import { detectFileKind, DETECT_BYTES } from '../format/common/detect';
import { parseManifest, serializeManifest, unreferencedEntries } from '../format/bitsmixer';
import type { EmbeddedSourceDoc, ManifestDoc } from '../format/bitsmixer/schema';
import { parseDocument, serializeDocument } from '../format/words';
import type { DocumentV2 } from '../format/words';
import { entryBytes, type StoredEntry, type ValueBytes } from '../headless/bitsmixer/embedded';
import { openedFile } from '../headless/commands/run-inputs';
import { engineCommand, EngineRefusal } from '../headless/host';
import { say } from '../headless/texts';
import { registerOpTexts } from '../tools/bitsmixer/ops';
import { baseName } from '../utils/path';
import type { CalledDocument } from './called';
import { finishWrite, startWrite, writeContainer, writeText } from './document-writes';
import { documentAt, fullPath } from './documents';
import { fileDigest, revisionOf, sameRevision } from './revision';
import { ToolRefusal } from './tool';

/** The most bytes of a Words document: its JSON is read whole */
const WORDS_MOST = 64 * 1024 * 1024;

let opening = 0;

/** A document read to be changed: its revision as read, and what it holds */
type Read =
  | {
      kind: 'bitsmixer';
      revision: string;
      manifest: ManifestDoc;
      /** Each sheet's object as the file has it, before the reader put its keys in order */
      sheetsRead: Map<string, unknown>;
      /** The document open in the engine, whose entries a write copies */
      doc: string;
      entries: string[];
      bytesOf: (ref: EmbeddedSourceDoc) => Promise<ValueBytes>;
      file: string;
      open: boolean;
    }
  | { kind: 'words'; revision: string; document: DocumentV2 };

/** Why a document can't be read to be changed: what describe_document says of it */
function unreadable(path: string): ToolRefusal {
  try {
    documentAt(path);
  } catch (error) {
    if (error instanceof ToolRefusal) return error;
    throw error;
  }
  return new ToolRefusal({
    key: 'mcp.edits.notDocument',
    text: say('mcp.edits.notDocument', { path }),
  });
}

/** The document at a full path, read for a change; refused when it isn't the revision given */
function readForEdit(path: string, revision: string): Read {
  const { file, size } = openedFile(path);
  let kept = false;
  try {
    const now = fileDigest(file);
    sameRevision(path, revision, now);
    const head = size
      ? new Uint8Array(bineyeHost.readFile(file, 0, DETECT_BYTES))
      : new Uint8Array();
    const kind = detectFileKind(head);
    if (kind === 'bitsmixer') {
      registerOpTexts();
      const doc = `edit-${++opening}`;
      let reply: Record<string, unknown>;
      try {
        reply = engineCommand({ cmd: 'docOpen', doc, file });
      } catch (error) {
        if (error instanceof EngineRefusal) throw unreadable(path);
        throw error;
      }
      const read = parseManifest(String(reply.manifest));
      if (!read.success) {
        engineCommand({ cmd: 'docClose', doc });
        throw unreadable(path);
      }
      const stored = (reply.entries ?? []) as StoredEntry[];
      const raw = JSON.parse(String(reply.manifest)) as { sheets: { id: string }[] };
      kept = true;
      return {
        kind: 'bitsmixer',
        revision: now,
        manifest: read.manifest,
        sheetsRead: new Map(raw.sheets.map(sheet => [sheet.id, sheet])),
        doc,
        entries: stored.map(({ name }) => name),
        bytesOf: ref =>
          entryBytes(
            ref,
            doc,
            stored.find(({ name }) => name === ref.entry)
          ),
        file,
        open: true,
      };
    }
    if (kind === 'unknown' || size > WORDS_MOST) throw unreadable(path);
    const text = new TextDecoder().decode(bineyeHost.readFile(file, 0, size));
    const parsed = parseDocument(text);
    if (!parsed.success) throw unreadable(path);
    return { kind: 'words', revision: now, document: parsed.document };
  } finally {
    if (!kept) bineyeHost.releaseFile(file);
  }
}

/** Lets go of what a read holds */
function close(read: Read): void {
  if (read.kind !== 'bitsmixer' || !read.open) return;
  read.open = false;
  try {
    engineCommand({ cmd: 'docClose', doc: read.doc });
  } finally {
    bineyeHost.releaseFile(read.file);
  }
}

/**
 * The manifest's text with each sheet the edits didn't touch as the file has it: the reader puts a
 * node's keys in its own order, and a sheet no edit touched is then written byte for byte as read
 */
function manifestText(read: Extract<Read, { kind: 'bitsmixer' }>, manifest: ManifestDoc): string {
  const text = serializeManifest(manifest);
  const untouched = new Set(
    manifest.sheets.filter(s => read.manifest.sheets.includes(s)).map(s => s.id)
  );
  if (!untouched.size) return text;
  const written = JSON.parse(text) as { sheets: { id: string }[] };
  written.sheets = written.sheets.map(sheet =>
    untouched.has(sheet.id) ? ((read.sheetsRead.get(sheet.id) as { id: string }) ?? sheet) : sheet
  );
  return JSON.stringify(written, null, 2);
}

/**
 * Writes the document changed over the one read: the file is checked again just before it is
 * replaced, and nothing is written when it changed meanwhile. Gives its new revision
 */
function writeOver(path: string, read: Read, next: ManifestDoc | DocumentV2): string {
  const text =
    read.kind === 'bitsmixer'
      ? manifestText(read, next as ManifestDoc)
      : serializeDocument(next as DocumentV2);
  // What is written must open again: a document BinEye can't read is never written
  const again = read.kind === 'bitsmixer' ? parseManifest(text) : parseDocument(text);
  if (!again.success)
    throw new ToolRefusal({
      key: 'mcp.edits.unreadable',
      text: say('mcp.edits.unreadable', { error: JSON.stringify(again.error) }),
    });
  const output = startWrite(path, true);
  let named = false;
  try {
    if (read.kind === 'bitsmixer') {
      writeContainer(output, path, text, {
        doc: read.doc,
        drop: unreferencedEntries(read.entries, next as ManifestDoc),
      });
    } else writeText(output, path, text);
    close(read);
    sameRevision(path, read.revision);
    finishWrite(output, path);
    named = true;
  } finally {
    if (!named) bineyeHost.dropOutput(output);
  }
  return revisionOf(path);
}

/** The document a path names, as its file has it */
export function calledFile(given: string): CalledDocument {
  const path = bineyeHost.absolutePath(fullPath(given));
  return {
    name: baseName(path),
    path,
    inWindow: () => ({}),
    note: bineyeHost.openInApp(path) ? { open: say('mcp.openInApp') } : {},
    revision: () => revisionOf(path),
    open: environments => documentAt(given, environments),
    async change(revision, edit) {
      // The folder's permission before the file is read
      bineyeHost.dropOutput(startWrite(path, true));
      const read = readForEdit(path, revision);
      try {
        const { next, value } = await edit(read);
        return { revision: next ? writeOver(path, read, next) : read.revision, value };
      } finally {
        close(read);
      }
    },
  };
}
