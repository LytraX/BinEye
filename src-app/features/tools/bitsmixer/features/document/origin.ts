/**
 * An embedded source's file (bitsmixer-sources.md 2.1, 7): the `origin` a source copied
 * into the sheet keeps (the file a File node embedded, the link it was embedded from, the file an
 * Input loaded), read again for *Update from the file* and *Link to this file*.
 *
 * - **Reading an origin is reading a path from the sheet** (7.1): the host resolves it as it does
 *   a link (`resolve`), with the same approvals. A file the user picked in this app is approved as
 *   it's embedded (`recordOrigin`, as a link is when it's made); any other origin (a sheet from
 *   someone else, moved or copied) answers `awaiting-approval` without touching the disk, and the
 *   popover asks with the links' *Allow*. Network paths always ask (7.2), and refused paths stay
 *   refused: the host's rules, not the page's.
 * - **The web** has no paths: a Chromium pick keeps its handle in IndexedDB under (document,
 *   source), as a link's is, and reading it again asks the browser's permission on the click.
 *   Without a handle (Firefox, Safari, an Input's file input, a sheet from elsewhere) the action is
 *   *Pick again…*, the file chosen again.
 * - **Unchanged** means the same fingerprint (2.2): the same size and quick hash, and above the
 *   192 KiB the quick hash reads whole, the same modification time too.
 */
import { docFile } from '@shared/tools/bitsmixer/client/desktop';
import type { LinkedFileDoc, SourceDoc } from '@shared/format/bitsmixer/schema';
import { isFile } from '@shared/utils/is-file';
import { runtime } from '@/bitsmixer/engine/runtime';
import { inputFileLimit } from '@/bitsmixer/stores/bm-settings';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';
import type { Documents } from './document';
import { QUICK_WHOLE_BYTES } from './embed-limits';
import { linkedFileValue, noteLinkCopy, parentDir, relativePath } from './links';
import * as vs from './vscode-host';
import { copyOpened } from './vscode-pick';
import * as web from './web-storage';

/** What an origin says of its file */
export interface OriginFacts {
  name: string;
  path: { absolute?: string; relative?: string; platform?: string } | null;
  fingerprint: { size: number | null; mtime: string | null; quick: string | null };
}

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** A source's origin, when it has one (an embedded or typed source that came from a file) */
export function originFacts(ref: SourceDoc): OriginFacts | null {
  const r = ref as { kind?: string; mode?: string; name?: unknown; origin?: unknown };
  if (r.mode === 'linked') return null;
  if (r.kind !== 'file' && r.kind !== 'data') return null;
  const o = r.origin && typeof r.origin === 'object' ? (r.origin as Record<string, unknown>) : null;
  if (!o) return null;
  const name = str(o.name) ?? str(r.name);
  if (!name) return null;
  const p = o.path && typeof o.path === 'object' ? (o.path as Record<string, unknown>) : null;
  const path: Record<string, string> = {};
  for (const k of ['absolute', 'relative', 'platform'] as const) {
    const v = p ? str(p[k]) : null;
    if (v) path[k] = v;
  }
  const fp =
    o.fingerprint && typeof o.fingerprint === 'object'
      ? (o.fingerprint as Record<string, unknown>)
      : {};
  return {
    name,
    path: path.absolute || path.relative ? path : null,
    fingerprint: {
      size: num(fp.size) ?? num(o.size),
      mtime: str(fp.mtime),
      quick: str(fp.quick),
    },
  };
}

/** Whether the file as it is now has the bytes the origin recorded (2.2's fingerprint) */
export function sameAsOrigin(
  fp: OriginFacts['fingerprint'],
  now: { size: number; mtime: string | null; quick: string }
): boolean {
  if (fp.size === null || fp.quick === null) return false;
  if (fp.size !== now.size || fp.quick !== now.quick) return false;
  if (now.size <= QUICK_WHOLE_BYTES) return true;
  return fp.mtime !== null && fp.mtime === now.mtime;
}

/** The file as read again, for the engine */
interface Read {
  kind: 'read';
  file: string;
  size: number;
  mtime: string | null;
  quick: string;
  /** Its real path (the desktop, VS Code) */
  path: string | null;
  /** VS Code: the copy in the editor's folder */
  copy?: string;
  vscodeFile?: string;
  handle?: FileSystemFileHandle;
}

