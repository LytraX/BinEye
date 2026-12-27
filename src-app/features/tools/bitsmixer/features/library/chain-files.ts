/**
 * Chains moved between libraries as documents (bitsmixer-chains.md 2.7):
 * - **Export**: an ordinary `.bitsmixer.bineye`, the chains in `chains` and one sheet, "Chains",
 *   with an unwired instance of each (the format's `chainsDocument`, written by the document's own
 *   writer: `serializeManifest`, then the engine's container commands). The file goes where the
 *   host's save dialog says, as a document's Save As or *Save the data as a file* does: the
 *   desktop's dialog, the web's picker (or a download), VS Code's dialog, whose extension writes
 *   it. Nothing opens it: an export opened later is a document.
 * - **Import**: any `.bitsmixer.bineye`, from the host's open dialog, read as a document is
 *   (`parseManifest`); a file that can't be read says the reader's words and imports nothing. Its
 *   chains (built-in ones left out: they aren't the library's) go to *Add to library*'s list,
 *   those with an instance on a sheet first.
 */
import i18n from 'i18next';
import {
  BITSMIXER_EXTENSION,
  BITSMIXER_MIMETYPE,
  CHAIN_CONSTANT_MAX_BYTES,
  CHAIN_CONSTANTS_MAX_BYTES,
  CHAIN_MAX_DEPTH,
  chainsDocument,
  isBuiltInChainId,
  readChains,
  serializeManifest,
  type ChainDoc,
  type ChainNotice,
  type ManifestDoc,
} from '@shared/format/bitsmixer';
import { definitionsIn } from '@shared/format/bitsmixer/chains';
import { loadChainTexts } from '@shared/tools/bitsmixer/projection/inline-data';
import type { BmFileSource } from '@shared/tools/bitsmixer/client/types';
import type { DesktopBindings } from '@shared/host/bindings';
import { withoutDocumentFlags } from '@shared/tools/bitsmixer/chain-edit';
import { runtime } from '@/bitsmixer/engine/runtime';
import { formatSize } from '@shared/utils/format-size';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { chainTitle } from '@shared/tools/bitsmixer/chain-texts';
import { removePicked } from '@utils/remove-picked';
import * as web from '@/bitsmixer/features/document/web-storage';
import * as vs from '@/bitsmixer/features/document/vscode-host';
import { copyOpened } from '@/bitsmixer/features/document/vscode-pick';
import { baseName } from '@shared/utils/path';
import { addVersions } from './library-actions';

const K = 'tools.bitsmixer.library.files';

let containers = 0;

function say(text: string, kind: 'info' | 'error' = 'info'): void {
  useDocStore.getState().set({ message: { kind, text } });
}

type Host = 'desktop' | 'web' | 'vscode';

async function host(): Promise<Host> {
  return (await import('@/bitsmixer/features/document/document')).documents.host;
}

/** A file name from a chain's name: the characters no file system takes go */
export function exportName(versions: readonly ChainDoc[]): string {
  const base = versions.length === 1 ? chainTitle(versions[0]) : i18n.t(`${K}.exportName`);
  const clean = base.replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').trim() || i18n.t(`${K}.exportName`);
  return `${clean}${BITSMIXER_EXTENSION}`;
}

/** An export's manifest: the versions (no document flags) and those they hold */
export function exportManifest(
  versions: readonly ChainDoc[],
  uses: readonly ChainDoc[]
): ManifestDoc {
  return chainsDocument(
    versions.map(withoutDocumentFlags),
    uses.map(withoutDocumentFlags),
    i18n.t(`${K}.sheetName`)
  );
}

/** A container holding only `manifest`, written into an open writable file by the engine */
async function writeContainer(file: string, manifest: string): Promise<void> {
  const client = await runtime.ensureClient();
  const doc = `export-${++containers}`;
  await client.docCreate(doc, file);
  try {
    await client.docSave(doc, { manifest, add: [] });
  } finally {
    await client.docClose(doc);
  }
}

/**
 * The document's text into a file the user chooses, by the host's save dialog; the path written
 * (the desktop and VS Code), '' on the web, null when cancelled
 */
