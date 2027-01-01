/**
 * Linked sources (bitsmixer-sources.md 2.2 to 3.3, 6, 7; DOCUMENT.md "Sources"): making a link,
 * resolving it, its states, the checks on focus, and the user's actions on them.
 *
 * - The desktop resolves through its host (`__bmDocFile` resolve): the host checks section 7's
 *   rules, asks nothing of the disk for a link the user hasn't approved, and opens the file for
 *   the engine. The engine never sees a path.
 * - The web keeps Chromium's file handles in IndexedDB, keyed by (document, source); a handle's
 *   permission is `prompt` after a reload (needs-permission, Grant). Firefox and Safari have no
 *   handles: a link there is "Pick again" after a reload, and Firefox copies a picked file into
 *   the origin's private file system at once (its `File` reads changed bytes under stale
 *   metadata, 2.4).
 * - VS Code resolves through its extension (`resolve`, the same rules as the desktop's, ported:
 *   `@shared/tools/bitsmixer/links/rules`), and the file it lets through is copied into the editor's
 *   private file system for the engine (vscode-pick.ts). In Restricted Mode every link waits.
 * - A link's reference changes only when the user accepts new data (Reload, Locate, Embed); a link
 *   that breaks is written back as it was read (3.3).
 */
import { docFile } from '@shared/tools/bitsmixer/client/desktop';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmFileRef } from '@shared/tools/bitsmixer/client/types';
import {
  isKnownSourceDoc,
  type EmbeddedFileDoc,
  type LinkedFileDoc,
  type SourceDoc,
} from '@shared/format/bitsmixer/schema';
import type { DesktopBindings } from '@shared/host/bindings';
import { focusedWindow } from '@ui/owner-window';
import { pickSaveFile } from '@utils/dialog-folders';
import { SaidError } from '@/bitsmixer/features/save/save-value';
import { closeUnread } from '@/bitsmixer/engine/close-unread';
import { runtime } from '@/bitsmixer/engine/runtime';
import type { PickedFile } from '@/bitsmixer/engine/files';
import { unsetSourceEverywhere } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { rewriteHistorySource, sameValue } from '@/bitsmixer/stores/history';
import { baseName } from '@shared/utils/path';
import { isFile } from '@shared/utils/is-file';
import type { Documents } from './document';
import { removePicked } from '@utils/remove-picked';
import { sayLeftBeside } from '@utils/save-left';
import * as web from './web-storage';
import * as vs from './vscode-host';
import i18n from 'i18next';
import {
  copyOpened,
  copyPicked,
  copyPickedAgain,
  pickInVscode,
  type VscodeOpened,
} from './vscode-pick';
import { EMBED_CONFIRM_BYTES, EMBED_HARD_MAX_BYTES, QUICK_WHOLE_BYTES } from './embed-limits';

/** Sources whose links the user chose not to read this session (Don't read) */
const notRead = new Set<string>();

/** VS Code: whether the workspace is trusted (Restricted Mode reads no link) */
let trusted = true;
export function setTrusted(t: boolean): void {
  trusted = t;
}

export function isTrusted(): boolean {
  return trusted;
}

/** VS Code: each link's copy in the editor's folder (its name), replaced at a Reload */
const copies = new Map<string, string>();
/** The engine's files of the copies that went: an undo can bring back a link that read one */
const gone = new Set<string>();

async function dropCopy(id: string): Promise<void> {
  const name = copies.get(id);
  copies.delete(id);
  const s = useSourceStore.getState().sources[id];
  if (s?.file && name) {
    const client = await runtime.ensureClient();
    await client.closeFile(s.file).catch(() => undefined);
    gone.add(s.file);
  }
  if (name) await web.removeEditorEntry(name);
}

/** VS Code: a copy made elsewhere (an embedded source's origin, read again) is the link's now */
export function noteLinkCopy(id: string, name: string): void {
  copies.set(id, name);
}

/** VS Code: a link the extension opened, copied in and opened for the engine */
async function vsLinkFile(id: string, o: { token: string; size: number }): Promise<string> {
  await dropCopy(id);
  const { handle, name } = await copyOpened(o, 'link');
  copies.set(id, name);
  const client = await runtime.ensureClient();
  return (await client.openFile(handle)).file;
}

export function isLinked(ref: SourceDoc): ref is LinkedFileDoc {
  return isKnownSourceDoc(ref) && ref.kind === 'file' && ref.mode === 'linked';
}

/** An Input's value with edits over its entry, not yet written into one */
function hasPatch(id: string): boolean {
  const v = useSourceStore.getState().sources[id]?.value as { patch?: unknown[] } | null;
  return !!v?.patch?.length;
}

function docs(): Promise<Documents> {
  return import('./document').then(m => m.documents);
}

export async function linkedFileValue(file: string) {
  const client = await runtime.ensureClient();
  return { file, value: { file }, fileStamp: await client.fileStamp(file) };
}

export const platformName = (): 'windows' | 'posix' =>
  /win/i.test(navigator.platform || navigator.userAgent) ? 'windows' : 'posix';

/** A path relative to a folder, with '/' separators; null when they share no root */
export function relativePath(dir: string, path: string, windows: boolean): string | null {
  const split = (p: string) => p.split(windows ? /[\\/]+/ : /\/+/).filter(Boolean);
  const a = split(dir);
  const b = split(path);
  const same = (x: string, y: string) => (windows ? x.toLowerCase() === y.toLowerCase() : x === y);
  if (!a.length || !b.length || !same(a[0], b[0])) return null;
  let i = 0;
  while (i < a.length && i < b.length - 1 && same(a[i], b[i])) i++;
  return [...Array<string>(a.length - i).fill('..'), ...b.slice(i)].join('/');
}

export function parentDir(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i > 0 ? p.slice(0, i) : p;
}

/** A link as read: resolved after the sheet shows, never before */
export function linkedRuntime(ref: SourceDoc): SourceRuntime {
  const size = (ref as LinkedFileDoc).fingerprint?.size ?? null;
  return { ref, state: 'resolving', value: null, size };
}

/** Firefox's copy of a picked file into OPFS (2.4): a snapshot by construction */
async function copyIntoOpfs(file: File): Promise<FileSystemFileHandle> {
  const h = await web.pickedHandle();
  const w = await h.createWritable();
  await file.stream().pipeTo(w);
  return h;
}

/** Firefox: no handles, and a picked File isn't a snapshot (2.4) */
function needsCopy(): boolean {
  return !web.hasFilePickers() && /firefox/i.test(navigator.userAgent);
}

