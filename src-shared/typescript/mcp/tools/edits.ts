/**
 * The tools that write a document: `create_document`, `edit_document`, `arrange_sheet` and
 * `save_chain`. Each writes only in a folder the user allowed for writing, through a temporary file
 * named once it is whole; the three that change a document are given the revision the agent read,
 * and write nothing when the file changed since
 */
import { createManifest, serializeManifest } from '../../format/bitsmixer';
import { createEmptyDocument, serializeDocument } from '../../format/words';
import { arrangedOver, refittedFrames, type FrameOver } from '../../domain/frames';
import { say } from '../../headless/texts';
import { arrangedAmong, arrangedPlaces } from '../../tools/bitsmixer/edit/arrange';
import * as edits from '../../tools/bitsmixer/edit/document-edits';
import { fromDocument, toDocument } from '../../tools/words/edit/sheets';
import { baseName } from '../../utils/path';
import type { JsonSchema } from '../arguments';
import {
  applyBmEdits,
  behindIn,
  BM_EDITS,
  EditsRefused,
  nodeRects,
  nodesOfSheet,
  runErrors,
  sheetErrors,
  type BmApplied,
  type NodeError,
} from '../bitsmixer-edits';
import type { CalledDocument, Content, Edited } from '../called';
import { EditFailure } from '../edit-values';
import { saveChainWithValues } from '../chain-save';
import { ruleExample } from '../check-rules';
import { fullPath } from '../documents';
import { overOn, type FramesAdded } from '../frame-edits';
import { Room, sizeInReply } from '../replies';
import { finishWrite, noteMade, startWrite, writeContainer, writeText } from '../document-writes';
import { revisionOf } from '../revision';
import { ToolRefusal, type McpTool } from '../tool';
import { DOCUMENT } from './documents';
import type { BehindWire } from '../placing';
import { wordsErrors } from '../words-errors';
import { applyWordsEdits, arrangeWords, WORDS_EDITS, type WordsApplied } from '../words-edits';

const OPEN = { type: 'object' } as const;

const REVISION = (): JsonSchema => ({ type: 'string', description: say('mcp.arguments.revision') });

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

/** Where each node or frame added is, and its size, by what the edits call it */
function placesIn(
  room: Room,
  places: BmApplied['places'] | FramesAdded = {},
  list: 'places' | 'frames' = 'places'
) {
  const fit = room.fill(
    list,
    Object.entries(places),
    ([as]) => ({ ref: as }),
    ([as, at]) => sizeInReply(as) + sizeInReply(at) + 2
  );
  return fit.length ? { [list]: Object.fromEntries(fit) } : {};
}

const listIn = <T extends object>(
  room: Room,
  list: string,
  items: readonly T[],
  ref: (item: T) => string
) => (items.length ? { [list]: room.fill(list, items, item => ({ ref: ref(item) })) } : {});

/** What a new document is by its file's ending: plain .bineye, as older Words documents have, makes none */
export function newDocumentKind(path: string): 'bitsmixer' | 'words' | null {
  const lower = path.toLowerCase();
  if (lower.endsWith('.bitsmixer.bineye')) return 'bitsmixer';
  return lower.endsWith('.words.bineye') ? 'words' : null;
}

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
    const tool = newDocumentKind(path);
    if (!tool)
      throw new ToolRefusal({
        key: 'mcp.tools.create_document.extension',
        text: say('mcp.tools.create_document.extension', { path }),
      });
    const output = startWrite(path, false);
    let named = false;
    let sheet: string;
    try {
      if (tool === 'bitsmixer') {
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
      noteMade(path);
      named = true;
    } finally {
      if (!named) bineyeHost.dropOutput(output);
    }
    return Promise.resolve({
      value: {
        document: baseName(path),
        tool,
        revision: revisionOf(path),
        sheet,
      },
    });
  },
};

/** The id to work on it by, for a document changed in a window */
const openIn = ({ note: { openId } }: CalledDocument) => (openId === undefined ? {} : { openId });

