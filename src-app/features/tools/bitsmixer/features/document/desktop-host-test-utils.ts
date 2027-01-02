/**
 * The desktop's host and engine in memory, for tests. The host (`__bmDocFile`) has the user's files
 * and its work folder, which names a working copy and its note by the document's id and the file, as
 * WorkCopies.h does (the native tests hold the real names and the real paths), and moves an
 * old-named one ("<doc id>", a note naming a file) to its file's name at the first working-copy op.
 * The engine's documents are container-test-utils.ts.
 *
 * `jest.mock('@/bitsmixer/engine/runtime', …)` gives the page `runtime` from here.
 */
import { engineWith } from '@shared/tools/bitsmixer/client/engine-test-utils';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { calls, documentsOver, failing, heldOf, mayFail, waste } from './container-test-utils';

export {
  calls,
  checking,
  containerOf,
  contentWith,
  hexOfText,
  mayFail,
} from './container-test-utils';

interface Note {
  doc?: string;
  name: string;
  path?: string;
  mark?: string;
}
export const disk = {
  /** The user's files: path -> what it holds */
  files: new Map<string, string>(),
  /** When a file was last written, for those that say it */
  times: new Map<string, number>(),
  /** The working copies: name -> what it holds ("" while nothing was written) */
  work: new Map<string, string>(),
  notes: new Map<string, Note>(),
};
/** Every op the page sent the host, in order */
export const ops: Record<string, unknown>[] = [];
let adopted = false;
/**
 * Files another BinEye instance has open for writing, and the words its refusal
 * has: Windows' sharing violation, or the POSIX host's flock
 */
export const busy = new Map<string, string>();
/** Files that can't be written, and the code the host refuses them with */
export const refused = new Map<string, string>();
/** Files the host could only open for reading */
export const readOnly = new Set<string>();
/** Paths on a full disk: they open, and nothing fits in them */
export const full = new Set<string>();
/** Files in a folder that allows no other file beside them */
export const alone = new Set<string>();
/** Files and working copies that nothing can take the place of, as another program holds them */
export const fixed = new Set<string>();
/** Paths on a drive that is gone */
export const away = new Set<string>();
/** Linked files that nobody allowed the document yet */
export const notAllowed = new Set<string>();
/** Other ways to a file, as the letters' case or a mapped drive: the path -> where it leads */
export const leadsTo = new Map<string, string>();
export const writes = jest.fn();
/**
 * The paths the user gave since BinEye started: with a dialog, on the command line, or through a
 * document's note. The host opens no other
 */
const approved = new Set<string>();
export const approve = (...paths: string[]) => paths.forEach(path => approved.add(path));
/** What a dialog answers where the user picks this path */
export const picked = (path: string) => {
  approve(path);
  return Promise.resolve({ success: true, path });
};

/** WorkCopies.h's name, with the path itself for its hash (paths here are plain) */
export const nameOf = (doc: string, path: string) => (path ? `${doc}-${path.toLowerCase()}` : doc);

interface Opened {
  path?: string;
  work?: string;
  /** A linked file: what it held when it was opened. The engine reads no other contents of it */
  link?: string;
}
/** Files the engine holds: id -> a user's file or a working copy */
export const handles = new Map<string, Opened>();
/** The files of saves under way, each beside the one it replaces */
const staged = new Map<string, { path: string; replaces: string; own?: Opened }>();
let nextHandle = 1;
const handle = (h: Opened) => {
  // A file that is open is given again
  for (const [id, { path, work, link }] of handles)
    if (path === h.path && work === h.work && link === h.link) return id;
  const id = `d${nextHandle++}`;
  handles.set(id, h);
  return id;
};
/** What had the name until now is there for those that have it open */
function keepOpened(path: string): void {
  const before = `${path}#${nextHandle++}`;
  disk.files.set(before, disk.files.get(path) ?? '');
  for (const held of handles.values()) if (held.path === path) held.path = before;
}
/** Another program puts a file of its own at the path, or removes the one there: a handle keeps it */
export function changeOutside(path: string, content: string | null): void {
  keepOpened(path);
  if (content === null) disk.files.delete(path);
  else disk.files.set(path, content);
}
/** Another program writes into the file itself, as POSIX lets it: who has it open reads that */
export function writeInPlace(path: string, content: string): void {
  disk.files.set(path, content);
  disk.times.set(path, (disk.times.get(path) ?? 0) + 1000);
}
const refuse = (code: string) => ({ ok: false, error: { code, message: code } });

