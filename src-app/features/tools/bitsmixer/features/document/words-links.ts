/**
 * The Words documents that Numbers are linked to: found, allowed and read by the rules of linked
 * files (links.ts; the host's `resolve`), and read again as soon as they change. What the links
 * give is stores/linked-values.ts's to say. Only the desktop reads them for now: elsewhere the
 * last number stands.
 */
import {
  isLinkedNumber,
  linkedFileKey,
  type LinkedNumberNode,
} from '@shared/tools/bitsmixer/links/words-link';
import type { LinkPath, WordsLink } from '@shared/format/bitsmixer/schema';
import type { DocSheet } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { parseDocument } from '@shared/format/words';
import type { DesktopBindings } from '@shared/host/bindings';
import { docFile } from '@shared/tools/bitsmixer/client/desktop';
import { documentValues, type DocumentValue } from '@shared/tools/words/document-values';
import { baseName } from '@shared/utils/path';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import {
  clearLinkedValues,
  linkAnswer,
  numberIn,
  patchDocument,
  savedNumbers,
  setDocument,
  useLinkedValues,
  type LinkedDocument,
  type LinkedFileState,
} from '@/bitsmixer/stores/linked-values';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { allSheets, relinkNumbers, useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { parentDir, platformName, relativePath } from './links';

type Values = NonNullable<LinkedDocument['values']>;

/** A Words document the user chose to link to */
export interface WordsFile {
  name: string;
  path: string;
  values: Values;
}

/** What a Number is linked to: a chosen document, or the one a link names already */
export type LinkedFile = WordsFile | LinkedDocument['link'];

/** Documents whose links the user chose not to read this session */
const notRead = new Set<string>();
/** The newest read of each document: an older one's answer is dropped */
const reads = new Map<string, number>();
/** The folder that the open document's relative paths are from */
let folder: string | null = null;

const documents = () => import('./document').then(m => m.documents);

const linkedNumbers = (): LinkedNumberNode[] =>
  allSheets().flatMap(({ nodes }) => nodes.filter(isLinkedNumber));

async function ask(op: string, fields: object) {
  const { docId } = await documents();
  return docFile(globalThis, {
    op,
    doc: docId,
    docPath: useDocStore.getState().path ?? '',
    ...fields,
  });
}

function valuesOf(data: unknown): Values | null {
  const bytes = Uint8Array.from(atob(String(data)), char => char.charCodeAt(0));
  const parsed = parseDocument(new TextDecoder().decode(bytes));
  return parsed.success ? documentValues(parsed.document.sheets) : null;
}

/** Offers a save when a number that a link shows isn't the one it showed: no edit of the user's */
function arrive(change: () => void): void {
  const shown = () => JSON.stringify(linkedNumbers().map(node => linkAnswer(node).number));
  const before = shown();
  change();
  if (shown() !== before) void documents().then(d => d.viewChanged());
}

const inDocumentFolder = () => {
  const { path } = useDocStore.getState();
  return !!path && folder !== null && parentDir(path) === folder;
};

async function read(key: string): Promise<void> {
  const document = useLinkedValues.getState().documents[key];
  if (!document) return;
  const { link, read: before } = document;
  if (notRead.has(key)) return patchDocument(key, { state: 'awaiting-approval' });
  const turn = (reads.get(key) ?? 0) + 1;
  reads.set(key, turn);
  const { relative, ...path } = link.path ?? {};
  let next: LinkedDocument;
  try {
    const reply = await ask('resolve', {
      read: true,
      ref: {
        name: link.name,
        path: {
          ...path,
          ...(before ? { absolute: before.path, platform: platformName() } : {}),
          // After a Save As into another folder it would lead to another file
          ...(relative && inDocumentFolder() ? { relative } : {}),
        },
      },
    });
    next = documentOf({ link, read: before }, reply);
  } catch (error) {
    next = { link, read: before, state: 'error', detail: messageOf(error) };
  }
  // The document was replaced, or its file looked for again, while this one was read
  if (reads.get(key) !== turn || !useLinkedValues.getState().documents[key]) return;
  arrive(() => setDocument(key, next, linkedNumbers()));
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function documentOf(
  was: Pick<LinkedDocument, 'link' | 'read'>,
  reply: Record<string, unknown>
): LinkedDocument {
  const text = (field: string) => (typeof reply[field] === 'string' ? reply[field] : undefined);
  const state = String(reply.state) as LinkedFileState;
  const path = text('path');
  if (state === 'ready') {
    const values = valuesOf(reply.data);
    const read = {
      path: text('real') ?? path ?? '',
      size: Number(reply.size),
      mtime: text('mtime') ?? null,
    };
    if (!values) return { ...was, state: 'error', detail: 'notWords', path, read };
    return { ...was, state, path, read, values };
  }
  const real = text('real');
  const tried = Array.isArray(reply.tried) ? (reply.tried as string[]).join('\n') : undefined;
  return {
    ...was,
    state,
    path,
    network: reply.network === true,
    detail: state === 'awaiting-approval' ? real && `real:${real}` : (text('why') ?? tried),
  };
}

/** Reads the document of every link that has none yet: at an open, an undo, an agent's edit */
function follow(): void {
  const { documents: known } = useLinkedValues.getState();
  const found: Record<string, LinkedDocument> = {};
  for (const { link } of linkedNumbers()) {
    const key = linkedFileKey(link);
    if (!known[key])
      found[key] = { link: { name: link.name, path: link.path }, state: 'resolving' };
  }
  const keys = Object.keys(found);
  if (!keys.length) return;
  useLinkedValues.setState({ documents: { ...known, ...found } });
  for (const key of keys) void read(key);
}

/** The window has the focus again: what changed since, or can be found now, is read */
export async function checkLinkedDocuments(): Promise<void> {
  for (const [key, document] of Object.entries(useLinkedValues.getState().documents)) {
    if (document.state === 'awaiting-approval' || document.state === 'resolving') continue;
    if (document.state === 'ready' && document.read) {
      const { path, size, mtime } = document.read;
      const now = await ask('stat', { path }).catch(() => null);
      if (now?.exists === true && Number(now.size) === size && now.mtime === mtime) continue;
    }
    await read(key);
  }
}

/** A document is shown: none of the one before is known, and its own links are looked for */
export function followWordsLinks(): void {
  clearLinkedValues();
  notRead.clear();
  const { path } = useDocStore.getState();
  folder = path && parentDir(path);
  follow();
}

/**
 * Watches for links that come later, where links are read. `isOff`: while a document is being
 * shown, after which `followWordsLinks` looks at all of them
 */
export function watchWordsLinks(isOff: () => boolean): void {
  useSheetStore.subscribe((state, before) => {
    if (state.nodes !== before.nodes && !isOff() && state.nodes.some(isLinkedNumber)) follow();
  });
  useSheetsStore.subscribe((state, before) => {
    if (state.held !== before.held && !isOff()) follow();
  });
}

/**
 * The sheets as they're written into the document's file at `docPath` (none yet: null): the linked
 * Numbers with the numbers they show, and the way to their documents from there
 */
export function withNumbersNow(sheets: DocSheet[], docPath: string | null): DocSheet[] {
  const pathFrom = (absolute: string): LinkPath => {
    const platform = platformName();
    const relative = docPath && relativePath(parentDir(docPath), absolute, platform === 'windows');
    return { relative: relative || undefined, absolute, platform };
  };
  return sheets.map(sheet => ({ ...sheet, nodes: savedNumbers(sheet.nodes, pathFrom) }));
}

// ---- the user's actions -------------------------------------------------------------------------

/** Allow: the document may be read, for this BitsMixer document on this computer */
export async function allowDocument(key: string): Promise<void> {
  const document = useLinkedValues.getState().documents[key];
  if (!document?.path) return;
  const { path, detail } = document;
  await ask('allow', {
    path,
    ...(detail?.startsWith('real:') ? { real: detail.slice('real:'.length) } : {}),
  });
  notRead.delete(key);
  await retryDocument(key);
}

export function dontReadDocument(key: string): void {
  notRead.add(key);
  patchDocument(key, { detail: 'dontRead' });
}

export async function retryDocument(key: string): Promise<void> {
  patchDocument(key, { state: 'resolving', detail: undefined });
  await read(key);
}

/**
 * The system's dialog, and the Words document chosen in it; null when it was cancelled. Nothing is
 * allowed by looking: a link is, once it's made
 */
export async function chooseWordsFile(): Promise<WordsFile | 'notWords' | null> {
  const host = globalThis as unknown as Partial<DesktopBindings>;
  const chosen = await host.showOpenDialog?.('BinEye Files', '*.bineye');
  if (!chosen?.success || !chosen.path) return null;
  const { path } = chosen;
  const { data } = await docFile(globalThis, { op: 'head', path, whole: true });
  const values = valuesOf(data);
  return values ? { name: baseName(path), path, values } : 'notWords';
}

/** The link to a file the user chose, which allows it: the one the document has to it already */
async function linkTo({ name, path }: WordsFile): Promise<LinkedDocument['link']> {
  await ask('linkCreated', { path });
  const same = (other: string) =>
    platformName() === 'windows' ? other.toLowerCase() === path.toLowerCase() : other === path;
  const { documents: known } = useLinkedValues.getState();
  const link = Object.values(known).find(({ read: was }) => was && same(was.path))?.link ?? {
    name,
    path: { absolute: path, platform: platformName() },
  };
  const key = linkedFileKey(link);
  if (!known[key])
    useLinkedValues.setState({ documents: { ...known, [key]: { link, state: 'resolving' } } });
  // Read as every link is, and not taken from the dialog: it may have changed meanwhile
  await read(key);
  return link;
}

/** Links a Number to a value of a document: a chosen one, or the one it's linked to already */
export async function linkNumber(
  id: string,
  file: LinkedFile,
  { value, sheet, node, port, label }: DocumentValue
): Promise<void> {
  const number = numberIn(value);
  if (typeof number === 'string') return;
  const { name, path } = 'values' in file ? await linkTo(file) : file;
  const link: WordsLink = { kind: 'words', name, path, sheet, node, port, label, value: '' };
  useSheetStore.getState().linkNumber(id, number, link);
}

/** Break link: an ordinary Number, with the last number it had */
export function breakLink(node: LinkedNumberNode): void {
  const { number, last } = linkAnswer(node);
  useSheetStore.getState().unlinkNumber(node.id, number ?? last);
}

/** Locate…: every Number linked to the document is led to where it is now */
export async function locateDocument(key: string): Promise<'notWords' | null> {
  const file = await chooseWordsFile();
  if (!file || file === 'notWords') return file;
  const link = await linkTo(file);
  relinkNumbers(key, link);
  return null;
}