/** A link the user makes by picking a file above the automatic embedding setting */
export async function linkPicked(
  id: string,
  file: BmFileRef,
  picked: PickedFile
): Promise<SourceRuntime> {
  const client = await runtime.ensureClient();
  const d = await docs();
  const quick = await client.fileQuick(file.file);
  let mtime: string | null = null;
  let path: LinkedFileDoc['path'];
  let opened = file.file;
  if (d.host === 'vscode' && picked.path) {
    const abs = picked.path;
    const docPath = useDocStore.getState().path;
    const relative = docPath
      ? relativePath(parentDir(docPath), abs, platformName() === 'windows')
      : null;
    path = { ...(relative ? { relative } : {}), absolute: abs, platform: platformName() };
    // The user's own link (the extension's dialog gave it) is approved as it's made (7.1)
    await vs.request({ op: 'linkCreated', doc: d.docId, path: abs });
    mtime = picked.mtime ?? null;
  } else if (typeof picked.source === 'string') {
    const abs = picked.source;
    const docPath = useDocStore.getState().path;
    const relative = docPath
      ? relativePath(parentDir(docPath), abs, platformName() === 'windows')
      : null;
    path = { ...(relative ? { relative } : {}), absolute: abs, platform: platformName() };
    // The user's own link is approved as it's made (7.1)
    await docFile(globalThis, {
      op: 'linkCreated',
      doc: d.docId,
      docPath: docPath ?? '',
      path: abs,
    });
    const st = await docFile(globalThis, {
      op: 'stat',
      doc: d.docId,
      docPath: docPath ?? '',
      path: abs,
    }).catch(() => null);
    mtime = st && typeof st.mtime === 'string' ? st.mtime : null;
  } else if (isFile(picked.source)) {
    mtime = new Date(picked.source.lastModified).toISOString();
    if (needsCopy()) {
      const h = await copyIntoOpfs(picked.source);
      opened = (await client.openFile(h)).file;
    }
  }
  const made: LinkedFileDoc = {
    id,
    kind: 'file',
    kindVersion: 1,
    mode: 'linked',
    name: picked.name,
    ...(path ? { path } : {}),
    fingerprint: { size: file.size, mtime, quick: quick.quick, content: null },
    follow: 'snapshot',
  };
  // The same file as it was: the reference the undo steps know, which a newer time is told to
  const was = linkOf(id);
  const ref = was && sameValue(was, made) ? was : made;
  if (d.host === 'web' && picked.handle) await web.putLinkHandle(d.docId, id, ref, picked.handle);
  return {
    ref,
    state: 'ready',
    ...(await linkedFileValue(opened)),
    size: file.size,
    ...(typeof picked.source === 'string' ? { resolvedPath: picked.source } : {}),
    ...(picked.path ? { resolvedPath: picked.path } : {}),
    ...(picked.vscodeFile ? { vscodeFile: picked.vscodeFile } : {}),
  };
}

/**
 * At a Save As on the desktop: each link's path relative to the sheet's new folder (so the sheet
 * moved with its data still finds it). Approving is the host's: the document's approvals follow it
 * to the new file (`approvalsCopy`, after the save), and nothing is approved here.
 */
export function relink(docPath: string): void {
  const windows = platformName() === 'windows';
  for (const [id, s] of Object.entries(useSourceStore.getState().sources)) {
    if (!isLinked(s.ref)) continue;
    const abs = s.resolvedPath ?? s.ref.path?.absolute;
    if (!abs) continue;
    const relative = relativePath(parentDir(docPath), abs, windows);
    if (!relative || relative === s.ref.path?.relative) continue;
    useSourceStore.getState().patch(id, {
      ref: { ...s.ref, path: { ...s.ref.path, relative, absolute: abs, platform: platformName() } },
    });
  }
}

/** A link by the place its file was found at, for a document in another folder */
export function linkAsFound({ ref, resolvedPath }: SourceRuntime): SourceDoc {
  if (!isLinked(ref) || !resolvedPath) return ref;
  return { ...ref, path: { ...ref.path, absolute: resolvedPath, platform: platformName() } };
}

/**
 * Resolves every link of the document (in the background, after the sheet shows). `again`: the
 * links Restricted Mode held back too, once the folder is trusted.
 */
export async function resolveAll(o: { again?: boolean } = {}): Promise<void> {
  if (o.again) {
    for (const [id, s] of Object.entries(useSourceStore.getState().sources)) {
      if (isLinked(s.ref) && s.state === 'awaiting-approval' && s.detail === 'restricted') {
        useSourceStore.getState().patch(id, { state: 'resolving', detail: undefined });
      }
    }
  }
  const sources = useSourceStore.getState().sources;
  await Promise.all(
    Object.entries(sources)
      .filter(
        ([, s]) => isLinked(s.ref) && (s.state === 'resolving' || (!!s.file && gone.has(s.file)))
      )
      .map(([id]) => resolveOne(id).catch(error => fail(id, error)))
  );
}

function fail(id: string, error: unknown): void {
  useSourceStore.getState().patch(id, {
    state: 'error',
    value: null,
    detail: error instanceof Error ? error.message : String(error),
  });
}

/** Whether the fingerprint says the same file: size and time, else the quick hash */
async function sameFile(
  ref: LinkedFileDoc,
  file: string,
  size: number,
  mtime: string | null
): Promise<boolean> {
  if (size !== ref.fingerprint.size) return false;
  if (ref.fingerprint.mtime && mtime && ref.fingerprint.mtime === mtime) return true;
  if (!ref.fingerprint.quick) return true;
  const client = await runtime.ensureClient();
  return (await client.fileQuick(file)).quick === ref.fingerprint.quick;
}

/**
 * What was found of a link. A file with the same contents and another time is the link's: the new
 * time is remembered with it, which is no change of the document's
 */
function setFound(
  d: Documents,
  id: string,
  ref: LinkedFileDoc,
  found: Partial<SourceRuntime>,
  mtime: string | null
): void {
  const { fingerprint } = ref;
  if (found.state !== 'ready' || !mtime || mtime === fingerprint.mtime)
    return useSourceStore.getState().patch(id, found);
  d.withoutEdits(() => {
    const newer = { ...ref, fingerprint: { ...fingerprint, mtime } };
    useSourceStore.getState().patch(id, { ...found, ref: newer });
    const now = useSourceStore.getState().sources[id];
    if (now) rewriteHistorySource(ref, now);
  });
}

/**
 * Whether the user gave the link a file while its old place was looked at: the dialog's end is the
 * window's focus, which looks for the missing links again
 */
function givenMeanwhile(id: string, was: SourceRuntime): boolean {
  const now = useSourceStore.getState().sources[id];
  return now !== was && now?.state === 'ready';
}

/** One link: its state now (nothing is read before the host's rules allow it) */
export async function resolveOne(id: string): Promise<void> {
  const store = useSourceStore.getState();
  const s = store.sources[id];
  if (!s || !isLinked(s.ref)) return;
  const ref = s.ref;
  const d = await docs();
  if (notRead.has(id)) {
    store.patch(id, { state: 'awaiting-approval', value: null });
    return;
  }
  if (d.host === 'vscode') {
    try {
      await resolveVscode(id, ref, d);
    } catch (error) {
      if (!(error instanceof vs.VscodeHostError) || error.code !== 'timeout') throw error;
      if (useSourceStore.getState().sources[id] === s) {
        store.patch(id, { state: 'missing', value: null, detail: 'resolveTimeout' });
      }
    }
    return;
  }
  if (d.host === 'desktop') {
    const r = await docFile(globalThis, {
      op: 'resolve',
      doc: d.docId,
      docPath: useDocStore.getState().path ?? '',
      ref: { name: ref.name, path: ref.path ?? {} },
    });
    if (givenMeanwhile(id, s)) return;
    const state = String(r.state);
    const path = typeof r.path === 'string' ? r.path : undefined;
    if (state === 'ready') {
      const file = String(r.file);
      const size = Number(r.size);
      const mtime = typeof r.mtime === 'string' ? r.mtime : null;
      const same = await sameFile(ref, file, size, mtime);
      const input = same ? await linkedFileValue(file) : { value: null, fileStamp: undefined };
      const found: Partial<SourceRuntime> = {
        state: same ? 'ready' : 'changed',
        ...input,
        size: same ? size : ref.fingerprint.size,
        file,
        resolvedPath: typeof r.real === 'string' ? r.real : path,
        network: r.network === true,
        now: same ? undefined : { size, mtime },
        detail: undefined,
      };
      setFound(d, id, ref, found, mtime);
      return;
    }
    let detail: string | undefined;
    if (state === 'awaiting-approval')
      detail = typeof r.real === 'string' ? `real:${r.real}` : undefined;
    else if (typeof r.why === 'string') detail = r.why;
    else if (Array.isArray(r.tried)) detail = (r.tried as string[]).join('\n');
    useSourceStore.getState().patch(id, {
      state: state as SourceRuntime['state'],
      value: null,
      resolvedPath: path,
      network: r.network === true,
      detail,
    });
    return;
  }
  // The web: Chromium's handle, if this browser kept one
  const kept = await web.getLinkHandle(d.docId, id, ref);
  if (!kept) {
    useSourceStore
      .getState()
      .patch(id, { state: 'unsupported-here', value: null, detail: 'pickAgain' });
    return;
  }
  const perm = kept.handle as FileSystemFileHandle & {
    queryPermission?(o: { mode: string }): Promise<PermissionState>;
  };
  const p = perm.queryPermission ? await perm.queryPermission({ mode: 'read' }) : 'granted';
  if (p !== 'granted') {
    useSourceStore.getState().patch(id, { state: 'needs-permission', value: null });
    return;
  }
  await openHandle(d, id, ref, kept);
}