/** What a step answered: done, a question for the user, or why not */
export type OriginOutcome =
  | { kind: 'done'; note: 'updated' | 'unchanged' | 'linked' }
  | { kind: 'cancelled' }
  | {
      kind: 'ask';
      /** read: the links' Allow (7.1); differs: the file isn't what was embedded */
      ask: 'read' | 'readNetwork' | 'readReal' | 'differs';
      path: string;
      real?: string;
      /** The user's yes */
      proceed: () => Promise<OriginOutcome>;
    }
  | { kind: 'failed'; key: string; values: Record<string, string | number> };

type ReadResult =
  | Read
  | Extract<OriginOutcome, { kind: 'failed' } | { kind: 'cancelled' }>
  | { kind: 'approve'; path: string; network: boolean; real?: string };

function docs(): Promise<Documents> {
  return import('./document').then(m => m.documents);
}

function failed(key: string, values: Record<string, string | number> = {}): ReadResult {
  return { kind: 'failed', key, values };
}

/** A resolve that didn't open the file, in the popover's words */
function notRead(r: Record<string, unknown>, name: string): ReadResult {
  const state = String(r.state);
  const why = typeof r.why === 'string' ? r.why : '';
  const path = typeof r.path === 'string' ? r.path : name;
  if (state === 'awaiting-approval') {
    if (r.restricted === true) return failed('restricted', { path });
    return {
      kind: 'approve',
      path,
      network: r.network === true,
      ...(typeof r.real === 'string' ? { real: r.real } : {}),
    };
  }
  if (state === 'missing') {
    const tried = Array.isArray(r.tried) ? (r.tried as string[]).join(' or ') : '';
    return tried ? failed('missing', { name, tried }) : failed('missingNowhere', { name });
  }
  if (state === 'blocked')
    return failed(
      `blocked.${why === 'virus' || why === 'locked' || why === 'uncHost' ? why : 'denied'}`,
      { name }
    );
  if (state === 'unsupported-here') return failed(`unsupported.${why || 'noPath'}`, { name, path });
  return failed('raw', { text: typeof r.reason === 'string' ? r.reason : state });
}

/** The ref the host resolves: the origin's name and path, as a link's */
function refOf(o: OriginFacts): { name: string; path: Record<string, string> } {
  return { name: o.name, path: { ...(o.path ?? {}) } as Record<string, string> };
}

/** Reads the origin's file again through the host (nothing before its rules allow it) */
async function readOrigin(id: string, o: OriginFacts, d: Documents): Promise<ReadResult> {
  const client = await runtime.ensureClient();
  if (d.host === 'desktop') {
    if (!o.path) return failed('origin.noPath', { name: o.name });
    const r = await docFile(globalThis, {
      op: 'resolve',
      doc: d.docId,
      docPath: useDocStore.getState().path ?? '',
      ref: refOf(o),
    });
    if (String(r.state) !== 'ready') return notRead(r, o.name);
    const file = String(r.file);
    return {
      kind: 'read',
      file,
      size: Number(r.size),
      mtime: typeof r.mtime === 'string' ? r.mtime : null,
      quick: (await client.fileQuick(file)).quick,
      path: typeof r.real === 'string' ? r.real : typeof r.path === 'string' ? r.path : null,
    };
  }
  if (d.host === 'vscode') {
    if (!o.path) return failed('origin.noPath', { name: o.name });
    const r = await vs.request({ op: 'resolve', doc: d.docId, ref: refOf(o) });
    if (String(r.state) !== 'ready') return notRead(r, o.name);
    const size = Number(r.size);
    const { handle, name } = await copyOpened({ token: String(r.token), size }, 'origin');
    const file = (await client.openFile(handle)).file;
    return {
      kind: 'read',
      file,
      size,
      mtime: typeof r.mtime === 'string' ? r.mtime : null,
      quick: (await client.fileQuick(file)).quick,
      path: typeof r.real === 'string' ? r.real : typeof r.path === 'string' ? r.path : null,
      copy: name,
      vscodeFile: String(r.token),
    };
  }
  // The web: the handle kept at the pick, with the browser's permission (the click's gesture)
  const kept = await web.getLinkHandle(d.docId, id, o);
  if (!kept?.known) return pickWeb();
  const h = kept.handle;
  const perm = h as FileSystemFileHandle & {
    queryPermission?(o: { mode: string }): Promise<PermissionState>;
    requestPermission?(o: { mode: string }): Promise<PermissionState>;
  };
  let p = perm.queryPermission ? await perm.queryPermission({ mode: 'read' }) : 'granted';
  if (p !== 'granted' && perm.requestPermission) p = await perm.requestPermission({ mode: 'read' });
  if (p !== 'granted') return failed('needsPermission', { name: o.name });
  let f: File;
  try {
    f = await h.getFile();
  } catch (error) {
    return (error as Error).name === 'NotFoundError'
      ? failed('missingNowhere', { name: o.name })
      : failed('raw', { text: String(error) });
  }
  return webRead(f, h);
}

