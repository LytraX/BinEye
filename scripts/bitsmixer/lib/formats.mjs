// The format descriptions (src-shared/formats/<id>.bmf; ENGINE.md, "Format descriptions"), for the
// generators and the checks: each file's id and version, read from its `format` block. The engine
// parses the text itself (format/description.h); this reads only what the scripts need, with the
// same rules for comments and strings. Dependency-free: CMake runs it with plain Node.
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './ops.mjs';

export const FORMATS_DIR = path.join(REPO, 'src-shared', 'formats');
/** The descriptions only the tests read (never shipped) */
export const TEST_FORMATS_DIR = path.join(
  REPO,
  'src-shared',
  'cpp',
  'bitsmixer',
  'tests',
  'formats'
);

/**
 * A description's text without its comments (`#` and `//` to the line's end, outside strings) and
 * with its white space collapsed: two texts with the same tokens read the same
 */
export function bmfTokens(text) {
  let out = '';
  let space = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"' && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
      if (space && out) out += ' ';
      space = false;
      out += text.slice(i, j + 1);
      i = j;
    } else if (c === '#' || (c === '/' && text[i + 1] === '/')) {
      while (i < text.length && text[i] !== '\n') i++;
      space = true;
    } else if (/\s/.test(c)) {
      space = true;
    } else {
      if (space && out) out += ' ';
      space = false;
      out += c;
    }
  }
  return out;
}

/**
 * A description's tokens without its version's number: two texts with the same ones read the same,
 * whatever version each gives itself
 */
export function bmfTokensButVersion(text) {
  return bmfTokens(text).replace(
    /((?:^| )format (?:"[^"]*"|[A-Za-z_][A-Za-z0-9_]*) \{)(.*?)\}/,
    (_, head, block) => `${head}${block.replace(/(^ ?|; ?)version \d+ ?;/, '$1version;')}}`
  );
}

/** The `format` block's id and version (null when the text has none: the engine's check says why) */
export function bmfHeader(text) {
  const t = bmfTokens(text);
  const m = /(?:^| )format (?:"([^"]*)"|([A-Za-z_][A-Za-z0-9_]*)) \{(.*?)\}/.exec(t);
  if (!m) return null;
  const v = /(?:^ ?|; ?)version (\d+) ?;/.exec(m[3]);
  return { id: m[1] ?? m[2], version: v ? Number(v[1]) : null };
}

/** The descriptions in a folder: { id, version, file, text }, by id */
export function loadFormats(dir = FORMATS_DIR) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter(f => f.endsWith('.bmf'))
    .sort()
    .map(f => {
      const file = path.join(dir, f);
      const text = fs.readFileSync(file, 'utf8');
      const header = bmfHeader(text);
      const id = f.slice(0, -4);
      if (!header) throw new Error(`${path.relative(REPO, file)}: no format block`);
      if (header.id !== id)
        throw new Error(
          `${path.relative(REPO, file)}: its format id is "${header.id}", not "${id}"`
        );
      if (!header.version)
        throw new Error(`${path.relative(REPO, file)}: no version in its format block`);
      return { id, version: header.version, file, text };
    });
}

/** Read format's op (src-shared/ops/parse/format-read/), whose list of formats is generated */
export const FORMAT_READ_ID = 'parse.format.read';
export const FORMAT_READ_DIR = path.join(REPO, 'src-shared', 'ops', 'parse', 'format-read');

/** A description's id as an enum parameter's value: `macho-fat` is `machoFat`, `pe32+` `pe32Plus` */
export function formatParamValue(id) {
  return id
    .replace(/\+/g, '-plus')
    .replace(/-+([a-z0-9])/g, (_, c) => c.toUpperCase())
    .replace(/[^a-zA-Z0-9]/g, '');
}

/**
 * The detection catalog's ids a description reads: its format block's `detects "pe32", "pe32+";`,
 * or its own id when it has none
 */
export function bmfDetects(text) {
  const m = /(?:^| )format (?:"([^"]*)"|([A-Za-z_][A-Za-z0-9_]*)) \{(.*?)\}/.exec(bmfTokens(text));
  if (!m) return [];
  const d = /(?:^ ?|; ?)detects ((?:"[^"]*" ?, ?)*"[^"]*") ?;/.exec(m[3]);
  if (!d) return [m[1] ?? m[2]];
  return [...d[1].matchAll(/"([^"]*)"/g)].map(x => x[1]);
}

/** The `title` in a description's format block (the catalog's title for the format) */
export function bmfTitle(text) {
  const m = /(?:^| )format (?:"[^"]*"|[A-Za-z_][A-Za-z0-9_]*) \{(.*?)\}/.exec(bmfTokens(text));
  const t = m && /(?:^ ?|; ?)title "((?:[^"\\]|\\.)*)" ?;/.exec(m[1]);
  return t ? t[1] : null;
}

/**
 * What Read format's op.json and texts.en.json hold of the descriptions, generated from them and
 * never typed by hand (gen-format-read.mjs writes it; loadOps refuses a stale copy): its Format
 * parameter's values, *Detected* first, then each description by its title; their titles; the
 * descriptions in its cache key; and the formats the badge's *Read with…* offers it for (each
 * catalog id a description reads, `detects`, with that description). A
 * description another op names in its `formats` (Read PQ key's, which need their Kind) is left out.
 * `ownedElsewhere`: those ids
 */
export function formatReadParts(ownedElsewhere, formats = loadFormats()) {
  const listed = formats
    .filter(f => !ownedElsewhere.has(f.id))
    .map(f => ({ ...f, title: bmfTitle(f.text) ?? f.id }))
    .sort((a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }));
  return {
    values: ['detected', ...listed.map(f => formatParamValue(f.id))],
    titles: Object.fromEntries(listed.map(f => [formatParamValue(f.id), f.title])),
    formats: listed.map(f => f.id),
    reads: listed.flatMap(f =>
      bmfDetects(f.text).map(id => ({ id, params: { format: formatParamValue(f.id) } }))
    ),
  };
}