/** The path fields the extension takes: strings only */
function refPath(ref: LinkedFileDoc): { relative?: string; absolute?: string; platform?: string } {
  const p = ref.path ?? {};
  return {
    ...(p.relative ? { relative: p.relative } : {}),
    ...(p.absolute ? { absolute: p.absolute } : {}),
    ...(p.platform ? { platform: p.platform } : {}),
  };
}

/**
 * VS Code: the extension resolves the link (nothing is read before the rules allow it); a ready
 * one that has the fingerprint's size is copied in, then compared (its time, else its quick hash)
 */
async function resolveVscode(id: string, ref: LinkedFileDoc, d: Documents): Promise<void> {
  const was = useSourceStore.getState().sources[id];
  const r = await vs.request({
    op: 'resolve',
    doc: d.docId,
    ref: { name: ref.name, path: refPath(ref) },
  });
  if (givenMeanwhile(id, was)) return;
  const state = String(r.state);
  const path = typeof r.path === 'string' ? r.path : undefined;
  if (state === 'ready') {
    const token = String(r.token);
    const size = Number(r.size);
    const mtime = typeof r.mtime === 'string' ? r.mtime : null;
    const real = typeof r.real === 'string' ? r.real : path;
    if (size !== ref.fingerprint.size) {
      // Changed: nothing is copied until the user reloads it
      void vs.request({ op: 'close', token }).catch(() => undefined);
      useSourceStore.getState().patch(id, {
        state: 'changed',
        value: null,
        resolvedPath: real,
        network: r.network === true,
        now: { size, mtime },
        detail: undefined,
      });
      return;
    }
    const file = await vsLinkFile(id, { token, size });
    const same = await sameFile(ref, file, size, mtime);
    const input = same ? await linkedFileValue(file) : { value: null, fileStamp: undefined };
    const found: Partial<SourceRuntime> = {
      state: same ? 'ready' : 'changed',
      ...input,
      size: same ? size : ref.fingerprint.size,
      file,
      vscodeFile: token,
      resolvedPath: real,
      network: r.network === true,
      now: same ? undefined : { size, mtime },
      detail: undefined,
    };
    setFound(d, id, ref, found, mtime);
    return;
  }
  let detail: string | undefined;
  if (state === 'awaiting-approval') {
    detail =
      r.restricted === true
        ? 'restricted'
        : typeof r.real === 'string'
          ? `real:${r.real}`
          : undefined;
  } else if (typeof r.why === 'string') detail = r.why;
  else if (Array.isArray(r.tried)) detail = (r.tried as string[]).join('\n');
  useSourceStore.getState().patch(id, {
    state: state as SourceRuntime['state'],
    value: null,
    resolvedPath: path,
    network: r.network === true,
    detail,
  });
}

async function openHandle(
  d: Documents,
  id: string,
  ref: LinkedFileDoc,
  { handle, known }: { handle: FileSystemFileHandle; known: boolean }
): Promise<void> {
  let file: File;
  try {
    file = await handle.getFile();
  } catch (error) {
    const missing = (error as Error).name === 'NotFoundError';
    useSourceStore.getState().patch(id, {
      state: missing ? 'missing' : 'error',
      value: null,
      detail: missing ? undefined : String(error),
    });
    return;
  }
  const client = await runtime.ensureClient();
  const opened = await client.openFile(file);
  const mtime = new Date(file.lastModified).toISOString();
  const same = await sameFile(ref, opened.file, file.size, mtime);
  if (!known) {
    if (!same) {
      await client.closeFile(opened.file).catch(() => undefined);
      return useSourceStore
        .getState()
        .patch(id, { state: 'unsupported-here', value: null, detail: 'pickAgain' });
    }
    await web.putLinkHandle(d.docId, id, ref, handle);
  }
  const input = same ? await linkedFileValue(opened.file) : { value: null, fileStamp: undefined };
  const found: Partial<SourceRuntime> = {
    state: same ? 'ready' : 'changed',
    ...input,
    file: opened.file,
    size: same ? file.size : ref.fingerprint.size,
    now: same ? undefined : { size: file.size, mtime },
    detail: undefined,
  };
  setFound(d, id, ref, found, mtime);
}

// ---- change detection on focus (3.1 (b)) ----------------------------------------------------------

let checking: Promise<void> | null = null;
let focusing: Promise<void> | null = null;

/**
 * On focus: join the ready-link check, and look again for the links that were missing, and for the
 * changed ones that may have their contents back.
 */
export function focusCheck(): Promise<void> {
  if (focusing) return focusing;
  const away = Object.entries(useSourceStore.getState().sources).filter(
    ([, s]) =>
      isLinked(s.ref) &&
      (s.state === 'missing' ||
        (s.state === 'changed' && mayBeSame(s.ref, s.now?.size ?? s.ref.fingerprint.size)))
  );
  focusing = checkLinksAfterRun()
    .then(async () => {
      for (const [id, source] of away) {
        if (useSourceStore.getState().sources[id] === source) {
          await resolveOne(id).catch(() => undefined);
        }
      }
    })
    .finally(() => {
      focusing = null;
    });
  return focusing;
}

/** VS Code serves a private copy. Strips finishing together share a stat of each ready link. */
export function checkLinksAfterRun(): Promise<void> {
  return (checking ??= checkLinks().finally(() => {
    checking = null;
  }));
}

/**
 * Whether a file of the same size and another time may hold the same contents, which reading it
 * tells: only up to where the quick hash covers the whole file
 */
const mayBeSame = ({ fingerprint: { size, quick } }: LinkedFileDoc, now: number) =>
  now === size && now <= QUICK_WHOLE_BYTES && !!quick;

