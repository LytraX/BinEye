/**
 * The BinEye view's data (docs/en/architecture/HOST.md#the-bineye-view): the workspace's
 * `*.bineye` documents as a flat list, and the New/Open flows. No `vscode` import: the view's
 * VS Code side is `documents-view.ts`, so the list and the dialog rules are tested alone.
 *
 * The list is one `workspace.findFiles` (its cap, `MAX_DOCUMENTS`), so a big workspace costs one
 * search, not a crawl. `findFiles` applies the user's `files.exclude` but **not** their
 * `search.exclude` (vscode.workspace.findFiles, read 2026-10-31), so the caller passes both to it.
 */
import type { Tool } from '@shared/domain/tools';

/** The view type of the BinEye editor (`package.json` `customEditors`) */
export const EDITOR_VIEW_TYPE = 'bineye.words.editor';

/** BitsMixer's editor (src/bitsmixer/bm-editor-provider.ts; `package.json` `customEditors`) */
export const BITSMIXER_VIEW_TYPE = 'bineye.bitsmixer.editor';

/**
 * The editor and the icon a BinEye file opens with: a BitsMixer sheet (`*.bitsmixer.bineye`, a
 * container) in BitsMixer's, anything else Words' (`*.words.bineye`, and a plain `*.bineye`). By
 * the name only: the view doesn't read the files it lists.
 */
export function editorFor(path: string): { viewType: string; tool: Tool } {
  return /\.bitsmixer\.bineye$/i.test(path)
    ? { viewType: BITSMIXER_VIEW_TYPE, tool: 'bitsmixer' }
    : { viewType: EDITOR_VIEW_TYPE, tool: 'words' };
}

/** Upper bound of the `findFiles` call: a hint in the view says the list was cut at it */
export const MAX_DOCUMENTS = 1000;

/** One found document and the workspace folder it lies in */
export interface DocumentFile {
  /** Absolute path, platform separators, as `Uri.fsPath` gives it */
  path: string;
  /** Absolute path of the workspace folder `path` lies in */
  rootPath: string;
  /** That folder's name (`workspaceFolders[].name`) */
  rootName: string;
}

/** One row of the view */
export interface DocumentItem {
  /** The file's name: the row's label */
  name: string;
  /**
   * The row's description: the folder the file lies in. Inside a workspace folder its path
   * relative to that folder; for a file at its root, or in a multi-root workspace, the folder's
   * name comes first.
   */
  description: string;
  path: string;
}

export interface DocumentList {
  /** Sorted case-insensitively by workspace path, cut at `max` */
  items: DocumentItem[];
  /** More documents than `max` were found */
  capped: boolean;
}

/**
 * The `exclude` argument for `findFiles`: `files.exclude` applies by itself, so this adds the
 * always-excluded `node_modules` and the user's enabled `search.exclude` patterns. A pattern
 * with `,` or braces (no one writes such a glob) would confuse the joined pattern; it only ever
 * costs one extra file in the list. `searchExclude` is the setting's value as configured.
 */
export function findFilesExclude(searchExclude: Record<string, boolean | null>): string {
  const enabled = Object.entries(searchExclude)
    .filter(([, value]) => value === true) // false and null: the user switched the pattern off
    .map(([pattern]) => pattern);
  return `{${[...new Set(['**/node_modules/**', ...enabled])].join(',')}}`;
}

/**
 * The found files as view rows: sorted by their path in the workspace (case-insensitive), each
 * with its folder as the description. `max` cuts the list; `capped` then says more were found.
 */
export function listDocuments(files: DocumentFile[], max = MAX_DOCUMENTS): DocumentList {
  const multiRoot = new Set(files.map(f => f.rootName)).size > 1;
  const rows = files.map(file => {
    const relDir = relativeFolder(file.path, file.rootPath);
    return {
      path: file.path,
      name: baseName(file.path),
      description:
        relDir === '' ? file.rootName : multiRoot ? `${file.rootName}/${relDir}` : relDir,
      // the full workspace path, lowercased: files at the folder's root come first ('' keeps the
      // '/' below every letter), then each subfolder's files grouped by folder
      sortKey: `${file.rootName}/${relDir}/${baseName(file.path)}`.toLowerCase(),
    };
  });
  rows.sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0));
  return { items: rows.slice(0, max), capped: rows.length > max };
}

/** The file's last path segment (both separators are separators on Windows) */
export function baseName(path: string): string {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return i < 0 ? path : path.slice(i + 1);
}

/**
 * The file's folder relative to its workspace folder, with `/` separators, no trailing slash; ''
 * for a file at the folder's root. Case-insensitive prefix compare: Windows returns the drive
 * letter and segments as they are on disk, which need not match the folder's spelling.
 */
export function relativeFolder(path: string, rootPath: string): string {
  const fileDir = dirname(path);
  let rest: string;
  if (fileDir.toLowerCase() === rootPath.toLowerCase()) rest = '';
  else if (fileDir.toLowerCase().startsWith(rootPath.toLowerCase() + '/'))
    rest = fileDir.slice(rootPath.length + 1);
  else if (fileDir.toLowerCase().startsWith(rootPath.toLowerCase() + '\\'))
    rest = fileDir.slice(rootPath.length + 1);
  else rest = fileDir; // outside its own workspace folder: keep the whole path as the context
  return rest.replace(/\\/g, '/').replace(/\/+$/, '');
}

/** The path without its last segment, without adding or removing a trailing separator */
function dirname(path: string): string {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return i <= 0 ? path : path.slice(0, i);
}

/**
 * The "Open Document…" flow through a host: ask for one file, open it in the BinEye editor.
 * `T` is a file (a `vscode.Uri` for the VS Code host). Returns whether a file was opened.
 */
export async function runOpenDocument<T>(host: {
  /** The file picker filtered to `*.bineye`: the chosen file, or undefined on cancel */
  showOpenDialog(): PromiseLike<T | undefined>;
  /** Open `file` in the BinEye editor */
  openInBinEye(file: T): PromiseLike<void>;
}): Promise<boolean> {
  const file = await host.showOpenDialog();
  if (file === undefined) return false;
  await host.openInBinEye(file);
  return true;
}
