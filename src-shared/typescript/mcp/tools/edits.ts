/**
 * The tools that write a document: `create_document`, `edit_document`, `arrange_sheet` and
 * `save_chain`. Each writes only in a folder the user allowed for writing, through a temporary file
 * named once it is whole; the three that change a document are given the revision the agent read,
 * and write nothing when the file changed since
 */
import { detectFileKind, DETECT_BYTES } from '../../format/common/detect';
import {
  createManifest,
  parseManifest,
  serializeManifest,
  unreferencedEntries,
} from '../../format/bitsmixer';
import type { ManifestDoc } from '../../format/bitsmixer/schema';
import { createEmptyDocument, parseDocument, serializeDocument } from '../../format/words';
import type { DocumentV2 } from '../../format/words';
import { engineCommand, EngineRefusal } from '../../headless/host';
import { say } from '../../headless/texts';
import { arrangedAmong, arrangedPlaces } from '../../tools/bitsmixer/edit/arrange';
import * as edits from '../../tools/bitsmixer/edit/document-edits';
import { registerOpTexts } from '../../tools/bitsmixer/ops';
import { givenName } from '../../tools/bitsmixer/projection/node-names';
import type { BmUiNode } from '../../tools/bitsmixer/projection/sheet';
import { fromDocument, toDocument } from '../../tools/words/edit/sheets';
import { sameName } from '../../utils/names';
import { baseName } from '../../utils/path';
import type { JsonSchema } from '../arguments';
import { applyBmEdits, BM_EDITS, EditsRefused, runErrors, sheetErrors } from '../bitsmixer-edits';
import { saveChain } from '../chain-save';
import { documentAt, fullPath } from '../documents';
import { Room, sizeInReply } from '../replies';
import { finishWrite, startWrite, writeContainer, writeText } from '../document-writes';
import { openedFile } from '../../headless/commands/run-inputs';
import { fileDigest, revisionOf, sameRevision } from '../revision';
import { ToolRefusal, type McpTool } from '../tool';
import { DOCUMENT } from './documents';
import { applyWordsEdits, WORDS_EDITS } from '../words-edits';

/** The most bytes of a Words document: its JSON is read whole */
const WORDS_MOST = 64 * 1024 * 1024;

let opening = 0;

const OPEN = { type: 'object' } as const;