async function checkLinks(): Promise<void> {
  const d = await docs();
  for (const [id, s] of Object.entries(useSourceStore.getState().sources)) {
    if (!isLinked(s.ref) || s.state !== 'ready') continue;
    const fp = s.ref.fingerprint;
    if (d.host === 'desktop' || d.host === 'vscode') {
      if (!s.resolvedPath) continue;
      const st =
        d.host === 'vscode'
          ? await vs.request({ op: 'stat', doc: d.docId, path: s.resolvedPath }).catch(() => null)
          : await docFile(globalThis, {
              op: 'stat',
              doc: d.docId,
              docPath: useDocStore.getState().path ?? '',
              path: s.resolvedPath,
            }).catch(() => null);
      if (!st || useSourceStore.getState().sources[id] !== s) continue;
      const mtime = typeof st.mtime === 'string' ? st.mtime : null;
      if (st.exists !== true) {
        useSourceStore.getState().patch(id, { state: 'missing', value: null });
      } else if (Number(st.size) !== fp.size || (fp.mtime && mtime !== fp.mtime)) {
        if (mayBeSame(s.ref, Number(st.size))) await resolveOne(id).catch(e => fail(id, e));
        else
          useSourceStore
            .getState()
            .patch(id, { state: 'changed', value: null, now: { size: Number(st.size), mtime } });
      }
    } else {
      const kept = await web.getLinkHandle(d.docId, id, s.ref);
      if (!kept?.known) continue;
      try {
        const f = await kept.handle.getFile();
        if (useSourceStore.getState().sources[id] !== s) continue;
        const mtime = new Date(f.lastModified).toISOString();
        if (f.size === fp.size && mtime === fp.mtime) continue;
        if (mayBeSame(s.ref, f.size)) await openHandle(d, id, s.ref, kept);
        else
          useSourceStore
            .getState()
            .patch(id, { state: 'changed', value: null, now: { size: f.size, mtime } });
      } catch (error) {
        // Any other failure (the browser took its permission back) doesn't say the file is gone
        if ((error as Error).name !== 'NotFoundError') continue;
        if (useSourceStore.getState().sources[id] === s) {
          useSourceStore.getState().patch(id, { state: 'missing', value: null });
        }
      }
    }
  }
}

let installed = false;
/** The focus checks, once per page; `also`: another's, at the same times */
export function installFocusChecks(also: () => Promise<void>): void {
  if (installed) return;
  installed = true;
  const check = () => {
    void focusCheck();
    void also();
  };
  window.addEventListener('focus', check);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
}

// ---- the actions (3.2) --------------------------------------------------------------------------

/** Reload: the file as it is now becomes the link's data (its fingerprint is accepted) */
export async function reload(id: string): Promise<void> {
  const s = useSourceStore.getState().sources[id];
  if (!s || !isLinked(s.ref)) return;
  const client = await runtime.ensureClient();
  const d = await docs();
  let file: string | undefined;
  let vscodeFile: string | undefined;
  let size = s.now?.size ?? s.size ?? 0;
  let mtime = s.now?.mtime ?? null;
  let handle: FileSystemFileHandle | null = null;
  if (d.host === 'web') {
    const kept = await web.getLinkHandle(d.docId, id, s.ref);
    if (!kept?.known) return locate(id);
    ({ handle } = kept);
    const f = await handle.getFile();
    file = (await client.openFile(f)).file;
    size = f.size;
    mtime = new Date(f.lastModified).toISOString();
  } else if (d.host === 'vscode') {
    // A fresh copy of the file as it is now
    const r = await vs.request({
      op: 'resolve',
      doc: d.docId,
      ref: { name: s.ref.name, path: refPath(s.ref) },
    });
    if (r.state !== 'ready') return retry(id);
    size = Number(r.size);
    mtime = typeof r.mtime === 'string' ? r.mtime : mtime;
    vscodeFile = String(r.token);
    file = await vsLinkFile(id, { token: vscodeFile, size });
  } else {
    // A fresh handle: the host opens the file again (its stamp is new, so is the engine's key)
    const r = await docFile(globalThis, {
      op: 'resolve',
      doc: d.docId,
      docPath: useDocStore.getState().path ?? '',
      ref: { name: s.ref.name, path: s.ref.path ?? {} },
    });
    if (r.state !== 'ready') return retry(id);
    file = String(r.file);
    size = Number(r.size);
    mtime = typeof r.mtime === 'string' ? r.mtime : mtime;
  }
  const { quick } = await client.fileQuick(file);
  const input = await linkedFileValue(file);
  const found: Partial<SourceRuntime> = {
    state: 'ready',
    ...input,
    size,
    ...(vscodeFile ? { vscodeFile } : {}),
    now: undefined,
    detail: undefined,
  };
  const { fingerprint } = s.ref;
  if (size === fingerprint.size && quick === fingerprint.quick)
    return setFound(d, id, s.ref, found, mtime);
  const ref = { ...s.ref, fingerprint: { size, mtime, quick, content: null } };
  if (handle) await web.putLinkHandle(d.docId, id, ref, handle);
  useSourceStore.getState().patch(id, { ...found, ref });
}

/** A link's reference as it is now; null once it is something else, or gone */
function linkOf(id: string): LinkedFileDoc | null {
  const ref = useSourceStore.getState().sources[id]?.ref;
  return ref && isLinked(ref) ? ref : null;
}

/** A file the user picked, no link's yet */
interface ChosenFile {
  name: string;
  /** Whether it is the file the link had, by its size and its fingerprint */
  isFileOf(ref: LinkedFileDoc): Promise<boolean>;
  /**
   * Makes it the link's, opened for that link alone: several links may take it. One that isn't
   * the file the link had is used too, and says so in the popover
   */
  give(id: string, ref: LinkedFileDoc): Promise<void>;
  /** The links that take it have it: what was opened of it and is no link's closes */
  drop(): Promise<void>;
}

/** The link takes the file picked, made a link of its own by `linkPicked` */
function giveMade(id: string, ref: LinkedFileDoc, next: SourceRuntime): void {
  const different = (next.ref as LinkedFileDoc).fingerprint.quick !== ref.fingerprint.quick;
  useSourceStore.getState().put(id, { ...next, detail: different ? 'different' : undefined });
}

function chosenPath(path: string): ChosenFile {
  let opened: Promise<BmFileRef> | undefined;
  const open = () => runtime.ensureClient().then(client => client.openFile(path));
  return {
    name: baseName(path),
    async isFileOf(ref) {
      const { file, size } = await (opened ??= open());
      return sameFile(ref, file, size, null);
    },
    async give(id, ref) {
      // The host has one opening of a path, and gives its id again while the file is unchanged:
      // links of one file share it here, so it closes only when no source reads it
      opened = open();
      const name = baseName(path);
      giveMade(id, ref, await linkPicked(id, await opened, { source: path, name }));
    },
    async drop() {
      const file = await opened?.catch(() => undefined);
      if (file) await closeUnread(file.file);
    },
  };
}

function chosenInVscode(one: VscodeOpened): ChosenFile {
  interface Copy {
    picked: PickedFile;
    opened: BmFileRef;
  }
  const made: Promise<Copy>[] = [];
  const make = (copying: Promise<PickedFile>): Promise<Copy> => {
    const copy = copying.then(async picked => ({
      picked,
      opened: await (await runtime.ensureClient()).openFile(picked.source as FileSystemFileHandle),
    }));
    made.push(copy);
    return copy;
  };
  const first = () => made[0] ?? make(copyPicked(one));
  let given = false;
  return {
    name: one.name,
    async isFileOf(ref) {
      // Of another size it's another file: nothing is copied to say so
      if (one.size !== ref.fingerprint.size) return false;
      return sameFile(ref, (await first()).opened.file, one.size, null);
    },
    async give(id, ref) {
      // A link's copy goes with it (`dropCopy`), so each link has its own
      const copy = await first();
      const { picked, opened } = given ? await make(copyPickedAgain(copy.picked)) : copy;
      given = true;
      const next = await linkPicked(id, opened, picked);
      // The link's earlier copy goes; the picked file's copy is the link's now
      await dropCopy(id);
      if (picked.copy) copies.set(id, picked.copy);
      giveMade(id, ref, next);
    },
    async drop() {
      if (!made.length)
        return void vs.request({ op: 'close', token: one.token }).catch(() => undefined);
      for (const making of made) {
        const copy = await making.catch(() => null);
        if (copy && (await closeUnread(copy.opened.file)) && copy.picked.copy)
          await web.removeEditorEntry(copy.picked.copy);
      }
    },
  };
}

