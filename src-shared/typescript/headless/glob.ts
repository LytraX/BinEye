/**
 * A batch's files: the matches of a pattern, found by the program itself, as Windows' shells don't
 * expand one. `*` is any characters of a name, `?` one, `**` any number of folders. A name that
 * starts with a dot is matched only by a part that starts with one, as shells do. Sorted by their
 * paths' characters, so that every system gives the same order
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

/** The files a pattern matches, each path as the pattern's folders are written */
export function filesMatching(pattern: string, platform: LinkPlatform): string[] {
  const windows = platform === 'windows';
  const parts = pattern.split(windows ? /[\\/]/ : /\//);
  // The folders before the first wildcard are where the search starts
  const first = parts.findIndex(part => WILD.test(part));
  if (first < 0) return bineyeHost.fileKind(pattern) === 'file' ? [pattern] : [];
  const base = parts.slice(0, first).join('/');
  const tests = parts.slice(first).map(part => (part === '**' ? null : partTest(part, windows)));
  const found = new Set<string>();
  const join = (folder: string, name: string) => (folder === '' ? name : `${folder}/${name}`);
  const walk = (folder: string, at: number) => {
    const test = tests[at];
    const entries = bineyeHost.listFolder(folder === '' ? '.' : folder) ?? [];
    if (test === null) {
      // `**` as no folder, then as each folder below
      if (at + 1 < tests.length) walk(folder, at + 1);
      for (const { name, kind } of entries)
        if (kind === 'folder' && !name.startsWith('.')) walk(join(folder, name), at);
      return;
    }
    const last = at === tests.length - 1;
    for (const { name, kind } of entries) {
      if (!test(name)) continue;
      if (last && kind === 'file') found.add(join(folder, name));
      else if (!last && kind === 'folder') walk(join(folder, name), at + 1);
    }
  };
  // A pattern from the root: its first part is empty
  walk(first === 1 && parts[0] === '' ? '/' : base, 0);
  return [...found]
    .map(path => path.replace(/^\/\//, '/'))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** An input file's name without its extension, and its extension, for `{name}` and `{ext}` */
export function nameAndExtension(path: string): { name: string; ext: string } {
  const file = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
  const dot = file.lastIndexOf('.');
  return dot > 0 ? { name: file.slice(0, dot), ext: file.slice(dot + 1) } : { name: file, ext: '' };
}
