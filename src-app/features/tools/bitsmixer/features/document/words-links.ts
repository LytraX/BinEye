/**
 * The Words documents that Numbers are linked to: found, allowed and read by the rules of linked
 * files (links.ts; the host's `resolve`), and read again as soon as they change. What the links
 * give is stores/linked-values.ts's to say. While Words has one open in this window, its values
 * there stand in place of the file's (`takeOpenWords`). Only the desktop reads them for now:
 * elsewhere the last number stands.
 */
import debounce from 'lodash.debounce';
import {
  isLinkedNumber,
  linkedFileKey,
  type LinkedNumberNode,
} from '@shared/tools/bitsmixer/links/words-link';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import type { WordsLink } from '@shared/format/bitsmixer/schema';
import type { DocSheet } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { parseDocument } from '@shared/format/words';
import type { DesktopBindings } from '@shared/host/bindings';
import { docFile } from '@shared/tools/bitsmixer/client/desktop';
import { documentValues, type DocumentValue } from '@shared/tools/words/document-values';
import { join } from '@shared/tools/bitsmixer/links/rules';
import { base64ToBytes } from '@shared/utils/base64';
import { baseName } from '@shared/utils/path';
import { onOpenWords, openWords } from '@features/tools/open-words';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import {
  clearLinkedValues,
  linkAnswer,
  numberIn,
  numbersKey,
  patchDocument,
  rememberNumber,
  savedNumbers,
  setDocument,
  useLinkedValues,
  type LinkedDocument,
  type LinkedFileState,
  type SavedPath,
} from '@/bitsmixer/stores/linked-values';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { linkedNumbers, relinkNumbers, useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { parentDir, platformName, relativePath } from './links';

type Values = NonNullable<LinkedDocument['values']>;

/** A Words document the user chose to link to */
export interface WordsFile {
  name: string;
  path: string;
  values: Values;
  /** Words has it open here: the user chose the file there */
  open?: boolean;
}

/** What a Number is linked to: a chosen document, or the one a link names already */
export type LinkedFile = WordsFile | LinkedDocument['link'];

/** Documents whose links the user chose not to read this session */
const notRead = new Set<string>();
/** The newest read of each document: an older one's answer is dropped */
const reads = new Map<string, number>();
/** The folder that the open document's relative paths are from */
let folder: string | null = null;
/** The file Words has open, and where its path leads: a link's file is known by its real path */
let wordsFile: { path: string; real: string | null } | null = null;

/** Words' document changes at every step of a drag: it's followed when it rests, and now and then before */
const FOLLOW_MS = 100;
const FOLLOW_MOST_MS = 500;

const documents = () => import('./document').then(m => m.documents);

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
  const bytes = base64ToBytes(String(data));
  const parsed = bytes && parseDocument(new TextDecoder().decode(bytes));
  return parsed?.success ? documentValues(parsed.document.sheets) : null;
}

/** Offers a save when a number that a link shows isn't the one it showed: no edit of the user's */
function arrive(change: () => void): void {
  const linked = linkedNumbers();
  const before = numbersKey(linked);
  change();
  if (numbersKey(linked) !== before) void documents().then(d => d.viewChanged());
}

const inDocumentFolder = () => {
  const { path } = useDocStore.getState();
  return !!path && folder !== null && parentDir(path) === folder;
};

/** Where a link leads from the folder its document was opened in; `found`: where its file was */
function placeOf(path: WordsLink['path'], found?: string): string | undefined {
  const { relative, absolute, platform: of } = path ?? {};
  const platform = platformName();
  const full = of && of !== platform ? undefined : absolute;
  return found ?? (full || (relative && folder ? join(folder, relative, platform) : undefined));
}