/** A file beside the document's own or its working copy, open as `own`, to take its place */
function stageOwn(own: string): Record<string, unknown> {
  const opened = handles.get(own);
  const name = opened?.path ?? opened?.work ?? '';
  if (!opened || fixed.has(name) || name.includes('#')) return refuse('cannot-replace');
  const beside = `${name}.part`;
  disk.files.set(beside, '');
  const file = handle({ path: beside });
  staged.set(file, { path: beside, replaces: name, own: opened });
  return { ok: true, file, size: 0, writable: true, staged: true, replaces: true };
}

function adoptOld(): void {
  if (adopted) return;
  adopted = true;
  for (const [name, note] of [...disk.notes]) {
    if (note.doc || !note.path) continue;
    const to = nameOf(name, note.path);
    if (disk.notes.has(to) || disk.work.has(to)) continue;
    const w = disk.work.get(name);
    if (w !== undefined) {
      disk.work.delete(name);
      disk.work.set(to, w);
    }
    disk.notes.delete(name);
    disk.notes.set(to, { ...note, doc: name });
  }
}

const statOf = (path: string) => ({
  size: disk.files.get(path)?.length ?? 0,
  mtime: new Date(disk.times.get(path) ?? 0).toISOString(),
});

/** FileMark.h, with the contents themselves for their hash; "" for no file */
const markOf = (path: string) => {
  const held = disk.files.get(path);
  return held === undefined ? '' : `${held.length}:${disk.times.get(path) ?? 0}:${held}`;
};
const isChanged = (was: string, now: string) => {
  const [bytes, other] = [was, now].map(mark => mark.replace(/^(\d+):\d+:/, '$1:'));
  return !!was && !!now && bytes !== other;
};

const base64Of = (path: string) => Buffer.from(disk.files.get(path) ?? '').toString('base64');

/** `resolve` with `read`: the bytes, from the document's folder first, and after Allow alone */
function readLinked(
  { absolute, relative }: { absolute?: string; relative?: string },
  docPath: string
): Record<string, unknown> {
  const beside = relative && docPath.replace(/[^\\]*$/, relative.split('/').join('\\'));
  const tried = [beside, absolute].filter(path => !!path) as string[];
  const realOf = (path: string) => leadsTo.get(path) ?? path;
  const path = tried.find(at => disk.files.has(realOf(at)) && !away.has(at));
  if (path === undefined) return { ok: true, state: 'missing', tried };
  if (notAllowed.has(path)) return { ok: true, state: 'awaiting-approval', path };
  if (busy.has(path)) return { ok: true, state: 'blocked', path, why: 'denied' };
  const real = realOf(path);
  const found = { path, real, data: base64Of(real), ...statOf(real) };
  return { ok: true, state: 'ready', ...found };
}