function chosenOnWeb(d: Documents, file: File, handle: FileSystemFileHandle | null): ChosenFile {
  let opened: Promise<BmFileRef> | undefined;
  return {
    name: file.name,
    async isFileOf(ref) {
      if (file.size !== ref.fingerprint.size) return false;
      opened ??= runtime.ensureClient().then(client => client.openFile(file));
      const { file: read } = await opened;
      return sameFile(ref, read, file.size, null);
    },
    give: (id, ref) => applyPicked(id, ref, file, handle, d),
    async drop() {
      // The compare's opening: a link opens its own
      const read = await opened?.catch(() => undefined);
      if (read) await closeUnread(read.file);
    },
  };
}

/**
 * The system's dialog: the files the user picked that can be opened; null when it was cancelled
 */
async function chooseFiles(many: boolean): Promise<ChosenFile[] | null> {
  const d = await docs();
  if (d.host === 'vscode') {
    const title = i18n.t(
      many ? 'tools.bitsmixer.sources.pickFilesTitle' : 'tools.bitsmixer.sources.locateTitle'
    );
    return (await pickInVscode(title, many))?.map(chosenInVscode) ?? null;
  }
  if (d.host === 'desktop') {
    const w = globalThis as unknown as Partial<DesktopBindings>;
    const r = await w.showOpenDialog?.('All Files', '*.*', undefined, many);
    if (!r?.success) return null;
    return (r.paths ?? (r.path ? [r.path] : [])).map(chosenPath);
  }
  const w = window as unknown as {
    showOpenFilePicker?: (o?: unknown) => Promise<FileSystemFileHandle[]>;
  };
  if (w.showOpenFilePicker) {
    const handles = await w.showOpenFilePicker({ multiple: many }).catch(() => null);
    if (!handles) return null;
    // One that can't be read leaves the others: its link stays among those not found
    const read = await Promise.allSettled(
      handles.map(async h => chosenOnWeb(d, await h.getFile(), h))
    );
    return read.flatMap(one => (one.status === 'fulfilled' ? [one.value] : []));
  }
  const files = await new Promise<File[] | null>(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = many;
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => resolve(null);
    input.click();
  });
  return files?.map(file => chosenOnWeb(d, file, null)) ?? null;
}

/** Locate… and Pick again…: a file for the link, whatever its name; its place is the link's now */
export async function locate(id: string): Promise<void> {
  if (!linkOf(id)) return;
  const [chosen] = (await chooseFiles(false)) ?? [];
  const ref = linkOf(id);
  if (chosen && ref) await chosen.give(id, ref);
}

/** Whether a file of this computer may be asked for by a name in other letters' case */
const ignoresCase = () => /win|mac/i.test(navigator.platform || navigator.userAgent);

/**
 * Which picked file is which link's. By the links' file names first: a name that one link asks for
 * and one file has needs no look inside. Of several, and for a link whose name no file has (it was
 * renamed), a file goes to every link whose file it is by its size and fingerprint; a link that has
 * two such files takes the first picked, as they hold the same bytes
 */
async function matched(
  links: readonly string[],
  files: readonly ChosenFile[]
): Promise<{ id: string; file: ChosenFile }[]> {
  const fold = (name: string) => (ignoresCase() ? name.toLowerCase() : name).normalize();
  const pairs = links.flatMap(id => {
    const ref = linkOf(id);
    if (!ref) return [];
    // In a document of an earlier version, a link pointed at a file of another name has the old one
    const path = ref.path?.absolute ?? ref.path?.relative;
    const names = [ref.name, ...(path ? [baseName(path)] : [])].map(fold);
    return files.flatMap(file => (names.includes(fold(file.name)) ? [{ id, ref, file }] : []));
  });
  const found: { id: string; file: ChosenFile }[] = [];
  for (const pair of pairs) {
    const { id, ref, file } = pair;
    if (found.some(one => one.id === id)) continue;
    const alone = pairs.every(o => o === pair || (o.id !== id && o.file !== file));
    // With no fingerprint to compare, a size alone doesn't tell
    if (alone || (ref.fingerprint.quick && (await file.isFileOf(ref).catch(() => false))))
      found.push({ id, file });
  }
  for (const id of links) {
    const ref = linkOf(id);
    if (!ref?.fingerprint.quick || found.some(one => one.id === id)) continue;
    for (const file of files) {
      if (!(await file.isFileOf(ref).catch(() => false))) continue;
      found.push({ id, file });
      break;
    }
  }
  return found;
}

/**
 * Pick files…: files picked together for these links, each to the link that asks for its name.
 * How many links got theirs; null when the dialog was cancelled
 */
export async function pickFiles(ids: readonly string[]): Promise<{ found: number } | null> {
  const files = await chooseFiles(true);
  if (!files) return null;
  let found = 0;
  for (const { id, file } of await matched(ids, files)) {
    const ref = linkOf(id);
    if (!ref) continue;
    try {
      await file.give(id, ref);
      found++;
    } catch (error) {
      fail(id, error);
    }
  }
  await Promise.all(files.map(file => file.drop()));
  return { found };
}

/** The folder that has all these paths in it; '' when there is none */
function commonFolder(paths: readonly string[]): string {
  const [first = '', ...rest] = paths.map(parentDir);
  let folder = first;
  const holds = (path: string) => path === folder || path.startsWith(`${folder}/`);
  while (folder && !rest.every(holds)) folder = folder.slice(0, folder.lastIndexOf('/'));
  return folder;
}

/**
 * Pick folder…, where the app sees only what it is given: the folder these links' files are in, and
 * with it all of them, each at its own place. How many are there now; null when the dialog was
 * cancelled
 */
export async function pickFolder(ids: readonly string[]): Promise<{ found: number } | null> {
  const { showFolderDialog } = globalThis as unknown as Partial<DesktopBindings>;
  const document = useDocStore.getState().path;
  const places = ids.flatMap(id => {
    const path = linkOf(id)?.path;
    return path?.absolute && path.platform !== 'windows' ? [path.absolute] : (document ?? []);
  });
  const picked = await showFolderDialog?.(commonFolder(places));
  if (!picked?.success) return null;
  // One that runs already may have looked before the folder was given
  await focusCheck();
  await focusCheck();
  const { sources } = useSourceStore.getState();
  return { found: ids.filter(id => sources[id] && sources[id].state !== 'missing').length };
}

/** Grant (Chromium): the user's click is the gesture requestPermission needs */
export async function grant(id: string): Promise<void> {
  const d = await docs();
  const s = useSourceStore.getState().sources[id];
  if (!s || !isLinked(s.ref)) return;
  const kept = await web.getLinkHandle(d.docId, id, s.ref);
  if (!kept) return;
  const perm = kept.handle as FileSystemFileHandle & {
    requestPermission?(o: { mode: string }): Promise<PermissionState>;
  };
  if ((await perm.requestPermission?.({ mode: 'read' })) === 'granted')
    await openHandle(d, id, s.ref, kept);
}