async function webRead(f: File, handle?: FileSystemFileHandle): Promise<Read> {
  const client = await runtime.ensureClient();
  const file = (await client.openFile(f)).file;
  return {
    kind: 'read',
    file,
    size: f.size,
    mtime: new Date(f.lastModified).toISOString(),
    quick: (await client.fileQuick(file)).quick,
    path: null,
    ...(handle ? { handle } : {}),
  };
}

/** The web without a handle: the file chosen again (Pick again…) */
async function pickWeb(): Promise<ReadResult> {
  const w = window as unknown as {
    showOpenFilePicker?: (o?: unknown) => Promise<FileSystemFileHandle[]>;
  };
  if (w.showOpenFilePicker) {
    try {
      const [handle] = await w.showOpenFilePicker({ multiple: false });
      return webRead(await handle.getFile(), handle);
    } catch {
      return { kind: 'cancelled' };
    }
  }
  const file = await new Promise<File | null>(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
  return file ? webRead(file) : { kind: 'cancelled' };
}

/** The links' Allow for the origin's path: approved for this document (a network one: the session) */
export async function allowPath(path: string, real?: string): Promise<void> {
  const d = await docs();
  if (d.host === 'vscode') {
    await vs.request({ op: 'allow', doc: d.docId, path, ...(real ? { real } : {}) });
  } else if (d.host === 'desktop') {
    await docFile(globalThis, {
      op: 'allow',
      doc: d.docId,
      docPath: useDocStore.getState().path ?? '',
      path,
      ...(real ? { real } : {}),
    });
  }
}

/** Reads the origin; a path not approved becomes the question, and the user's yes reads it */
async function withRead(
  id: string,
  then: (read: Read, s: SourceRuntime, o: OriginFacts, d: Documents) => Promise<OriginOutcome>
): Promise<OriginOutcome> {
  const s = useSourceStore.getState().sources[id];
  const o = s && originFacts(s.ref);
  if (!s || !o) return { kind: 'cancelled' };
  const d = await docs();
  const r = await readOrigin(id, o, d);
  if (r.kind === 'approve') {
    return {
      kind: 'ask',
      ask: r.real ? 'readReal' : r.network ? 'readNetwork' : 'read',
      path: r.path,
      ...(r.real ? { real: r.real } : {}),
      proceed: async () => {
        await allowPath(r.path, r.real);
        return withRead(id, then);
      },
    };
  }
  if (r.kind !== 'read') return r;
  return then(r, s, o, d);
}

/** The engine's file of a read nobody kept (unchanged, or the user said no) */
async function dropRead(r: Read): Promise<void> {
  const client = await runtime.ensureClient();
  await client.closeFile(r.file).catch(() => undefined);
  if (r.copy) await web.removeEditorEntry(r.copy);
}

/** The origin after a read: where, how large, when, and its fingerprint */
function nextOrigin(s: SourceRuntime, o: OriginFacts, r: Read): Record<string, unknown> {
  const old = (s.ref as { origin?: Record<string, unknown> }).origin ?? {};
  return {
    ...old,
    name: o.name,
    size: r.size,
    loadedAt: new Date().toISOString(),
    fingerprint: { size: r.size, mtime: r.mtime, quick: r.quick },
  };
}

/**
 * Update from the file: the origin read again and embedded as a new entry (the old one goes at
 * the next compaction, 2.5); the origin kept; what reads the source runs again. The same bytes:
 * "The file hasn't changed", and nothing changes.
 */
export function updateFromFile(id: string): Promise<OriginOutcome> {
  return withRead(id, async (r, s, o, d) => {
    if (sameAsOrigin(o.fingerprint, r)) {
      await dropRead(r);
      return { kind: 'done', note: 'unchanged' };
    }
    const ref = s.ref as Record<string, unknown> & { kind: string };
    const kind = ref.kind === 'file' ? 'file' : 'data';
    if (kind === 'data' && r.size > inputFileLimit()) {
      await dropRead(r);
      return { kind: 'failed', key: 'origin.tooLarge', values: { name: o.name } };
    }
    const name = typeof ref.name === 'string' && ref.name ? ref.name : o.name;
    const next = d.embedFile(id, r.file, name, r.size, kind);
    // An Input keeps its editor's look; its edits went with the old bytes
    const look =
      kind === 'data'
        ? {
            ...(typeof ref.form === 'string' ? { form: ref.form } : {}),
            ...(typeof ref.encoding === 'string' ? { encoding: ref.encoding } : {}),
          }
        : {};
    if (d.host === 'web' && r.handle)
      await web.putLinkHandle(d.docId, id, { name: o.name, fingerprint: r }, r.handle);
    useSourceStore.getState().put(id, {
      ...next,
      ref: { ...next.ref, ...look, origin: nextOrigin(s, o, r) } as SourceDoc,
    });
    return { kind: 'done', note: 'updated' };
  });
}

/**
 * Link to this file: the origin becomes the source's link (Reload, changed, Always reload). When
 * the file isn't what was embedded, the user says so first ("The file changed since it was
 * embedded…"). The embedded entry goes at the next compaction.
 */
export function linkToOrigin(id: string): Promise<OriginOutcome> {
  return withRead(id, async (r, s, o, d) => {
    const link = async (): Promise<OriginOutcome> => {
      const docPath = useDocStore.getState().path;
      const windows = /win/i.test(navigator.platform || navigator.userAgent);
      const absolute = r.path ?? o.path?.absolute ?? null;
      const relative =
        docPath && absolute ? relativePath(parentDir(docPath), absolute, windows) : null;
      const old = (s.ref as { origin?: { follow?: unknown } }).origin;
      const ref: LinkedFileDoc = {
        id,
        kind: 'file',
        kindVersion: 1,
        mode: 'linked',
        name: o.name,
        ...(absolute
          ? {
              path: {
                ...(relative ? { relative } : {}),
                absolute,
                platform: windows ? 'windows' : 'posix',
              },
            }
          : {}),
        fingerprint: { size: r.size, mtime: r.mtime, quick: r.quick, content: null },
        follow: typeof old?.follow === 'string' ? old.follow : 'snapshot',
      };
      const input = await linkedFileValue(r.file);
      d.forget(id);
      if (r.copy) noteLinkCopy(id, r.copy);
      if (d.host === 'web' && r.handle) await web.putLinkHandle(d.docId, id, ref, r.handle);
      useSourceStore.getState().put(id, {
        ref,
        state: 'ready',
        ...input,
        size: r.size,
        ...(r.path ? { resolvedPath: r.path } : {}),
        ...(r.vscodeFile ? { vscodeFile: r.vscodeFile } : {}),
      });
      return { kind: 'done', note: 'linked' };
    };
    if (sameAsOrigin(o.fingerprint, r)) return link();
    return {
      kind: 'ask',
      ask: 'differs',
      path: r.path ?? o.name,
      proceed: link,
    };
  });
}

/**
 * A file the user just picked and embedded (a File node up to 16 MiB, an Input's Load file…):
 * its origin's fingerprint, and the approval of its path for this document, as a link the user
 * makes is approved when it's made (7.1). The web keeps the Chromium handle instead.
 */
export async function recordOrigin(
  id: string,
  file: string,
  picked: {
    name: string;
    source: unknown;
    path?: string;
    mtime?: string;
    handle?: FileSystemFileHandle | null;
  }
): Promise<{ size: number; mtime: string | null; quick: string } | null> {
  try {
    const d = await docs();
    const client = await runtime.ensureClient();
    const q = await client.fileQuick(file);
    let mtime: string | null = null;
    if (d.host === 'desktop' && typeof picked.source === 'string') {
      const docPath = useDocStore.getState().path ?? '';
      await docFile(globalThis, {
        op: 'linkCreated',
        doc: d.docId,
        docPath,
        path: picked.source,
      });
      const st = await docFile(globalThis, {
        op: 'stat',
        doc: d.docId,
        docPath,
        path: picked.source,
      }).catch(() => null);
      mtime = st && typeof st.mtime === 'string' ? st.mtime : null;
    } else if (d.host === 'vscode' && picked.path) {
      await vs.request({ op: 'linkCreated', doc: d.docId, path: picked.path });
      mtime = picked.mtime ?? null;
    } else if (isFile(picked.source)) {
      mtime = new Date(picked.source.lastModified).toISOString();
      const facts = { name: picked.name, fingerprint: q };
      if (picked.handle) await web.putLinkHandle(d.docId, id, facts, picked.handle);
    }
    return { size: q.size, mtime, quick: q.quick };
  } catch (error) {
    // The pick works without it: the origin then asks once, as another sheet's would
    console.warn('The picked file’s origin:', error);
    return null;
  }
}