function hostDocFile(req: Record<string, unknown>): Record<string, unknown> {
  ops.push(req);
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const doc = str(req.doc);
  const docPath = str(req.docPath);
  switch (req.op) {
    case 'close':
      handles.delete(str(req.file));
      return { ok: true };
    case 'sameFile': {
      const path = str(req.path);
      const same = handles.get(str(req.file))?.path?.toLowerCase() === path.toLowerCase();
      const at = away.has(path)
        ? 'unknown'
        : same
          ? 'same'
          : disk.files.has(path)
            ? 'other'
            : 'missing';
      const mark = markOf(path);
      return { ok: true, same, at, ...(mark && { mark, changed: isChanged(str(req.was), mark) }) };
    }
    case 'page':
      // The engine of the page before ends, and what it had open closes
      handles.clear();
      documents.containers.clear();
      return { ok: true };
    // No document has a .env file
    case 'secretsFile':
    case 'approvalsCopy':
    case 'savePrune':
      return { ok: true };
    case 'allow':
    case 'linkCreated':
      notAllowed.delete(str(req.path));
      return { ok: true };
    case 'head':
      if (!req.whole || !approved.has(str(req.path))) return refuse('not-approved');
      return { ok: true, data: base64Of(str(req.path)) };
    case 'stat': {
      const path = str(req.path);
      return { ok: true, exists: disk.files.has(path), ...statOf(path) };
    }
    // Every path is an approved one here, but for the files that nobody allowed yet
    case 'resolve': {
      const { path } = req.ref as { path: { absolute?: string; relative?: string } };
      if (req.read) return readLinked(path, docPath);
      if (!path.absolute) return { ok: true, state: 'unsupported-here', why: 'noPath' };
      if (notAllowed.has(path.absolute))
        return { ok: true, state: 'awaiting-approval', path: path.absolute, real: path.absolute };
      const link = disk.files.get(path.absolute);
      if (link === undefined) return { ok: true, state: 'missing', tried: [path.absolute] };
      const file = handle({ path: path.absolute, link });
      const found = { file, path: path.absolute, real: path.absolute, ...statOf(path.absolute) };
      return { ok: true, state: 'ready', ...found };
    }
    // A save's file goes in the place of the chosen one, or it's removed
    case 'saveCommit':
    case 'saveAbort': {
      const { path = '', replaces, own } = staged.get(str(req.file)) ?? {};
      if (!replaces) return refuse('not-approved');
      const isPlaced = !own || (own.path ?? own.work) === replaces;
      if (req.op === 'saveCommit' && (!isPlaced || fixed.has(replaces)))
        return refuse('cannot-replace');
      if (req.op === 'saveCommit' && isChanged(str(req.was), markOf(replaces)))
        return refuse('file-changed');
      staged.delete(str(req.file));
      handles.delete(str(req.file));
      if (own?.work && req.op === 'saveCommit') {
        const before = `${replaces}#${nextHandle++}`;
        disk.files.set(before, disk.work.get(replaces) ?? '');
        disk.work.set(replaces, disk.files.get(path) ?? '');
        own.path = before;
        delete own.work;
        disk.files.delete(path);
        return { ok: true };
      }
      if (own && req.op === 'saveCommit') keepOpened(replaces);
      if (req.op === 'saveCommit') disk.files.set(replaces, disk.files.get(path) ?? '');
      disk.files.delete(path);
      return { ok: true };
    }
    case 'open': {
      const path = String(req.path);
      if (!approved.has(path)) return refuse('not-approved');
      if (req.target === 'save') {
        if (busy.has(path)) return refuse('save-file-open');
        if (refused.has(path)) return refuse(refused.get(path) as string);
        if (req.own) return stageOwn(str(req.own));
        const replaces = disk.files.has(path);
        if (alone.has(path)) {
          disk.files.set(path, '');
          return { ok: true, file: handle({ path }), size: 0, writable: true, path };
        }
        const beside = `${path}.part`;
        disk.files.set(beside, '');
        const file = handle({ path: beside });
        staged.set(file, { path: beside, replaces: path });
        return { ok: true, file, size: 0, writable: true, path: beside, staged: true, replaces };
      }
      if (busy.has(path))
        return { ok: false, error: { code: 'open-failed', message: busy.get(path) } };
      if (!disk.files.has(path)) return refuse('open-failed');
      return { ok: true, file: handle({ path }), size: 1, writable: true, path };
    }
  }
  adoptOld();
  switch (req.op) {
    case 'work': {
      const name = nameOf(doc, docPath);
      if (busy.has(name))
        return { ok: false, error: { code: 'open-failed', message: busy.get(name) } };
      if (req.own) return stageOwn(str(req.own));
      if (!req.create && !disk.work.has(name)) return refuse('not-found');
      if (req.create) disk.work.set(name, '');
      const mark = disk.notes.get(name)?.mark;
      const file = handle({ work: name });
      return { ok: true, file, size: 1, writable: true, ...(mark && { mark }) };
    }
    case 'workMeta': {
      const meta = req.meta as Note;
      if (meta.path && !approved.has(meta.path)) return refuse('not-approved');
      disk.notes.set(nameOf(doc, meta.path ?? ''), { doc, ...meta });
      return { ok: true };
    }
    case 'workRemove': {
      const name = nameOf(doc, docPath);
      disk.work.delete(name);
      if (!req.keepMeta) disk.notes.delete(name);
      return { ok: true };
    }
    case 'workMove': {
      const from = nameOf(doc, docPath);
      const to = nameOf(doc, str(req.to));
      if (disk.work.has(to)) return refuse('failed');
      const w = disk.work.get(from);
      if (w !== undefined) {
        disk.work.delete(from);
        disk.work.set(to, w);
      }
      return { ok: true };
    }
    case 'base': {
      const note = disk.notes.get(nameOf(doc, docPath));
      if (!docPath || !note?.path) return refuse('not-found');
      approved.add(note.path);
      if (!disk.files.has(note.path))
        return { ok: false, error: { code: 'open-failed', message: 'CreateFile failed (2)' } };
      if (busy.has(note.path))
        return { ok: false, error: { code: 'open-failed', message: busy.get(note.path) } };
      return {
        ok: true,
        file: handle({ path: note.path }),
        size: 1,
        writable: !readOnly.has(note.path),
        path: note.path,
      };
    }
  }
  return refuse('bad-command');
}
(globalThis as unknown as { __bmDocFile: unknown }).__bmDocFile = async (
  req: Record<string, unknown>
) => {
  mayFail();
  return Promise.resolve(hostDocFile(req));
};

