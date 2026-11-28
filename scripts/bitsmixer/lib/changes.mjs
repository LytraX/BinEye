// What changed against a base ref, for the checks that test only what changed: the version bump
// (check-version-bump.mjs) and the fuzz job (fuzz.mjs). Both compare the base with the working
// tree (on CI, the checkout), untracked files included.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { REPO } from './ops.mjs';

export function git(args) {
  const r = spawnSync('git', args, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 << 20 });
  return { ok: r.status === 0, out: r.stdout ?? '' };
}

/** True if `ref` names a commit here */
export function isCommit(ref) {
  return git(['rev-parse', '--verify', `${ref}^{commit}`]).ok;
}

/** The files under `paths` (repo-relative, forward slashes) changed since `base`, untracked ones too */
export function changedFiles(base, paths = []) {
  const changed = git(['diff', '--name-only', base, '--', ...paths]).out.split('\n');
  const untracked = git(['ls-files', '--others', '--exclude-standard', '--', ...paths]).out.split(
    '\n'
  );
  return [...new Set([...changed, ...untracked].filter(Boolean))];
}

/** An op's folder, repo-relative with forward slashes */
export function opFolder(op) {
  return path.relative(REPO, op.dir).split(path.sep).join('/');
}

/** The document container's reader (tests/fuzz_container.cpp), fuzzed beside the ops */
export const CONTAINER_TARGET = 'container';

/** Files only the container's target depends on (the core's changes run it with every op) */
export const FUZZ_CONTAINER = ['src-shared/cpp/bitsmixer/tests/fuzz_container.cpp'];

/** JSONPath and the record (tests/fuzz_jsonpath.cpp), fuzzed beside the ops */
export const JSONPATH_TARGET = 'jsonpath';

/** A repeating node in the evaluator (tests/fuzz_repeat.cpp), fuzzed beside the ops */
export const REPEAT_TARGET = 'repeat';

/**
 * Parse YAML's and Parse TOML's parsers and their records (tests/fuzz_structured.cpp),
 * fuzzed beside the ops, with the record's library
 */
export const YAML_TARGET = 'yaml';
export const TOML_TARGET = 'toml';
/** Parse JSON's dialects and the comments (tests/fuzz_structured.cpp too) */
export const JSON5_TARGET = 'json5';

/** Parse XML and XPath (tests/fuzz_xml.cpp), fuzzed beside the ops, with the record's library */
export const XML_TARGET = 'xml';
export const XPATH_TARGET = 'xpath';
/** Parse HTML and CSS selectors (tests/fuzz_html.cpp), as XML's */
export const HTML_TARGET = 'html';
export const CSS_TARGET = 'css';
/** Format YAML, Format TOML and XML to JSON (tests/fuzz_convert.cpp), as XML's */
export const CONVERT_TARGET = 'convert';
/** Lists and the run per item in the evaluator (tests/fuzz_list.cpp), as repeat's */
export const LIST_TARGET = 'list';
/** The regex engine and the text ops (tests/fuzz_regex.cpp, tests/fuzz_text.cpp) */
export const REGEX_TARGET = 'regex';
export const TEXT_TARGET = 'text';
/** The number reader, Number to text, Read and Write number (tests/fuzz_number.cpp) */
export const NUMBER_TARGET = 'number';
/** Files only the number target depends on (the core's changes run it with every op) */
export const FUZZ_NUMBER = [
  'src-shared/cpp/bitsmixer/tests/fuzz_number.cpp',
  'src-shared/ops/bridge/read-number/',
  'src-shared/ops/bridge/write-number/',
  'src-shared/ops/bridge/number-to-text/',
];
/** The Check monitor's byte ops: Equal, Contains bytes, Is valid UTF-8 (tests/fuzz_check.cpp) */
export const CHECK_TARGET = 'check';
/** Files only the check target depends on (the core's changes run it with every op) */
export const FUZZ_CHECK = [
  'src-shared/cpp/bitsmixer/tests/fuzz_check.cpp',
  'src-shared/ops/bytes/equal/',
  'src-shared/ops/bytes/contains/',
  'src-shared/ops/text/valid-utf8/',
];
/** The hashes, HMAC and the checksums, whole and in pieces (tests/fuzz_hash.cpp) */
export const HASH_TARGET = 'hash';
/** Files only the hash target depends on (the core's changes run it with every op) */
export const FUZZ_HASH = [
  'src-shared/cpp/bitsmixer/tests/fuzz_hash.cpp',
  'src-shared/cpp/bineye/hash/',
  'src-shared/ops/hash/',
];
/**
 * The ciphers and the post-quantum ops: round trips in pieces, hostile input
 * (tests/fuzz_cipher.cpp; DES and Blowfish)
 */