/** Every link of the sheet that needs permission, one prompt each (3.2) */
export async function grantAll(): Promise<void> {
  for (const [id, s] of Object.entries(useSourceStore.getState().sources)) {
    if (s.state === 'needs-permission') await grant(id);
  }
}

/** Allow: the link may be read (approved for this document, on this machine only) */
export async function allow(id: string): Promise<void> {
  const s = useSourceStore.getState().sources[id];
  if (!s || !isLinked(s.ref) || !s.resolvedPath) return;
  const d = await docs();
  notRead.delete(id);
  const real = s.detail?.startsWith('real:') ? s.detail.slice(5) : undefined;
  if (d.host === 'vscode') {
    // Restricted Mode: Allow is disabled, and the extension refuses it too
    if (!trusted) return;
    await vs.request({
      op: 'allow',
      doc: d.docId,
      path: s.resolvedPath,
      ...(real ? { real } : {}),
    });
  } else {
    await docFile(globalThis, {
      op: 'allow',
      doc: d.docId,
      docPath: useDocStore.getState().path ?? '',
      path: s.resolvedPath,
      ...(real ? { real } : {}),
    });
  }
  useSourceStore.getState().patch(id, { state: 'resolving', detail: undefined });
  await resolveOne(id).catch(error => fail(id, error));
}

export async function allowAll(): Promise<void> {
  for (const [id, s] of Object.entries(useSourceStore.getState().sources)) {
    if (s.state === 'awaiting-approval' && !notRead.has(id) && s.detail !== 'restricted') {
      await allow(id);
    }
  }
}

/** Don't read: the link stays unread this session, and stays in the sheet */
export function dontRead(id: string): void {
  notRead.add(id);
  useSourceStore.getState().patch(id, { detail: 'dontRead' });
}

export function isNotRead(id: string): boolean {
  return notRead.has(id);
}

/** A file given again for a link (Pick again, or the task's checks): matched by fingerprint */
export async function applyPicked(
  id: string,
  ref: LinkedFileDoc,
  file: File,
  handle: FileSystemFileHandle | null,
  d: Documents
): Promise<void> {
  const client = await runtime.ensureClient();
  const opened = await client.openFile(needsCopy() ? await copyIntoOpfs(file) : file);
  const mtime = new Date(file.lastModified).toISOString();
  const same = await sameFile(ref, opened.file, file.size, mtime);
  const quick = same ? ref.fingerprint.quick : (await client.fileQuick(opened.file)).quick;
  const found: Partial<SourceRuntime> = {
    state: 'ready',
    ...(await linkedFileValue(opened.file)),
    size: file.size,
    // A different file is used too, and says so in the popover
    detail: same ? undefined : 'different',
  };
  const next = {
    ...ref,
    name: file.name,
    fingerprint: { size: file.size, mtime, quick, content: null },
  };
  if (handle) await web.putLinkHandle(d.docId, id, next, handle);
  if (same && file.name === ref.name) setFound(d, id, ref, found, mtime);
  else useSourceStore.getState().patch(id, { ...found, ref: next });
}

/** Embed in the sheet: the linked file's bytes copied in by the engine; the link kept as `origin` */
export async function embed(
  id: string,
  confirm?: (size: number) => Promise<boolean>
): Promise<void> {
  const s = useSourceStore.getState().sources[id];
  if (!s || !isLinked(s.ref) || !s.value || !('file' in s.value)) return;
  const size = s.size ?? s.ref.fingerprint.size;
  if (size > EMBED_HARD_MAX_BYTES) return;
  if (size > EMBED_CONFIRM_BYTES && !(await confirm?.(size))) return;
  const d = await docs();
  if (useSourceStore.getState().sources[id] !== s) return;
  const next = d.embedFile(id, s.value.file, s.ref.name, size, 'file');
  const { name, path, fingerprint, follow } = s.ref;
  useSourceStore.getState().put(id, {
    ...next,
    ref: { ...(next.ref as EmbeddedFileDoc), origin: { name, path, fingerprint, follow } },
  });
}

/**
 * Fills a writable file the engine has open: the bytes of a save (an entry exported, a monitor's
 * value copied a window at a time)
 */
export type FillFile = (client: BmClient, file: string) => Promise<void>;

/**
 * What became of the file a save that didn't finish was writing: removed; kept (it was written in
 * place, or couldn't be removed, so it holds only part of the data); untouched (a chosen file that
 * still holds what it held before); null when no file was made yet
 */
export type SavePartial = 'removed' | 'kept' | 'untouched' | null;

/** A save that didn't finish: why, and what became of the file it was writing */
export class SaveFailed extends Error {
  readonly reason: unknown;
  readonly partial: SavePartial;
  /** The path of the partial file, when the desktop's host couldn't remove it */
  readonly left?: string;

  constructor(reason: unknown, partial: SavePartial, left?: string) {
    super(reason instanceof Error ? reason.message : String(reason));
    this.name = 'SaveFailed';
    this.reason = reason;
    this.partial = partial;
    this.left = left;
  }
}

/**
 * The web's picker refused to open because the click that asked for the save was too long ago
 * (the browser lets a picker open only from a recent click). `resume`, called from a new click,
 * opens the picker at once and goes on with the same save. No file was made.
 */
export class SaveNeedsClick extends Error {
  readonly fileName: string;
  readonly resume: () => Promise<string | null>;

  constructor(fileName: string, resume: () => Promise<string | null>) {
    super('the save needs a click to choose its file');
    this.name = 'SaveNeedsClick';
    this.fileName = fileName;
    this.resume = resume;
  }
}

/**
 * Follows a save. `filling`: the bytes written into the file the engine has open, from 0 on.
 * `copying`: past that, on the web and in VS Code, those of the copy into the chosen file. The
 * signal stops either, and nothing of it is committed
 */
export interface SaveWatch {
  /** The window the save was asked in: its own picker opens, and no other's would */
  win?: Window;
  signal?: AbortSignal;
  filling?: (written: number, total: number | null) => void;
  copying?: (copied: number, total: number) => void;
}

/** The saves made in this page: with the time, each save's scratch file has its own name */
let savesMade = 0;

function saveKey(): string {
  return `${Date.now().toString(36)}-${++savesMade}`;
}

/** Runs a removal; 'removed' when it says the file is gone, else 'kept' */
async function removal(remove: () => Promise<boolean>): Promise<'removed' | 'kept'> {
  try {
    return (await remove()) ? 'removed' : 'kept';
  } catch {
    return 'kept';
  }
}

/** A browser's error by its name. One from another window isn't of this window's `DOMException` */
function isNamed(error: unknown, name: string): boolean {
  return typeof error === 'object' && (error as { name?: unknown } | null)?.name === name;
}

/**
 * The file chosen in a window's picker; null when the reader cancelled it. A window that closed
 * since has no picker to open: the page's is used. The file of another window's picker is made the
 * page's own, as a window's files stop working when it closes
 */
async function pickToSave(asked: Window, name: string): Promise<FileSystemFileHandle | null> {
  const win = asked.closed ? window : asked;
  try {
    const file = await pickSaveFile(win, name);
    return win === window ? file : structuredClone(file);
  } catch (error) {
    if (isNamed(error, 'AbortError')) return null;
    throw error;
  }
}