// ---- the engine: documents over those files ------------------------------------------------------

const target = (file: string) => handles.get(file) ?? {};
function contentOf(file: string): string {
  const { path, work, link } = target(file);
  const now = path !== undefined ? disk.files.get(path) : disk.work.get(work ?? '');
  if (link !== undefined && link !== now) throw new Error(`${path} changed since it was opened`);
  return now ?? '';
}
const documents = documentsOver({
  read: contentOf,
  write(file, content) {
    const { path, work } = target(file);
    if (path !== undefined) disk.files.set(path, content);
    else disk.work.set(work ?? '', content);
  },
});
export const { readValue } = documents;

const isFull = (file: string) => full.has((target(file).path ?? '').replace('.part', ''));
const noRoom = () => new BmError('document', 'no room', { reason: 'diskFull' });
export const client = {
  ...documents.client,
  openFile: async (chosen: string | File) => {
    // A pasted file is given by its bytes, and a dropped or linked one by its path
    const path = typeof chosen === 'string' ? chosen : `given ${nextHandle}`;
    if (typeof chosen !== 'string') {
      disk.files.set(path, heldOf(new Uint8Array(await chosen.arrayBuffer())));
    }
    const link = disk.files.get(path);
    if (link === undefined) return Promise.reject(new Error('CreateFile failed (2)'));
    return Promise.resolve({ file: handle({ path, link }), size: link.length });
  },
  fileQuick: (file: string) => {
    const text = contentOf(file);
    return Promise.resolve({ size: text.length, quick: `quick:${text}` });
  },
  fileStamp: (file: string) => Promise.resolve(file),
  docSave: (doc: string, spec: never) => {
    writes(doc);
    if (isFull(documents.containers.get(doc) ?? '')) return Promise.reject(noRoom());
    return documents.client.docSave(doc, spec);
  },
  docCompact: (from: string, into: string, file: string, spec: never, watch: never) => {
    if (isFull(file)) return Promise.reject(noRoom());
    return documents.client.docCompact(from, into, file, spec, watch);
  },
  closeFile: (file: string) => Promise.resolve(void handles.delete(file)),
};
const engine = failing(client);
export const runtime = {
  ensureClient: () => Promise.resolve(engine),
  engineClient: () => Promise.resolve(engineWith()),
  whenSynced: () => Promise.resolve(),
};

/** BinEye's process ends here: what is on the disk now. The function starts the next one on it */
export function killed(): () => void {
  const left = Object.values(disk).map((kept: Map<string, unknown>) => new Map(kept));
  return () => {
    Object.values(disk).forEach((kept: Map<string, unknown>, i) => {
      kept.clear();
      for (const [name, held] of left[i]) if (!name.includes('#')) kept.set(name, held);
    });
    for (const opened of [handles, staged, documents.containers]) opened.clear();
  };
}

/** Another computer: nothing is kept and nothing is open */
export function resetDesktopHost(): void {
  for (const kept of [...Object.values(disk), handles, staged, leadsTo, documents.containers])
    kept.clear();
  for (const said of [busy, refused, full, fixed, readOnly, alone, away, approved, notAllowed])
    said.clear();
  ops.length = 0;
  writes.mockClear();
  adopted = false;
  Object.assign(calls, { made: 0, at: 0, seen: () => undefined });
  Object.assign(waste, { bytes: 0, of: 1_000_000 });
}