async function read(key: string): Promise<void> {
  const document = useLinkedValues.getState().documents[key];
  if (!document) return;
  const { link, read: before } = document;
  if (notRead.has(key)) return patchDocument(key, { state: 'awaiting-approval' });
  const turn = (reads.get(key) ?? 0) + 1;
  reads.set(key, turn);
  const { relative, ...path } = link.path ?? {};
  // After a Save As into another folder the relative path would lead to another file
  const isHere = inDocumentFolder();
  const known = isHere ? before?.path : placeOf(link.path, before?.path ?? document.path);
  let next: LinkedDocument;
  try {
    const reply = await ask('resolve', {
      read: true,
      ref: {
        name: link.name,
        path: {
          ...path,
          ...(known ? { absolute: known, platform: platformName() } : {}),
          ...(relative && isHere ? { relative } : {}),
        },
      },
    });
    next = documentOf({ link, read: before }, reply);
  } catch (error) {
    next = { link, read: before, state: 'error', detail: messageOf(error) };
  }
  // The document was replaced, or its file looked for again, while this one was read
  if (reads.get(key) !== turn || !useLinkedValues.getState().documents[key]) return;
  arrive(() => setDocument(key, { ...next, open: openValuesOf(next) }, linkedNumbers()));
}

/** Null too where the host can't tell: a file that was moved while Words has it open */
async function lookForWordsFile(path: string): Promise<void> {
  const host = globalThis as unknown as Partial<DesktopBindings>;
  const real = (await host.lookForFile?.(path).catch(() => null))?.path ?? null;
  if (wordsFile?.path !== path) return;
  wordsFile = { path, real };
  takeOpenWords();
}

const samePath = (a: string, b: string) =>
  platformName() === 'windows' ? a.toLowerCase() === b.toLowerCase() : a === b;

/** The values Words has of a link's document. Never of one that isn't allowed here yet */
function openValuesOf({ state, read: file, path }: LinkedDocument): Values | undefined {
  const words = openWords();
  if (!words?.path || !file || state === 'awaiting-approval') return undefined;
  if (wordsFile?.path !== words.path) {
    wordsFile = { path: words.path, real: null };
    void lookForWordsFile(words.path);
  }
  const known = [wordsFile.path, ...(wordsFile.real === null ? [] : [wordsFile.real])];
  const isIt = (at?: string) => !!at && known.some(other => samePath(at, other));
  return isIt(file.path) || isIt(file.real) || isIt(path) ? words.values : undefined;
}

/** Words may have saved a file again that wasn't there: until it's read it isn't known as Words' */
const isBack = ({ state, read: file, link }: LinkedDocument) =>
  state === 'missing' && !file && samePath(link.path?.absolute ?? '', openWords()?.path ?? '');

/**
 * Words' document as it is now, for the Numbers linked to it. The file of one that was closed, or
 * saved under another name, is read again: only the last number is known until it's here
 */
export function takeOpenWords(): void {
  followWords.cancel();
  const known = Object.entries(useLinkedValues.getState().documents);
  if (!known.length) return;
  const left: string[] = [];
  arrive(() => {
    const linked = linkedNumbers();
    for (const [key, document] of known) {
      const open = openValuesOf(document);
      if (isBack(document)) left.push(key);
      if (open === document.open) continue;
      if (!open) left.push(key);
      const closed = { ...document, state: 'resolving', open, values: undefined } as const;
      setDocument(key, open ? { ...document, open } : closed, linked);
    }
  });
  for (const key of left) void read(key);
}
const followWords = debounce(takeOpenWords, FOLLOW_MS, { maxWait: FOLLOW_MOST_MS });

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
      path: path ?? '',
      real: text('real') ?? path ?? '',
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
    if (document.state === 'awaiting-approval') continue;
    if (document.state === 'ready' && document.read) {
      const { path, size, mtime } = document.read;
      const now = await ask('stat', { path }).catch(() => null);
      if (now?.exists === true && Number(now.size) === size && now.mtime === mtime) continue;
    }
    await read(key);
  }
}

/**
 * A document is shown: none of the one before is known, and its own links are looked for, where
 * this host reads them
 */