/**
 * Copies the scratch file into the chosen one, reporting its bytes; a stop or a failure aborts
 * the writable, so nothing of the copy is committed
 */
async function copyInto(file: File, out: FileSystemFileHandle, watch?: SaveWatch): Promise<void> {
  const w = await out.createWritable();
  try {
    const reader = file.stream().getReader();
    for (let copied = 0; ; ) {
      if (watch?.signal?.aborted) throw watch.signal.reason;
      const { done, value } = await reader.read();
      if (done) break;
      await w.write(value);
      copied += value.byteLength;
      watch?.copying?.(copied, file.size);
    }
    watch?.signal?.throwIfAborted();
    await w.close();
  } catch (error) {
    await w.abort().catch(() => undefined);
    throw error;
  }
}

/**
 * Saves bytes into a file the user chooses, in each host's way, the choice always first: the
 * desktop's save dialog and a file its host makes beside the chosen one, which replaces it when
 * whole; VS Code's save dialog, written by the extension from the editor's folder; the web's picker
 * (or a download), from a scratch file in the origin's private file system. `fill` writes the bytes
 * into the file the engine has open, which accepts writes only as a save target. A save that
 * doesn't finish throws `SaveFailed`, which says what became of the chosen file; a web picker that
 * wants a new click throws `SaveNeedsClick`. The web's picker is that of the window the save was
 * asked in, `watch.win` or the one focused at the call, and so is the new click's.
 * The path on the desktop and in VS Code; null when the user cancels the choice, and on the web
 */
export async function saveBytesAs(
  name: string,
  fill: FillFile,
  watch?: SaveWatch
): Promise<string | null> {
  const win = watch?.win ?? focusedWindow();
  const d = await docs();
  if (d.host === 'desktop') {
    const w = globalThis as unknown as Partial<DesktopBindings>;
    if (!w.showSaveDialog) return null;
    // A name typed without an ending gets the suggested one's
    const ending = /\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '';
    const r = await w.showSaveDialog(name, 'All Files', '*.*', ending);
    if (!r.success || !r.path) return null;
    await fillChosen(r.path, fill, watch?.signal);
    return r.path;
  }
  if (d.host === 'vscode') return (await saveVscode(name, fill, watch))?.path ?? null;
  // The web: the picker first, as the other hosts' dialogs; only its own cancel is a cancel
  if (!web.hasFilePickers()) return saveWeb(d.docId, name, fill, null, watch);
  let out: FileSystemFileHandle | null;
  try {
    out = await pickToSave(win, name);
  } catch (error) {
    // The picker refused for want of a recent click
    if (!isNamed(error, 'SecurityError')) throw error;
    throw new SaveNeedsClick(name, async () => {
      const again = await pickToSave(win, name);
      return again ? saveWeb(d.docId, name, fill, again, watch) : null;
    });
  }
  return out ? saveWeb(d.docId, name, fill, out, watch) : null;
}

/**
 * The desktop: fills the file its save dialog gave, by way of a file beside it that replaces it
 * when whole, wherever the folder allows one. `was`: as `fillStaged`'s
 */
export async function fillChosen(
  path: string,
  fill: FillFile,
  signal?: AbortSignal,
  was?: string | null
): Promise<void> {
  const client = await runtime.ensureClient();
  const opened = await docFile(globalThis, { op: 'open', path, create: true, target: 'save' });
  const file = String(opened.file);
  // `created`: no file could be made beside the chosen name, so the host made that one
  if (opened.staged !== true && opened.created !== true) return fillInPlace(client, file, fill);
  const partial = opened.replaces === true ? 'untouched' : 'removed';
  await fillStaged(client, file, fill, partial, signal, was);
}

/**
 * The desktop: fills a file beside the document's own, or beside its working copy, open as `own`,
 * and puts it in that one's place in one step. Never into the file itself, so it fails where that
 * can't be, and the file is as it was
 */
export async function fillOwn(
  request: Record<string, unknown>,
  own: string,
  fill: FillFile,
  signal?: AbortSignal,
  was?: string | null
): Promise<void> {
  const client = await runtime.ensureClient();
  const opened = await docFile(globalThis, { ...request, own });
  await fillStaged(client, String(opened.file), fill, 'untouched', signal, was);
}

/**
 * What a staged save that failed left, from the host's answers to its commit and its abort: a file
 * either couldn't remove, by its path. A commit that failed has ended the save, so its abort is
 * refused as not approved; any other refusal leaves the staged file's end unknown
 */
function whatIsLeft(
  partial: SavePartial,
  committed: unknown,
  aborted: unknown
): [SavePartial, string?] {
  for (const e of [committed, aborted])
    if (e instanceof BmError && e.values?.left)
      return [partial === 'removed' ? 'kept' : partial, e.values.left];
  const ended = !aborted || (aborted instanceof BmError && aborted.reason === 'not-approved');
  return [ended || partial === 'untouched' ? partial : null];
}

/**
 * Fills the file the desktop's host made for a save, then has it put in the chosen one's place.
 * `partial`: what a failure leaves at the chosen name. `was`: what the chosen file is known as (its
 * mark, FileMark.h), and the host refuses to replace another (`file-changed`)
 */
export async function fillStaged(
  client: BmClient,
  file: string,
  fill: FillFile,
  partial: SavePartial,
  signal?: AbortSignal,
  was?: string | null
): Promise<void> {
  try {
    await fill(client, file);
    signal?.throwIfAborted();
    const saved = await docFile(globalThis, { op: 'saveCommit', file, ...(was && { was }) });
    if (typeof saved.left === 'string') sayLeftBeside(saved.left);
  } catch (error) {
    // The host kept the whole data under another name, which this error gives
    if (error instanceof BmError && error.reason === 'save-stage-kept') throw error;
    const aborted: unknown = await docFile(globalThis, { op: 'saveAbort', file }).then(
      () => null,
      (e: unknown) => e
    );
    throw new SaveFailed(error, ...whatIsLeft(partial, error, aborted));
  }
}

/**
 * Fills the chosen file itself, in a folder that allows no new file beside it. After a failure it
 * stays, with part of the data: once removed, it couldn't be made again there
 */
async function fillInPlace(client: BmClient, file: string, fill: FillFile): Promise<void> {
  try {
    await fill(client, file);
  } catch (error) {
    await docFile(globalThis, { op: 'close', file }).catch(() => undefined);
    throw new SaveFailed(error, 'kept');
  }
  await docFile(globalThis, { op: 'close', file });
}

/**
 * The web's save once the file is chosen (or, with no pickers, for a download): into a scratch
 * file in the origin's private file system, then copied into the chosen file or downloaded
 */