/** What one run of the edits made, for the reply */
type EditsMade =
  | { words: WordsApplied['reply']; errors: NodeError[] }
  | { doc: edits.EditedDocument; applied: BmApplied };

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
        description: say('mcp.tools.edit_document.edits', { rule: ruleExample() }),
      },
    },
    required: ['document', 'revision', 'edits'],
    additionalProperties: false,
  }),
  outputSchema: () => ({
    type: 'object',
    properties: {
      document: { type: 'string' },
      openId: { type: 'string' },
      revision: { type: 'string' },
      unsaved: { type: 'boolean' },
      shown: OPEN,
      nodes: OPEN,
      sheets: OPEN,
      rules: OPEN,
      converters: { type: 'array', items: OPEN },
      unwired: { type: 'array', items: OPEN },
      places: OPEN,
      frames: OPEN,
      framesOver: { type: 'array', items: OPEN },
      over: { type: 'array', items: OPEN },
      behind: { type: 'array', items: OPEN },
      errors: { type: 'array', items: OPEN },
      notRun: { type: 'string' },
      left: OPEN,
    },
  }),
  async call(args, call) {
    const target = call.document(String(args.document), true);
    const list = args.edits as unknown[];
    const { revision, value: made } = await target.change(
      String(args.revision),
      async (content): Promise<Edited<EditsMade>> => {
        try {
          if (content.kind === 'words') {
            const before = fromDocument(content.document);
            const { data, reply } = applyWordsEdits(before, list, content.drawn);
            return {
              next: toDocument(data),
              value: { words: reply, errors: wordsErrors(before, data) },
            };
          }
          const doc = edits.editDocument(content.manifest, true, content.drawn);
          const applied = await applyBmEdits(doc, list);
          return { next: edits.editedManifest(doc), value: { doc, applied } };
        } catch (error) {
          throw error instanceof EditsRefused ? refusedEdit(error) : error;
        }
      }
    );
    const base = { document: target.name, ...openIn(target), revision, ...target.inWindow() };
    if ('words' in made) {
      const room = new Room(base);
      const value = {
        ...base,
        ...idsIn(room, 'nodes', made.words.nodes),
        ...idsIn(room, 'sheets', made.words.sheets),
        ...listIn(room, 'unwired', made.words.unwired ?? [], one => one.to),
        ...placesIn(room, made.words.places),
        ...placesIn(room, made.words.frames, 'frames'),
        ...listIn(room, 'framesOver', made.words.framesOver ?? [], one => one.frame),
        ...listIn(room, 'over', made.words.over ?? [], one => one.node),
        ...listIn(room, 'behind', made.words.behind ?? [], one => one.to),
        ...listIn(room, 'errors', made.errors, one => one.node),
      };
      return { value: { ...value, ...room.said('mcp.left.edit') } };
    }
    const { doc, applied } = made;
    const lacking = sheetErrors(doc);
    // The change is made: whatever its run does, the answer gives its new revision
    const ran = await runErrors(doc, () => target.open(), lacking).catch(() => ({
      errors: [],
      whole: false,
    }));
    const errors = [...lacking, ...ran.errors];
    const whole = { ...base, ...(ran.whole ? {} : { notRun: say('mcp.edits.errors.notRun') }) };
    // An id can't be found again by what the agent called it, and an error can
    const room = new Room(whole);
    const value = {
      ...whole,
      ...idsIn(room, 'nodes', applied.nodes),
      ...idsIn(room, 'sheets', applied.sheets),
      ...idsIn(room, 'rules', applied.rules),
      ...listIn(room, 'converters', applied.converters, one => one.wire),
      ...placesIn(room, applied.places),
      ...placesIn(room, applied.frames, 'frames'),
      ...listIn(room, 'framesOver', applied.framesOver, one => one.frame),
      ...listIn(room, 'over', applied.over, one => one.node),
      ...listIn(room, 'behind', applied.behind, one => one.to),
      ...listIn(room, 'errors', errors, one => one.node),
    };
    return { value: { ...value, ...room.said('mcp.left.edit') } };
  },
};

/**
 * A BitsMixer document read for a change of one of its sheets, that sheet's id and the ids of the
 * nodes named
 */
function bitsMixerSheet(args: Record<string, unknown>, content: Content, name: string) {
  if (content.kind !== 'bitsmixer')
    throw new ToolRefusal({
      key: 'mcp.edits.notBitsMixer',
      text: say('mcp.edits.notBitsMixer', { path: name }),
    });
  const doc = edits.editDocument(content.manifest, true, content.drawn);
  const named = nodesOfSheet(doc, (args.nodes ?? []) as string[], args.sheet);
  return { doc, bytesOf: content.bytesOf, ...named };
}