const REVISION = (): JsonSchema => ({ type: 'string', description: say('mcp.arguments.revision') });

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
      const entries = ((reply.entries ?? []) as { name: string }[]).map(e => e.name);
      const raw = JSON.parse(String(reply.manifest)) as { sheets: { id: string }[] };
      kept = true;
      return {
        kind: 'bitsmixer',
        revision: now,
        manifest: read.manifest,
        sheetsRead: new Map(raw.sheets.map(sheet => [sheet.id, sheet])),
        doc,
        entries,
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

const EDIT_ITEM: JsonSchema = {
  type: 'object',
  properties: { do: { type: 'string', enum: [...new Set([...BM_EDITS, ...WORDS_EDITS])] } },
  required: ['do'],
};

/** The words for a refused edit, its place in the list first */
function refusedEdit(error: EditsRefused): ToolRefusal {
  return new ToolRefusal({
    key: 'mcp.edits.refused',
    text: say('mcp.edits.refused', {
      index: error.at,
      edit: error.what,
      // The canvas's hints end without a stop
      why: /[.!?]$/.test(error.why) ? error.why : `${error.why}.`,
    }),
    values: { index: String(error.at) },
  });
}

/** The ids an edit's reply gives, by what each edit added, as room allows */
const idsIn = (room: Room, list: string, ids: Record<string, string> | undefined) =>
  ids && Object.keys(ids).length
    ? {
        [list]: Object.fromEntries(
          room.fill(
            list,
            Object.entries(ids),
            ([, id]) => ({ ref: id }),
            // `"as":"id",`
            ([as, id]) => sizeInReply(as) + sizeInReply(id) + 2
          )
        ),
      }
    : {};

const listIn = <T extends object>(
  room: Room,
  list: string,
  items: readonly T[],
  ref: (item: T) => string
) => (items.length ? { [list]: room.fill(list, items, item => ({ ref: ref(item) })) } : {});

export const createDocumentTool: McpTool = {
  name: 'create_document',
  title: 'mcp.tools.create_document.title',
  description: 'mcp.tools.create_document.description',
  readOnly: false,
  destructive: false,
  inputSchema: () => ({
    type: 'object',
    properties: {
      document: {
        type: 'string',
        description: say('mcp.tools.create_document.document'),
      },
      sheet: { type: 'string', description: say('mcp.tools.create_document.sheet') },
    },
    required: ['document'],
    additionalProperties: false,
  }),
  outputSchema: () => ({
    type: 'object',
    properties: {
      document: { type: 'string' },
      tool: { type: 'string' },
      revision: { type: 'string' },
      sheet: { type: 'string' },
    },
  }),
  call(args) {
    const path = bineyeHost.absolutePath(fullPath(String(args.document)));
    const name = typeof args.sheet === 'string' && args.sheet.trim() ? args.sheet.trim() : null;
    const lower = path.toLowerCase();
    const bitsMixer = lower.endsWith('.bitsmixer.bineye');
    if (!bitsMixer && !lower.endsWith('.bineye'))
      throw new ToolRefusal({
        key: 'mcp.tools.create_document.extension',
        text: say('mcp.tools.create_document.extension', { path }),
      });
    const output = startWrite(path, false);
    let named = false;
    let sheet: string;
    try {
      if (bitsMixer) {
        const manifest = createManifest();
        if (name) manifest.sheets[0].displayName = name;
        sheet = manifest.sheets[0].displayName;
        writeContainer(output, path, serializeManifest(manifest));
      } else {
        const document = createEmptyDocument();
        if (name) document.sheets[0].displayName = name;
        sheet = document.sheets[0].displayName;
        writeText(output, path, serializeDocument(document));
      }
      finishWrite(output, path);
      named = true;
    } finally {
      if (!named) bineyeHost.dropOutput(output);
    }
    return Promise.resolve({
      value: {
        document: baseName(path),
        tool: bitsMixer ? 'bitsmixer' : 'words',
        revision: revisionOf(path),
        sheet,
      },
    });
  },
};

export const editDocumentTool: McpTool = {
  name: 'edit_document',
  title: 'mcp.tools.edit_document.title',
  description: 'mcp.tools.edit_document.description',
  readOnly: false,
  destructive: true,
  inputSchema: () => ({
    type: 'object',
    properties: {
      document: DOCUMENT(),
      revision: REVISION(),
      edits: {
        type: 'array',
        items: EDIT_ITEM,
        minItems: 1,
        description: say('mcp.tools.edit_document.edits'),
      },
    },
    required: ['document', 'revision', 'edits'],
    additionalProperties: false,
  }),
  outputSchema: () => ({
    type: 'object',
    properties: {
      document: { type: 'string' },
      revision: { type: 'string' },
      nodes: OPEN,
      sheets: OPEN,
      rules: OPEN,
      converters: { type: 'array', items: OPEN },
      errors: { type: 'array', items: OPEN },
      notRun: { type: 'string' },
      left: OPEN,
    },
  }),
  async call(args) {
    const path = bineyeHost.absolutePath(fullPath(String(args.document)));
    const list = args.edits as unknown[];
    // The folder's permission before the file is read
    bineyeHost.dropOutput(startWrite(path, true));
    const read = readForEdit(path, String(args.revision));
    try {
      if (read.kind === 'words') {
        const data = fromDocument(read.document);
        let applied;
        try {
          applied = applyWordsEdits(data, list);
        } catch (error) {
          if (error instanceof EditsRefused) throw refusedEdit(error);
          throw error;
        }
        const base = {
          document: baseName(path),
          revision: writeOver(path, read, toDocument(applied.data)),
        };
        const room = new Room(base);
        const value = {
          ...base,
          ...idsIn(room, 'nodes', applied.reply.nodes),
          ...idsIn(room, 'sheets', applied.reply.sheets),
        };
        return { value: { ...value, ...room.said('mcp.left.edit') } };
      }
      const doc = edits.editDocument(read.manifest, true);
      let applied;
      try {
        applied = await applyBmEdits(doc, list);
      } catch (error) {
        if (error instanceof EditsRefused) throw refusedEdit(error);
        throw error;
      }
      const lacking = sheetErrors(doc);
      const revision = writeOver(path, read, edits.editedManifest(doc));
      // The document is written: whatever its run does, the answer gives its new revision
      const ran = await runErrors(doc, () => documentAt(path), lacking).catch(() => ({
        errors: [],
        whole: false,
      }));
      const errors = [...lacking, ...ran.errors];
      const base = {
        document: baseName(path),
        revision,
        ...(ran.whole ? {} : { notRun: say('mcp.edits.errors.notRun') }),
      };
      // An id can't be found again by what the agent called it, and an error can
      const room = new Room(base);
      const value = {
        ...base,
        ...idsIn(room, 'nodes', applied.nodes),
        ...idsIn(room, 'sheets', applied.sheets),
        ...idsIn(room, 'rules', applied.rules),
        ...listIn(room, 'converters', applied.converters, one => one.wire),
        ...listIn(room, 'errors', errors, one => one.node),
      };
      return { value: { ...value, ...room.said('mcp.left.edit') } };
    } finally {
      close(read);
    }
  },
};

/** The nodes of a sheet an agent names, by name or id; refused for one it doesn't find */
function nodesCalled(nodes: readonly BmUiNode[], given: readonly string[]): string[] {
  return given.map(called => {
    const found = nodes.filter(n => n.id === called || sameName(givenName(n) ?? '', called));
    if (found.length !== 1) {
      const key = found.length ? 'mcp.edits.twoNodes' : 'mcp.edits.noNode';
      throw new ToolRefusal({ key, text: say(key, { given: called }) });
    }
    return found[0].id;
  });
}

/** A BitsMixer document read for a change of one of its sheets, and that sheet's id */
function bitsMixerSheet(path: string, revision: string, sheet: unknown) {
  const read = readForEdit(path, revision);
  if (read.kind !== 'bitsmixer') {
    close(read);
    throw new ToolRefusal({
      key: 'mcp.edits.notBitsMixer',
      text: say('mcp.edits.notBitsMixer', { path }),
    });
  }
  const doc = edits.editDocument(read.manifest, true);
  const given = typeof sheet === 'string' ? sheet : '';
  const found = given
    ? doc.sheets.filter(s => s.id === given || sameName(s.displayName, given))
    : doc.sheets.length === 1
      ? doc.sheets
      : [];
  if (found.length !== 1) {
    close(read);
    throw new ToolRefusal({
      key: 'mcp.edits.noSheet',
      text: say('mcp.edits.noSheet', {
        given,
        sheets: doc.sheets.map(s => `“${s.displayName}”`).join(', '),
      }),
    });
  }
  return { read, doc, sheet: found[0].id };
}

export const arrangeSheetTool: McpTool = {
  name: 'arrange_sheet',
  title: 'mcp.tools.arrange_sheet.title',
  description: 'mcp.tools.arrange_sheet.description',
  readOnly: false,
  destructive: true,
  inputSchema: () => ({
    type: 'object',
    properties: {
      document: DOCUMENT(),
      revision: REVISION(),
      sheet: { type: 'string', description: say('mcp.tools.arrange_sheet.sheet') },
      nodes: {
        type: 'array',
        items: { type: 'string' },
        minItems: 1,
        description: say('mcp.tools.arrange_sheet.nodes'),
      },
    },
    required: ['document', 'revision'],
    additionalProperties: false,
  }),
  outputSchema: () => ({
    type: 'object',
    properties: {
      document: { type: 'string' },
      revision: { type: 'string' },
      moved: { type: 'integer' },
    },
  }),
  call(args) {
    const path = bineyeHost.absolutePath(fullPath(String(args.document)));
    bineyeHost.dropOutput(startWrite(path, true));
    const { read, doc, sheet } = bitsMixerSheet(path, String(args.revision), args.sheet);
    try {
      const on = edits.sheetOf(doc, sheet);
      let moved = 0;
      const places = args.nodes
        ? arrangedAmong(on, nodesCalled(on.nodes, args.nodes as string[]), edits.sourcesOf(doc))
        : arrangedPlaces(on, edits.sourcesOf(doc));
      for (const [id, at] of places) {
        const node = on.nodes.find(n => n.id === id);
        if (!node || (node.x === at.x && node.y === at.y)) continue;
        edits.moveNode(doc, sheet, id, at.x, at.y);
        moved++;
      }
      const revision = moved ? writeOver(path, read, edits.editedManifest(doc)) : read.revision;
      return Promise.resolve({ value: { document: baseName(path), revision, moved } });
    } finally {
      close(read);
    }
  },
};

export const saveChainTool: McpTool = {
  name: 'save_chain',
  title: 'mcp.tools.save_chain.title',
  description: 'mcp.tools.save_chain.description',
  readOnly: false,
  destructive: true,
  inputSchema: () => ({
    type: 'object',
    properties: {
      document: DOCUMENT(),
      revision: REVISION(),
      sheet: { type: 'string', description: say('mcp.tools.save_chain.sheet') },
      nodes: {
        type: 'array',
        items: { type: 'string' },
        minItems: 1,
        description: say('mcp.tools.save_chain.nodes'),
      },
      name: { type: 'string', description: say('mcp.tools.save_chain.name') },
    },
    required: ['document', 'revision', 'nodes', 'name'],
    additionalProperties: false,
  }),
  outputSchema: () => ({
    type: 'object',
    properties: {
      document: { type: 'string' },
      revision: { type: 'string' },
      chain: { type: 'string' },
      instance: { type: 'string' },
      omitted: { type: 'array', items: { type: 'string' } },
    },
  }),
  call(args) {
    const path = bineyeHost.absolutePath(fullPath(String(args.document)));
    bineyeHost.dropOutput(startWrite(path, true));
    const { read, doc, sheet } = bitsMixerSheet(path, String(args.revision), args.sheet);
    try {
      const on = edits.sheetOf(doc, sheet);
      const ids = nodesCalled(on.nodes, args.nodes as string[]);
      const saved = saveChain(doc, sheet, ids, String(args.name).trim());
      if ('refused' in saved)
        throw new ToolRefusal({ key: 'mcp.tools.save_chain.refused', text: saved.refused });
      const revision = writeOver(path, read, saved.manifest);
      return Promise.resolve({
        value: {
          document: baseName(path),
          revision,
          chain: saved.chain,
          instance: `${sheet}/${saved.instance}`,
          ...(saved.omitted.length ? { omitted: saved.omitted } : {}),
        },
      });
    } finally {
      close(read);
    }
  },
};