async function saveDocument(manifest: string, name: string): Promise<string | null> {
  const where = await host();
  const client = await runtime.ensureClient();
  if (where === 'desktop') {
    const w = globalThis as unknown as Partial<DesktopBindings>;
    if (!w.showSaveDialog) return null;
    const r = await w.showSaveDialog(
      name,
      i18n.t('tools.bitsmixer.document.fileType'),
      `*${BITSMIXER_EXTENSION}`,
      BITSMIXER_EXTENSION.slice(1)
    );
    if (!r.success || !r.path) return null;
    const { fillChosen, SaveFailed } = await import('@/bitsmixer/features/document/links');
    await fillChosen(r.path, (_, file) => writeContainer(file, manifest)).catch(
      (error: unknown) => {
        throw error instanceof SaveFailed ? error.reason : error;
      }
    );
    return r.path;
  }
  if (where === 'vscode') {
    const pick = await vs.request({
      op: 'pickSave',
      suggestedName: name,
      document: i18n.t('tools.bitsmixer.document.fileType'),
    });
    if (pick.cancelled) return null;
    const src = `chains-export-${++containers}`;
    const h = (await web.editorHandle(`${src}.bin`, true)) as FileSystemFileHandle;
    const f = await client.openFile(h, { writable: true });
    try {
      await writeContainer(f.file, manifest);
    } finally {
      await client.closeFile(f.file);
    }
    const size = (await h.getFile()).size;
    vs.serve(src, () => h.getFile());
    try {
      const r = await vs.request({ op: 'writeFile', token: String(pick.token), src, size });
      return String(r.path);
    } finally {
      void web.removeEditorEntry(`${src}.bin`).catch(() => undefined);
    }
  }
  // The web: a scratch file in the private file system, then the user's file or a download
  const scratch = `chains-export-${Date.now()}-${++containers}${BITSMIXER_EXTENSION}`;
  const h = await web.scratchHandle(scratch);
  const f = await client.openFile(h, { writable: true });
  try {
    await writeContainer(f.file, manifest);
  } finally {
    await client.closeFile(f.file);
  }
  const file = await h.getFile();
  try {
    if (web.hasFilePickers()) {
      let out: FileSystemFileHandle;
      try {
        out = await window.showSaveFilePicker({
          suggestedName: name,
          types: [
            {
              description: i18n.t('tools.bitsmixer.document.fileType'),
              accept: { [BITSMIXER_MIMETYPE]: ['.bineye'] },
            },
          ],
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return null;
        throw error;
      }
      try {
        await file.stream().pipeTo(await out.createWritable());
      } catch (error) {
        if ((await removePicked(out)) !== 'removed') throw error;
        const { ChosenFileRemoved } = await import('@/bitsmixer/features/document/document-errors');
        throw new ChosenFileRemoved(error, out.name);
      }
      return '';
    }
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return '';
  } finally {
    setTimeout(() => void web.removeEntry(scratch), 60_000);
  }
}

/**
 * *Export…*: the versions (and those they hold) as a document, where the user chooses; the toolbar
 * says where it went
 */
export async function exportChains(
  versions: readonly ChainDoc[],
  uses: readonly ChainDoc[]
): Promise<void> {
  if (!versions.length) return;
  const manifest = serializeManifest(exportManifest(versions, uses));
  try {
    const path = await saveDocument(manifest, exportName(versions));
    if (path === null) return;
    say(
      i18n.t(path ? `${K}.exportedTo` : `${K}.exported`, {
        count: versions.length,
        name: chainTitle(versions[0]),
        path,
      })
    );
  } catch (error) {
    const { docErrorText } = await import('@/bitsmixer/features/document/document-errors');
    say(i18n.t(`${K}.exportFailed`, { reason: docErrorText(error) }), 'error');
  }
}

/** A document the user picks with the host's open dialog: what the engine opens, and its name */
async function pickDocument(): Promise<{
  source: string | BmFileSource;
  name: string;
  /** VS Code: the copy in the editor's folder the engine reads, removed after the read */
  copy?: string;
} | null> {
  const where = await host();
  if (where === 'desktop') {
    const w = globalThis as unknown as Partial<DesktopBindings>;
    if (!w.showOpenDialog) return null;
    const r = await w.showOpenDialog(
      i18n.t('tools.bitsmixer.document.fileType'),
      `*${BITSMIXER_EXTENSION}`
    );
    if (!r.success || !r.path) return null;
    return { source: r.path, name: baseName(r.path) };
  }
  if (where === 'vscode') {
    const r = await vs.request({
      op: 'pick',
      title: i18n.t(`${K}.importTitle`),
      document: i18n.t('tools.bitsmixer.document.fileType'),
    });
    if (r.cancelled) return null;
    const o = r as unknown as { token: string; size: number; name: string };
    const { handle, name } = await copyOpened(o, 'import');
    return { source: handle, name: o.name, copy: name };
  }
  if (web.hasFilePickers()) {
    try {
      const [handle] = await window.showOpenFilePicker({
        multiple: false,
        types: [
          {
            description: i18n.t('tools.bitsmixer.document.fileType'),
            accept: { [BITSMIXER_MIMETYPE]: ['.bineye'] },
          },
        ],
      });
      const file = await handle.getFile();
      return { source: file, name: file.name };
    } catch {
      return null; // cancelled
    }
  }
  const file = await new Promise<File | null>(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = `${BITSMIXER_EXTENSION},.bineye`;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
  return file ? { source: file, name: file.name } : null;
}

/** A document's manifest text, read by the engine from its container, the file closed after */
async function manifestOf(source: string | BmFileSource): Promise<string> {
  const client = await runtime.ensureClient();
  const ref = await client.openFile(source);
  const doc = `import-${++containers}`;
  try {
    const opened = await client.docOpen(doc, ref.file, false);
    await client.docClose(doc);
    return opened.manifest;
  } finally {
    await client.closeFile(ref.file);
  }
}

/** What an import offers: the user chains a manifest holds, the ones on a sheet first */
export function importable(manifest: ManifestDoc): {
  roots: ChainDoc[];
  versions: ChainDoc[];
  /** The file's user chains this BinEye can't read: their names, and why */
  unreadable: { name: string; reason: ChainNotice }[];
} {
  const read = readChains(manifest.chains ?? [], {
    isEffectOp: op => specOf(op)?.purity === 'effect',
  });
  const versions = definitionsIn(read);
  // The versions the sheets' instances name, in the sheets' order
  const onSheets = [
    ...new Set(
      manifest.sheets.flatMap(sheet =>
        sheet.nodes.flatMap(n => {
          const node = n as { type?: string; chain?: unknown; hash?: unknown };
          return node.type === 'chain' && typeof node.chain === 'string'
            ? [`${node.chain}@${String(node.hash)}`]
            : [];
        })
      )
    ),
  ];
  const user = versions.filter(v => !isBuiltInChainId(v.id));
  const keyOf = (v: ChainDoc) => `${v.id}@${v.hash}`;
  const first = onSheets.flatMap(k => user.filter(v => keyOf(v) === k));
  const rest = user.filter(v => !onSheets.includes(keyOf(v)));
  const unreadable = read.entries.flatMap(e => {
    if (!('reason' in e)) return [];
    const raw = e.raw as { id?: unknown; card?: { name?: unknown } } | null;
    const id = typeof raw?.id === 'string' ? raw.id : '';
    if (id && isBuiltInChainId(id)) return [];
    const name = typeof raw?.card?.name === 'string' ? raw.card.name : id;
    return [{ name, reason: e.reason }];
  });
  return { roots: [...first, ...rest], versions, unreadable };
}

/**
 * Why a file's chain can't be read, in a few words for the import's line: the reader's own
 * reason, said for a chain that isn't imported (the document's words say what a document keeps)
 */
export function cantReadWhy(reason: ChainNotice): string {
  const code = reason.key.slice(reason.key.lastIndexOf('.') + 1);
  const key = `${K}.cantReadWhy.${code}`;
  // The format's limits, as the words name them
  const limits = {
    depth: CHAIN_MAX_DEPTH,
    constantMax: formatSize(CHAIN_CONSTANT_MAX_BYTES),
    constantsMax: formatSize(CHAIN_CONSTANTS_MAX_BYTES),
  };
  return i18n.exists(key)
    ? i18n.t(key, { ...limits, ...reason.values })
    : i18n.t(reason.key, reason.values);
}

/** *Import…*: a document picked, read, and its chains offered to the library */
export async function importChains(): Promise<void> {
  let picked;
  try {
    picked = await pickDocument();
  } catch (error) {
    const { docErrorText } = await import('@/bitsmixer/features/document/document-errors');
    return say(i18n.t(`${K}.importFailed`, { reason: docErrorText(error) }), 'error');
  }
  if (!picked) return;
  const { parseManifest } = await import('@/bitsmixer/features/document/manifest-parts');
  const { readError, docErrorText } = await import('@/bitsmixer/features/document/document-errors');
  let text: string;
  try {
    text = await manifestOf(picked.source);
  } catch (error) {
    return say(i18n.t(`${K}.importFailed`, { reason: docErrorText(error) }), 'error');
  } finally {
    if (picked.copy) await web.removeEditorEntry(picked.copy).catch(() => undefined);
  }
  const parsed = parseManifest(text);
  if (!parsed.success)
    return say(i18n.t(`${K}.importFailed`, { reason: readError(parsed.error) }), 'error');
  const { roots, versions, unreadable } = importable(parsed.manifest);
  // The chains this BinEye can't read: counted, named, each with why, left out of the import
  const cantRead = unreadable.length
    ? i18n.t(`${K}.cantRead`, {
        count: unreadable.length,
        chains: unreadable
          .map(u => i18n.t(`${K}.cantReadOne`, { name: u.name, why: cantReadWhy(u.reason) }))
          .join(i18n.t('tools.bitsmixer.library.update.listSeparator')),
      })
    : undefined;
  if (!roots.length)
    return cantRead
      ? say(cantRead, 'error')
      : say(i18n.t(`${K}.importNone`, { name: picked.name }));
  await loadChainTexts(versions);
  await addVersions(roots, { file: { versions, name: picked.name, footer: cantRead } });
}