/** A Words document with a calculator sheet arranged; `next` is null where nothing moved */
function arrangedWords(
  { sheet, nodes }: Record<string, unknown>,
  { document, drawn }: Extract<Content, { kind: 'words' }>
): Edited<{ moved: number; behind: BehindWire[]; framesOver: FrameOver[] }> {
  const before = fromDocument(document);
  try {
    const { data, ...made } = arrangeWords(
      before,
      { sheet, nodes: nodes as string[] | undefined },
      drawn
    );
    return { next: data === before ? null : toDocument(data), value: made };
  } catch (error) {
    if (!(error instanceof EditFailure)) throw error;
    const { key, values } = error;
    throw new ToolRefusal({ key, text: say(key as 'mcp.edits.needsNode', values) });
  }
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
      openId: { type: 'string' },
      revision: { type: 'string' },
      moved: { type: 'integer' },
      behind: { type: 'array', items: OPEN },
      framesOver: { type: 'array', items: OPEN },
      left: OPEN,
    },
  }),
  async call(args, call) {
    const target = call.document(String(args.document), true);
    const { revision, value: made } = await target.change(String(args.revision), content => {
      if (content.kind === 'words') return arrangedWords(args, content);
      const { doc, sheet, ids } = bitsMixerSheet(args, content, target.path ?? target.name);
      const on = edits.sheetOf(doc, sheet);
      let moved = 0;
      const before = nodeRects(doc, sheet);
      const places = args.nodes
        ? arrangedAmong(on, ids, edits.sourcesOf(doc))
        : arrangedPlaces(on, edits.sourcesOf(doc));
      for (const [id, at] of places) {
        const node = on.nodes.find(n => n.id === id);
        if (!node || (node.x === at.x && node.y === at.y)) continue;
        edits.moveNode(doc, sheet, id, at.x, at.y);
        moved++;
      }
      const placed = new Set(places.keys());
      edits.sideWires(doc, sheet, ({ from, to }) =>
        placed.has(from.node) || placed.has(to.node) ? {} : null
      );
      const frames = moved
        ? refittedFrames(on.frames, before, nodeRects(doc, sheet), places)
        : on.frames;
      edits.setFrames(doc, sheet, frames);
      const over = arrangedOver(on.frames, frames, before, nodeRects(doc, sheet), placed);
      return {
        next: doc.touched.size ? edits.editedManifest(doc) : null,
        value: {
          moved,
          behind: behindIn(doc, sheet, placed),
          framesOver: over.map(one => overOn(sheet, one)),
        },
      };
    });
    const base = { document: target.name, ...openIn(target), revision, moved: made.moved };
    const room = new Room(base);
    const behind = listIn(room, 'behind', made.behind, one => one.to);
    const over = listIn(room, 'framesOver', made.framesOver, one => one.frame);
    return { value: { ...base, ...behind, ...over, ...room.said('mcp.left.edit') } };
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
      openId: { type: 'string' },
      revision: { type: 'string' },
      chain: { type: 'string' },
      instance: { type: 'string' },
      inputs: { type: 'array', items: OPEN },
      outputs: { type: 'array', items: OPEN },
      omitted: { type: 'array', items: { type: 'string' } },
    },
  }),
  async call(args, call) {
    const target = call.document(String(args.document), true);
    const { revision, value: saved } = await target.change(String(args.revision), async content => {
      const { doc, sheet, ids, bytesOf } = bitsMixerSheet(
        args,
        content,
        target.path ?? target.name
      );
      const made = await saveChainWithValues(doc, sheet, ids, String(args.name).trim(), bytesOf);
      if ('refused' in made)
        throw new ToolRefusal({ key: 'mcp.tools.save_chain.refused', text: made.refused });
      const { manifest, instance, ...value } = made;
      return { next: manifest, value: { ...value, instance: `${sheet}/${instance}` } };
    });
    return {
      value: {
        document: target.name,
        ...openIn(target),
        revision,
        chain: saved.chain,
        instance: saved.instance,
        inputs: saved.inputs,
        outputs: saved.outputs,
        ...(saved.omitted.length ? { omitted: saved.omitted } : {}),
      },
    };
  },
};
