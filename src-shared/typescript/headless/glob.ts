/**
 * A batch's files: the matches of a pattern, found by the program itself, as Windows' shells don't
 * expand one. `*` is any characters of a name, `?` one, `**` any number of folders, and every file
 * below when it ends the pattern. A name that starts with a dot is matched only by a part that
 * starts with one, as shells do. Sorted by their paths' characters, so that every system gives the
 * same order
 */

import type { LinkPlatform } from '../tools/bitsmixer/links/rules';

const WILD = /[*?]/;

/** A part of the pattern as a test of a name */
function partTest(part: string, caseless: boolean): (name: string) => boolean {
  const source = [...part]
    .map(char =>
      char === '*' ? '.*' : char === '?' ? '.' : char.replace(/[\\^$+.()|[\]{}]/g, '\\$&')
    )
    .join('');
  const pattern = new RegExp(`^${source}$`, caseless ? 'is' : 's');
  const dotted = part.startsWith('.');
  return name => (dotted || !name.startsWith('.')) && pattern.test(name);
}

/**
 * Where a pattern starts, as written: a UNC share (`//server/share/`), a drive's root (`C:/`), the
 * root (`/`), or nothing for the current folder; on Windows with `/` for `\`
 */
function rootOf(pattern: string, windows: boolean): { root: string; rest: string } {
  const path = windows ? pattern.replace(/\\/g, '/') : pattern;
  const found = windows
    ? (/^\/\/[^/]+\/[^/]+(\/|$)|^[A-Za-z]:\/|^\//.exec(path)?.[0] ?? '')
    : path.startsWith('/')
      ? '/'
      : '';
  const root = found && !found.endsWith('/') ? `${found}/` : found;
  return { root, rest: path.slice(found.length) };
}

/**
 * A pattern on a drive's current folder (`C:*.txt`): the program knows only its own current folder,
 * so it can't say which files that means
 */
export function isDriveRelative(pattern: string, platform: LinkPlatform): boolean {
  return platform === 'windows' && /^[A-Za-z]:(?![\\/])/.test(pattern);
}

const join = (folder: string, name: string) =>
  folder === '' ? name : folder.endsWith('/') ? `${folder}${name}` : `${folder}/${name}`;

/**
 * The files a pattern matches. Each path is the pattern's root and folders up to its first wildcard
 * as written (on Windows with `/` for `\`), then the names found, joined with `/`
 */
export function filesMatching(pattern: string, platform: LinkPlatform): string[] {
  const windows = platform === 'windows';
  const { root, rest } = rootOf(pattern, windows);
  const parts = rest.split('/').filter(Boolean);
  // The folders before the first wildcard are where the search starts
  const first = parts.findIndex(part => WILD.test(part));
  if (first < 0) return bineyeHost.fileKind(pattern) === 'file' ? [pattern] : [];
  const base = parts.slice(0, first).reduce(join, root);
  const tests = parts.slice(first).map(part => (part === '**' ? null : partTest(part, windows)));
  const found = new Set<string>();
  const walk = (folder: string, at: number) => {
    const test = tests[at];
    const entries = bineyeHost.listFolder(folder === '' ? '.' : folder) ?? [];
    const last = at === tests.length - 1;
    if (test === null) {
      // `**` as no folder, then as each folder below; at the end, each file below. Never through a
      // link, which may lead back up
      if (last) {
        for (const { name, kind } of entries)
          if (kind === 'file' && !name.startsWith('.')) found.add(join(folder, name));
      } else walk(folder, at + 1);
      for (const { name, kind, link } of entries)
        if (kind === 'folder' && !link && !name.startsWith('.')) walk(join(folder, name), at);
      return;
    }
    for (const { name, kind } of entries) {
      if (!test(name)) continue;
      if (last && kind === 'file') found.add(join(folder, name));
      else if (!last && kind === 'folder') walk(join(folder, name), at + 1);
    }
  };
  walk(base, 0);
  return [...found].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** An input file's name without its extension, and its extension, for `{name}` and `{ext}` */
export function nameAndExtension(path: string): { name: string; ext: string } {
  const file = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
  const dot = file.lastIndexOf('.');
  return dot > 0 ? { name: file.slice(0, dot), ext: file.slice(dot + 1) } : { name: file, ext: '' };
}