export function followWordsLinks(isReader: boolean): void {
  followWords.cancel();
  clearLinkedValues();
  notRead.clear();
  const { path } = useDocStore.getState();
  folder = path && parentDir(path);
  if (isReader) follow();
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
  let path = openWords()?.path;
  onOpenWords(() => {
    const before = path;
    path = openWords()?.path;
    if (isOff() || !Object.keys(useLinkedValues.getState().documents).length) return;
    // Another file is read at once: a save may have written the one that a link is to
    if (path === before) followWords();
    else takeOpenWords();
  });
}

/**
 * The sheets as they're written into the document's file at `docPath` (none yet: null): the linked
 * Numbers with the numbers they show, and the way to their documents from there
 */
export function withNumbersNow(sheets: DocSheet[], docPath: string | null): DocSheet[] {
  followWords.flush();
  const to = docPath && parentDir(docPath);
  const savedPath: SavedPath = (path, found) => {
    // Never looked for, or not there: from this folder the link leads where it did
    if (!found && to === folder) return path;
    const at = placeOf(path, found);
    const platform = platformName();
    if (!at) return path && { ...path, relative: undefined };
    const from = to && relativePath(to, at, platform === 'windows');
    return { ...path, relative: from || undefined, absolute: at, platform };
  };
  return sheets.map(sheet => ({ ...sheet, nodes: savedNumbers(sheet.nodes, savedPath) }));
}

/**
 * A sheet's nodes as they're copied: the linked Numbers with the numbers they show, each link to
 * where its file was found. Its path from the document's folder stays with it: in that document
 * it's the same link, and `pathHere` takes it away in another
 */
export function copiedNumbers(nodes: BmUiNode[]): BmUiNode[] {
  followWords.flush();
  return savedNumbers(nodes, (path, found) =>
    found && found !== path?.absolute
      ? { ...path, absolute: found, platform: platformName() }
      : path
  );
}

let saved = '';
/** The numbers of now are those that a save is writing */
export const markNumbersSaved = (): void => void (saved = numbersKey(linkedNumbers()));
/** Whether a number arrived since, which the file hasn't */
export const isNumberNewer = (): boolean => numbersKey(linkedNumbers()) !== saved;

// ---- the user's actions -------------------------------------------------------------------------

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
async function linkTo({ name, path, open }: WordsFile): Promise<LinkedDocument['link']> {
  const host = globalThis as unknown as Partial<DesktopBindings>;
  // The host knows the files chosen since it started: Words may have had this one open before
  if (open) await host.approveRecent?.(path);
  await ask('linkCreated', { path });
  const { documents: known } = useLinkedValues.getState();
  const isIt = ({ read: was }: LinkedDocument) =>
    !!was && (samePath(was.path, path) || samePath(was.real, path));
  const link = Object.values(known).find(isIt)?.link ?? {
    name,
    path: { absolute: path, platform: platformName() },
  };
  const key = linkedFileKey(link);
  if (!known[key])
    useLinkedValues.setState({ documents: { ...known, [key]: { link, state: 'resolving' } } });
  notRead.delete(key);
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
  rememberNumber(link, number);
  useSheetStore.getState().linkNumber(id, number, link);
}

export function breakLink(node: LinkedNumberNode): void {
  const { number, last } = linkAnswer(node);
  useSheetStore.getState().unlinkNumber(node.id, number ?? last);
}

/** Locate…: every Number linked to the document is led to where it is now */
export async function locateDocument(key: string): Promise<'notWords' | null> {
  const file = await chooseWordsFile();
  if (!file || file === 'notWords') return file;
  const link = await linkTo(file);
  const numbers = linkedNumbers().filter(node => linkedFileKey(node.link) === key);
  const shown = numbers.map(node => [node, linkAnswer(node)] as const);
  relinkNumbers(key, link);
  // The number shown stays the last one where the file there has none
  for (const [node, { number, last }] of shown) {
    const led = { ...node, link: { ...node.link, ...link } };
    if (linkAnswer(led).from === 'last' || !linkAnswer(led).number)
      rememberNumber(led.link, number ?? last);
  }
  return null;
}