export const CIPHER_TARGET = 'cipher';
/** Files only the cipher target depends on (the core's changes run it with every op) */
export const FUZZ_CIPHER = [
  'src-shared/cpp/bitsmixer/tests/fuzz_cipher.cpp',
  'src-shared/cpp/bineye/cipher/',
  'src-shared/ops/cipher/aes-encrypt/',
  'src-shared/ops/cipher/aes-decrypt/',
  'src-shared/ops/cipher/chacha20/',
  'src-shared/ops/cipher/chacha20-poly1305-encrypt/',
  'src-shared/ops/cipher/chacha20-poly1305-decrypt/',
  'src-shared/ops/cipher/des-encrypt/',
  'src-shared/ops/cipher/des-decrypt/',
  'src-shared/ops/cipher/blowfish-encrypt/',
  'src-shared/ops/cipher/blowfish-decrypt/',
  'src-shared/ops/pq/',
];
/** The compression ops: round trips in pieces, hostile input (tests/fuzz_compress.cpp) */
export const COMPRESS_TARGET = 'compress';
/** Files only the compress target depends on (the core's changes run it with every op) */
export const FUZZ_COMPRESS = [
  'src-shared/cpp/bitsmixer/tests/fuzz_compress.cpp',
  'src-shared/cpp/bineye/compress/',
  'src-shared/ops/compress/',
];
/** The archive ops: hostile ZIPs, tars, 7z and RAR (tests/fuzz_archive.cpp) */
export const ARCHIVE_TARGET = 'archive';
/** Files only the archive target depends on (the core's changes run it with every op) */
export const FUZZ_ARCHIVE = [
  'src-shared/cpp/bitsmixer/tests/fuzz_archive.cpp',
  'src-shared/cpp/bineye/compress/',
  // libarchive's readers, built from their source: only the archive ops link them
  'src-shared/cpp/libarchive/',
  'src-shared/ops/compress/archive-list/',
  'src-shared/ops/compress/archive-extract/',
];
/** Parse media: hostile images behind each format's signature (tests/fuzz_media.cpp) */
export const MEDIA_TARGET = 'media';
/** Files only the media target depends on (the core's changes run it with every op) */
export const FUZZ_MEDIA = [
  'src-shared/cpp/bitsmixer/tests/fuzz_media.cpp',
  'src-shared/cpp/bineye/media/',
  'src-shared/cpp/bineye/record/tree_record.cpp',
  'src-shared/cpp/bineye/record/tree_record.h',
  'src-shared/ops/parse/media-parse/',
];
export const FORMAT_TARGET = 'format';
const FUZZ_FORMAT = [
  'src-shared/cpp/bitsmixer/tests/fuzz_format.cpp',
  'src-shared/cpp/bineye/detect/',
  'src-shared/cpp/bineye/media/',
  'src-shared/cpp/bineye/compress/tar.cpp',
];
/** Files the regex and text targets depend on beside the core's (which run them with every op) */
export const FUZZ_TEXT = [
  'src-shared/cpp/bineye/text/',
  'src-shared/cpp/bitsmixer/tests/fuzz_regex.cpp',
  'src-shared/cpp/bitsmixer/tests/fuzz_text.cpp',
];
/** Files only the list target depends on (the core's changes run it with every op) */
export const FUZZ_LIST = ['src-shared/cpp/bitsmixer/tests/fuzz_list.cpp'];

/** Files only the repeat target depends on (the core's changes run it with every op) */
export const FUZZ_REPEAT = ['src-shared/cpp/bitsmixer/tests/fuzz_repeat.cpp'];

/**
 * The record's library (record/): the jsonpath target and the ops built on it (Parse JSON and the
 * pins, `parse.*`) when it changes
 */
export const FUZZ_RECORD = [
  'src-shared/cpp/bineye/record/',
  'src-shared/cpp/bitsmixer/tests/fuzz_jsonpath.cpp',
  'src-shared/cpp/bitsmixer/tests/fuzz_structured.cpp',
  'src-shared/cpp/bitsmixer/tests/fuzz_xml.cpp',
  'src-shared/cpp/bitsmixer/tests/fuzz_html.cpp',
  'src-shared/cpp/bitsmixer/tests/fuzz_convert.cpp',
];

/**
 * What a change to these files means for the fuzz targets:
 * - the engine's core, the fuzz harness, the build or the vcpkg ports: every op and the
 *   container's reader (`all`);
 * - an op's folder: that op; the container's own target: it;
 * - anything else: nothing.
 */
export const FUZZ_CORE = [
  'src-shared/cpp/bineye/core/',
  'src-shared/cpp/bitsmixer/engine/',
  'src-shared/cpp/vcpkg-ports/',
  'src-shared/cpp/triplets/',
  'src-shared/cpp/CMakeLists.txt',
  'src-shared/cpp/bitsmixer/CMakeLists.txt',
  'src-shared/cpp/bitsmixer/tests/fuzz_op.cpp',
  'src-shared/ops/op.schema.json',
  'src-shared/ops/shared-params.json',
  'src-shared/ops/engine.texts.en.json',
  'scripts/bitsmixer/fuzz.mjs',
  'scripts/bitsmixer/build-engine.mjs',
  'scripts/bitsmixer/gen-op-table.mjs',
  'scripts/bitsmixer/lib/',
  'vcpkg.json',
  'vcpkg-configuration.json',
  '.github/workflows/bitsmixer-engine.yml',
];