export async function saveWeb(
  docId: string,
  name: string,
  fill: FillFile,
  out: FileSystemFileHandle | null,
  watch?: SaveWatch,
  bound = false
): Promise<null> {
  const scratch = `export-${docId}-${saveKey()}`;
  // The chosen file's fate is the one said; a scratch file that stays counts as part kept
  const drop = async (): Promise<SavePartial> => {
    const gone = await removal(() => web.removeEntry(scratch));
    if (bound) return 'untouched';
    const chosen = out ? await removePicked(out) : 'removed';
    return chosen === 'removed' && gone === 'kept' ? 'kept' : chosen;
  };
  let client: BmClient;
  let h: FileSystemFileHandle;
  let f: { file: string };
  try {
    client = await runtime.ensureClient();
    h = await web.scratchHandle(scratch);
    f = await client.openFile(h, { saveTarget: true });
  } catch (error) {
    throw new SaveFailed(error, await drop());
  }
  try {
    await fill(client, f.file);
    await client.closeFile(f.file);
  } catch (error) {
    await client.closeFile(f.file).catch(() => undefined);
    throw new SaveFailed(error, await drop());
  }
  const file = await h.getFile();
  if (out) {
    try {
      await copyInto(file, out, watch);
    } catch (error) {
      throw new SaveFailed(error, await drop());
    }
    await web.removeEntry(scratch);
    return null;
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  // The download reads the scratch file after this returns
  setTimeout(() => {
    URL.revokeObjectURL(url);
    void web.removeEntry(scratch);
  }, 60_000);
  return null;
}

/** Fills a file with an embedded source's bytes; a document shown in its place ends that */
function filledFrom(d: Documents, { size, value }: SourceRuntime, watch?: SaveWatch): FillFile {
  return async (client, file) => {
    if (!value || !('entry' in value)) return;
    const { name, mask, doc } = value.entry;
    const isHeld = d.homeOf(name) !== undefined;
    const docOf = () => {
      const home = isHeld ? d.homeOf(name) : doc;
      if (home === undefined) throw new SaidError(i18n.t('tools.bitsmixer.nodes.menu.save.closed'));
      return home;
    };
    watch?.filling?.(0, size ?? null);
    const progress = (written: number) => watch?.filling?.(written, size ?? null);
    await client.docExport(docOf, name, mask ?? null, file, { signal: watch?.signal, progress });
  };
}

/**
 * Save the data as a file…: an embedded source's bytes, unmasked, into a file the user chooses
 * (`saveBytesAs`). Its path on the desktop and in VS Code.
 */
export async function saveDataAs(id: string, watch?: SaveWatch): Promise<string | null> {
  const win = watch?.win ?? focusedWindow();
  const d = await docs();
  // An Input's edits over its entry are written into a new one first
  if (hasPatch(id)) await d.foldPatches();
  const s = useSourceStore.getState().sources[id];
  if (!s || !isKnownSourceDoc(s.ref) || s.ref.mode !== 'embedded') return null;
  if (!s.value || !('entry' in s.value)) return null;
  const name = (s.ref as { name?: string | null }).name ?? `${id}.bin`;
  return saveBytesAs(name, filledFrom(d, s, watch), { ...watch, win });
}

/**
 * VS Code: bytes into a file the user chooses in the extension's save dialog: written into the
 * editor's folder, then pulled by the extension and written there at once, so the user's file is
 * never partial, however the save ends. The editor folder's file is removed
 */
async function saveVscode(
  name: string,
  fill: FillFile,
  watch?: SaveWatch
): Promise<{ path: string; size: number; mtime: string } | null> {
  const pick = await vs.request({ op: 'pickSave', suggestedName: name });
  if (pick.cancelled) return null;
  return fillVscodeSave(
    fill,
    (src, size) => vs.request({ op: 'writeFile', token: String(pick.token), src, size }),
    pick.replaces === true ? 'untouched' : 'removed',
    watch
  );
}

/** `partial`: what a failure leaves at the chosen name, which the extension replaces only when whole */
export async function fillVscodeSave(
  fill: FillFile,
  write: (src: string, size: number) => Promise<Record<string, unknown>>,
  partial: SavePartial,
  watch?: SaveWatch
): Promise<{ path: string; size: number; mtime: string }> {
  const client = await runtime.ensureClient();
  const src = `export-${saveKey()}`;
  const h = (await web.editorHandle(`${src}.bin`, true)) as FileSystemFileHandle;
  const f = await client.openFile(h, { saveTarget: true });
  try {
    await fill(client, f.file);
    await client.closeFile(f.file);
    const size = (await h.getFile()).size;
    vs.serve(
      src,
      async () => {
        watch?.signal?.throwIfAborted();
        return h.getFile();
      },
      (offset, length) => {
        watch?.signal?.throwIfAborted();
        watch?.copying?.(offset + length, size);
      }
    );
    const r = await write(src, size);
    return {
      path: typeof r.path === 'string' ? r.path : '',
      size: Number(r.size),
      mtime: typeof r.mtime === 'string' ? r.mtime : '',
    };
  } catch (error) {
    await client.closeFile(f.file).catch(() => undefined);
    throw new SaveFailed(watch?.signal?.aborted ? watch.signal.reason : error, partial);
  } finally {
    vs.unserve(src);
    void removeSent(`${src}.bin`);
  }
}

/** A file the extension read can't be removed while a read of it, of a copy that was stopped, ends */
async function removeSent(name: string): Promise<void> {
  for (let n = 0; n < 50; n++) {
    if (await web.removeEditorEntry(name).catch(() => false)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

/** Link to a file instead: the data saved as a file, then linked to it (the desktop, VS Code) */
export async function linkInstead(id: string, watch?: SaveWatch): Promise<void> {
  const d = await docs();
  if (d.host === 'vscode') {
    if (hasPatch(id)) await d.foldPatches();
    const s = useSourceStore.getState().sources[id];
    if (!s || !s.value || !('entry' in s.value)) return;
    const name = (s.ref as { name?: string | null }).name ?? `${id}.bin`;
    const saved = await saveVscode(name, filledFrom(d, s, watch), watch);
    if (!saved) return;
    // The file the user just saved is theirs: a link to it is approved as made, then resolved
    await vs.request({ op: 'linkCreated', doc: d.docId, path: saved.path });
    const docPath = useDocStore.getState().path;
    const relative = docPath
      ? relativePath(parentDir(docPath), saved.path, platformName() === 'windows')
      : null;
    const ref: LinkedFileDoc = {
      id,
      kind: 'file',
      kindVersion: 1,
      mode: 'linked',
      name: baseName(saved.path),
      path: { ...(relative ? { relative } : {}), absolute: saved.path, platform: platformName() },
      fingerprint: { size: saved.size, mtime: saved.mtime, quick: null, content: null },
      follow: 'snapshot',
    };
    d.forget(id);
    useSourceStore.getState().put(id, linkedRuntime(ref));
    await resolveOne(id);
    // Its quick fingerprint, now that the engine has the file
    const after = useSourceStore.getState().sources[id];
    if (after?.state === 'ready' && after.file && isLinked(after.ref)) {
      const client = await runtime.ensureClient();
      const quick = (await client.fileQuick(after.file)).quick;
      useSourceStore.getState().patch(id, {
        ref: { ...after.ref, fingerprint: { ...after.ref.fingerprint, quick } },
      });
    }
    return;
  }
  const path = await saveDataAs(id, watch);
  if (!path) return;
  const r = await docFile(globalThis, { op: 'open', path });
  const opened = { file: String(r.file), size: Number(r.size) };
  const s = useSourceStore.getState().sources[id];
  const name = (s?.ref as { name?: string | null } | undefined)?.name ?? baseName(path);
  const next = await linkPicked(id, opened, { source: path, name });
  (await docs()).forget(id);
  useSourceStore.getState().put(id, next);
}

/**
 * Remove the link: the node keeps its place, without a file. The link is the document's source, so
 * every sheet's File nodes that read it lose it
 */
export function removeLink(id: string): void {
  unsetSourceEverywhere(id);
}

export async function retry(id: string): Promise<void> {
  useSourceStore.getState().patch(id, { state: 'resolving', detail: undefined });
  await resolveOne(id).catch(error => fail(id, error));
}