export function fuzzPlan(base, ops) {
  const files = changedFiles(base);
  const core = files.filter(f =>
    FUZZ_CORE.some(c => (c.endsWith('/') ? f.startsWith(c) : f === c))
  );
  if (core.length)
    return {
      mode: 'all',
      ops: [
        ...ops.map(o => o.spec.id),
        CONTAINER_TARGET,
        JSONPATH_TARGET,
        REPEAT_TARGET,
        YAML_TARGET,
        TOML_TARGET,
        JSON5_TARGET,
        XML_TARGET,
        XPATH_TARGET,
        HTML_TARGET,
        CSS_TARGET,
        CONVERT_TARGET,
        LIST_TARGET,
        REGEX_TARGET,
        TEXT_TARGET,
        NUMBER_TARGET,
        CHECK_TARGET,
        HASH_TARGET,
        CIPHER_TARGET,
        COMPRESS_TARGET,
        ARCHIVE_TARGET,
        MEDIA_TARGET,
        FORMAT_TARGET,
      ],
      reasons: core,
    };
  const picked = [];
  const reasons = [];
  const container = files.filter(f => FUZZ_CONTAINER.includes(f));
  if (container.length) {
    picked.push(CONTAINER_TARGET);
    reasons.push(...container);
  }
  const repeat = files.filter(f => FUZZ_REPEAT.includes(f));
  if (repeat.length) {
    picked.push(REPEAT_TARGET);
    reasons.push(...repeat);
  }
  const lists = files.filter(f => FUZZ_LIST.includes(f));
  if (lists.length) {
    picked.push(LIST_TARGET);
    reasons.push(...lists);
  }
  const text = files.filter(f =>
    FUZZ_TEXT.some(c => (c.endsWith('/') ? f.startsWith(c) : f === c))
  );
  if (text.length) {
    picked.push(REGEX_TARGET, TEXT_TARGET);
    reasons.push(...text);
  }
  const num = files.filter(f =>
    FUZZ_NUMBER.some(c => (c.endsWith('/') ? f.startsWith(c) : f === c))
  );
  if (num.length) {
    picked.push(NUMBER_TARGET);
    reasons.push(...num);
  }
  const chk = files.filter(f =>
    FUZZ_CHECK.some(c => (c.endsWith('/') ? f.startsWith(c) : f === c))
  );
  if (chk.length) {
    picked.push(CHECK_TARGET);
    reasons.push(...chk);
  }
  const hsh = files.filter(f => FUZZ_HASH.some(c => (c.endsWith('/') ? f.startsWith(c) : f === c)));
  if (hsh.length) {
    picked.push(HASH_TARGET);
    reasons.push(...hsh);
  }
  const cip = files.filter(f =>
    FUZZ_CIPHER.some(c => (c.endsWith('/') ? f.startsWith(c) : f === c))
  );
  if (cip.length) {
    picked.push(CIPHER_TARGET);
    reasons.push(...cip);
  }
  const cmp = files.filter(f =>
    FUZZ_COMPRESS.some(c => (c.endsWith('/') ? f.startsWith(c) : f === c))
  );
  if (cmp.length) {
    picked.push(COMPRESS_TARGET);
    reasons.push(...cmp);
  }
  const arc = files.filter(f =>
    FUZZ_ARCHIVE.some(c => (c.endsWith('/') ? f.startsWith(c) : f === c))
  );
  if (arc.length) {
    picked.push(ARCHIVE_TARGET);
    reasons.push(...arc);
  }
  const med = files.filter(f =>
    FUZZ_MEDIA.some(c => (c.endsWith('/') ? f.startsWith(c) : f === c))
  );
  if (med.length) {
    picked.push(MEDIA_TARGET);
    reasons.push(...med);
  }
  const formats = files.filter(f =>
    FUZZ_FORMAT.some(c => (c.endsWith('/') ? f.startsWith(c) : f === c))
  );
  if (formats.length) {
    picked.push(FORMAT_TARGET);
    reasons.push(...formats);
  }
  const rec = files.filter(f =>
    FUZZ_RECORD.some(c => (c.endsWith('/') ? f.startsWith(c) : f === c))
  );
  if (rec.length) {
    picked.push(
      JSONPATH_TARGET,
      YAML_TARGET,
      TOML_TARGET,
      JSON5_TARGET,
      XML_TARGET,
      XPATH_TARGET,
      HTML_TARGET,
      CSS_TARGET,
      CONVERT_TARGET
    );
    reasons.push(...rec);
  }
  for (const op of ops) {
    const dir = `${opFolder(op)}/`;
    const mine = files.filter(f => f.startsWith(dir));
    if (rec.length && op.spec.id.startsWith('parse.')) mine.push(...rec);
    if (mine.length) {
      picked.push(op.spec.id);
      reasons.push(...mine);
    }
  }
  return { mode: picked.length ? 'ops' : 'none', ops: picked, reasons };
}
