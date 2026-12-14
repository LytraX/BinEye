// What changed against a base ref, for the checks that test only what changed: the version bump
// (check-version-bump.mjs), the size each op adds (wasm-size.mjs) and the fuzz job (fuzz.mjs).
// They compare the base with the working tree (on CI, the checkout), untracked files included.
//
// They read code, not text: a C, C++, TS or JS file whose tokens are the base's, comments aside
// (scripts/utils/comments.ts, sameCode), hasn't changed. A comment changes no op's output, size or
// what a fuzzer finds, so it starts no per-op work. Every other file (vectors, op.json, CMake,
// data) counts as changed when its text does.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { bmfHeader, bmfTokensButVersion } from './formats.mjs';
import { REPO } from './ops.mjs';
import { sameCode, syntaxOf } from '../../utils/comments.ts';

export function git(args, repo = REPO) {
  const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8', maxBuffer: 64 << 20 });
  return { ok: r.status === 0, out: r.stdout ?? '' };
}

/** True if `ref` names a commit here */
export function isCommit(ref) {
  return git(['rev-parse', '--verify', `${ref}^{commit}`]).ok;
}

/** The files under `paths` (repo-relative, forward slashes) changed since `base`, untracked ones too */
export function changedFiles(base, paths = [], repo = REPO) {
  const changed = git(['diff', '--name-only', base, '--', ...paths], repo).out.split('\n');
  const untracked = git(
    ['ls-files', '--others', '--exclude-standard', '--', ...paths],
    repo
  ).out.split('\n');
  return [...new Set([...changed, ...untracked].filter(Boolean))];
}

/** Of `files` (changed since `base`), those whose code changed: see the header */
function withCodeChanges(base, files, repo) {
  return files.filter(f => {
    const syntax = syntaxOf(f);
    if (syntax !== 'c' && syntax !== 'ts') return true;
    const was = git(['show', `${base}:${f}`], repo);
    const file = path.join(repo, f);
    const now = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    return !sameCode(was.ok ? was.out : null, now, syntax, f);
  });
}

/** The files under `paths` whose code changed since `base` (a file added or removed has) */
export function changedCode(base, paths = [], repo = REPO) {
  return withCodeChanges(base, changedFiles(base, paths, repo), repo);
}

/** An op's folder, repo-relative with forward slashes */
export function opFolder(op, repo = REPO) {
  return path.relative(repo, op.dir).split(path.sep).join('/');
}

/** The record library: code the record ops include from outside their folders */
export const RECORD_LIB = 'src-shared/cpp/bineye/record/';
/** The shared engine code (record/, format/, text/ …): each folder a library an op may include */
export const SHARED_LIB = 'src-shared/cpp/bineye/';
/** The engine's core: its changes are every op's, so an op's include of it isn't followed */
const CORE = 'core';

const INCLUDE = /^[ \t]*#[ \t]*include[ \t]*"([^"]+)"/gm;

/**
 * The shared engine files an op's code includes (repo-relative, sorted), directly or through
 * another of them: each header with the .cpp beside it, and the .inc files they include, in every
 * folder of src-shared/cpp/bineye/ but the core. Read from the tree's files, so a change to any of
 * them is the op's change, as its own code's is. An include outside them (the engine's core,
 * engine/) isn't followed: the core's changes are every op's
 */
export function includedSharedFiles(op, repo = REPO) {
  const found = new Set();
  const read = rel => {
    const file = path.join(repo, rel);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  };
  const folders = new Set();
  // An include names a library file as "<folder>/x.h" from anywhere, or as "x.h" from inside its
  // own folder
  const visit = (text, folder) => {
    for (const m of text.matchAll(INCLUDE)) {
      const name = m[1];
      let rel = null;
      const slash = name.indexOf('/');
      if (slash > 0 && name.lastIndexOf('/') === slash && name.slice(0, slash) !== CORE)
        rel = SHARED_LIB + name;
      else if (folder && slash < 0) rel = SHARED_LIB + folder + '/' + name;
      if (!rel || found.has(rel)) continue;
      const own = read(rel);
      if (own === null) continue;
      const at = rel.slice(SHARED_LIB.length, rel.lastIndexOf('/'));
      found.add(rel);
      folders.add(at);
      visit(own, at);
      if (rel.endsWith('.h')) {
        const cpp = rel.slice(0, -2) + '.cpp';
        const body = found.has(cpp) ? null : read(cpp);
        if (body !== null) {
          found.add(cpp);
          visit(body, at);
        }
      }
    }
  };
  const dir = path.join(repo, opFolder(op, repo));
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (/\.(cpp|h|inc)$/.test(f)) visit(fs.readFileSync(path.join(dir, f), 'utf8'), null);
  }
  // A library .cpp without a header of its own (convert_toml.cpp) is the code of a header it
  // includes that has no .cpp of its own (convert_internal.h): it joins when that header did
  for (let grew = true; grew; ) {
    grew = false;
    for (const folder of [...folders]) {
      const lib = path.join(repo, SHARED_LIB, folder);
      const orphans = fs
        .readdirSync(lib)
        .filter(f => f.endsWith('.cpp') && !fs.existsSync(path.join(lib, f.slice(0, -4) + '.h')))
        .map(f => `${SHARED_LIB}${folder}/${f}`);
      for (const rel of orphans) {
        if (found.has(rel)) continue;
        const text = read(rel);
        const joins = [...text.matchAll(INCLUDE)].some(m => {
          const h = m[1].includes('/') ? SHARED_LIB + m[1] : `${SHARED_LIB}${folder}/${m[1]}`;
          return (
            h.endsWith('.h') &&
            found.has(h) &&
            !fs.existsSync(path.join(repo, h.slice(0, -2) + '.cpp'))
          );
        });
        if (joins) {
          found.add(rel);
          visit(text, folder);
          grew = true;
        }
      }
    }
  }
  return [...found].sort();
}

/** The record library's part of them (the files the record ops share) */
export function includedRecordFiles(op, repo = REPO) {
  return includedSharedFiles(op, repo).filter(f => f.startsWith(RECORD_LIB));
}

/** An op.json's text without its version, or null when it isn't JSON */
function opJsonButVersion(text) {
  try {
    const spec = JSON.parse(text);
    if (spec && typeof spec === 'object') delete spec.version;
    return canonicalJson(spec);
  } catch {
    return null;
  }
}

/**
 * True if an op.json changed since `base` in more than its version. A version raised alone (the
 * version check asks for it when a shared file the op includes changes) changes none of the op's
 * own code
 */
function opJsonChanged(base, file, repo) {
  const was = git(['show', `${base}:${file}`], repo);
  const abs = path.join(repo, file);
  if (!was.ok || !fs.existsSync(abs)) return true;
  const before = opJsonButVersion(was.out);
  return before === null || before !== opJsonButVersion(fs.readFileSync(abs, 'utf8'));
}

/**
 * The ops whose own built files (.cpp, .h, op.json, texts.en.json in their folder; the vectors
 * aren't built in) changed in code since `base`: a new op, or a change in its folder. An op.json
 * whose version alone was raised isn't a change. A shared file the op includes isn't followed: the
 * size step's question is what the op itself adds (sharedChanges names those files)
 */
export function changedOps(base, ops, repo = REPO) {
  return ops
    .filter(op =>
      changedCode(base, [opFolder(op, repo)], repo).some(
        f =>
          !f.includes('/vectors/') &&
          /(\.cpp|\.h|\/op\.json|\/texts\.en\.json)$/.test(f) &&
          (!f.endsWith('/op.json') || opJsonChanged(base, f, repo))
      )
    )
    .map(op => op.spec.id);
}

/**
 * The shared engine files (src-shared/cpp/bineye/) whose code changed since `base`, and how many of
 * `ops` include one of them (includedSharedFiles). A change in the engine's core is every op's: the
 * count is all of them
 */
export function sharedChanges(base, ops, repo = REPO) {
  const files = changedCode(base, [SHARED_LIB], repo).sort();
  if (!files.length) return { files, ops: 0 };
  if (files.some(f => f.startsWith(`${SHARED_LIB}${CORE}/`))) return { files, ops: ops.length };
  const changed = new Set(files);
  const including = ops.filter(op => includedSharedFiles(op, repo).some(f => changed.has(f)));
  return { files, ops: including.length };
}

/** JSON text of a value with every object's members by name, so a reordering isn't a change */
function canonicalJson(v) {
  const sorted = x =>
    x && typeof x === 'object'
      ? Array.isArray(x)
        ? x.map(sorted)
        : Object.fromEntries(
            Object.keys(x)
              .sort()
              .map(k => [k, sorted(x[k])])
          )
      : x;
  return JSON.stringify(sorted(v));
}

/**
 * The steps of an op's examples.json (its text before and now) whose expected results changed: an
 * example is an op's output, as a vector is (check-version-bump.mjs). A step is matched by what it
 * runs, the example's graph and the step's request, never by its name or its example's id, so a
 * rename alone changes nothing and can't hide a changed result. A step whose graph and request the
 * base hasn't (a new one, or one that runs another graph) changes no expectation.
 *
 * Returns each changed step as { name: "<example id> / <step name>" (now), ops: the op ids its
 * graph runs }, so a change can be put down to another op of the graph that changed too
 */
export function changedExampleResults(beforeText, nowText) {
  const steps = text => {
    const out = [];
    for (const ex of JSON.parse(text).examples ?? []) {
      const ops = [
        ...new Set(
          Object.values(ex.graph?.nodes ?? {})
            .filter(n => n?.type === 'op')
            .map(n => n.op)
        ),
      ].sort();
      for (const st of ex.steps ?? []) {
        out.push({
          name: `${ex.id} / ${st.name}`,
          ops,
          run: canonicalJson([ex.graph, st.request]),
          expect: canonicalJson(st.expect),
        });
      }
    }
    return out;
  };
  // What the base expects of each graph and request: a step it has twice is unchanged when now's
  // expectation is either one
  const before = new Map();
  for (const st of steps(beforeText)) {
    if (!before.has(st.run)) before.set(st.run, new Set());
    before.get(st.run).add(st.expect);
  }
  return steps(nowText)
    .filter(st => before.has(st.run) && !before.get(st.run).has(st.expect))
    .map(({ name, ops }) => ({ name, ops }));
}

/**
 * The last release: the newest vX.Y.Z tag that HEAD descends from, by its numbers. A pre-release's
 * tag (v4.3.0-beta.1) and any other tag (ext-v1.0.4) isn't one. Throws when there is none
 */
export function lastRelease(repo = REPO) {
  const numbers = tag => /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag)?.slice(1).map(Number);
  const tags = git(['tag', '--merged', 'HEAD'], repo)
    .out.split(/\r?\n/)
    .filter(numbers)
    .sort((a, b) => {
      const [x, y] = [numbers(a), numbers(b)];
      return y[0] - x[0] || y[1] - x[1] || y[2] - x[2];
    });
  if (!tags.length) {
    throw new Error(
      'no release tag (vX.Y.Z) among the ancestors of HEAD: fetch the tags (git fetch --tags; a shallow clone needs --unshallow too), or name a base with --base <ref>'
    );
  }
  return tags[0];
}

/**
 * The verdict on one version, an op's or a format description's: a version counts releases, so
 * against the last one it is the base's + 1 when the thing changed, however many times it did, the
 * base's when it didn't, and 1 when the base hasn't it. `base` is its version at the base (null:
 * new), `reasons` what changed, `same` what is said of one that didn't change, `noted` is added to
 * the line. Returns { id, ok, line }; a failed one's line says the version it must have
 */
function versionVerdict({ id, base, version, reasons, same, noted = '', baseName }) {
  const why = reasons.join('; ');
  const must = base === null ? 1 : reasons.length ? base + 1 : base;
  if (version === must) {
    if (base === null) return { id, ok: true, line: `${id}: new since ${baseName} (version 1)` };
    return reasons.length
      ? { id, ok: true, line: `${id}: version ${base} -> ${version} (${why})${noted}` }
      : { id, ok: true, line: `${id}: ${same} (version ${version})${noted}` };
  }
  const because =
    base === null
      ? `it's new since ${baseName}`
      : reasons.length
        ? `it's ${base} in ${baseName}, and ${why}`
        : `it's ${base} in ${baseName}, with ${same}`;
  return {
    id,
    ok: false,
    line: `${id}: FAIL: version ${version} must be ${must}: ${because}${noted}`,
  };
}

/**
 * The version check's verdict on each op. `entries`: { id, base (its version at the base, null when
 * it is new), version, reasons (its code, vectors or library changes), examples (its changed example
 * results, changedExampleResults) }.
 *
 * An op changed since the base when it is new, its version was raised, or it has a reason. An
 * example's changed result is its own op's reason only when no other op its graph runs changed:
 * otherwise it is put down to those ops (a parser before the op or a formatter after it), which the
 * check holds to their own rules, and the line names them: the example's op hasn't changed for it,
 * and keeps the base's version. Returns versionVerdict's { id, ok, line } per entry, `baseName`
 * naming the base
 */
export function opVersionVerdicts(entries, baseName = 'the base') {
  const changed = new Set(
    entries.filter(e => e.base === null || e.version > e.base || e.reasons.length).map(e => e.id)
  );
  const known = new Set(entries.map(e => e.id));
  return entries.map(e => {
    const reasons = [...e.reasons];
    const notes = [];
    for (const ex of e.examples) {
      // An op the graph runs that isn't an op here any more is gone: it changed too, and the line
      // says it was removed
      const others = ex.ops.filter(o => o !== e.id && known.has(o) && changed.has(o));
      const removed = ex.ops.filter(o => o !== e.id && !known.has(o));
      if (others.length || removed.length) {
        const parts = [];
        if (others.length) parts.push(`${others.join(', ')}, which changed`);
        if (removed.length) {
          parts.push(`${removed.join(', ')}, which ${removed.length > 1 ? 'were' : 'was'} removed`);
        }
        notes.push(`the example "${ex.name}" changed with ${parts.join(', and with ')}`);
      } else {
        reasons.push(`the expected result of the example "${ex.name}" changed`);
      }
    }
    return versionVerdict({
      ...e,
      reasons,
      same: 'unchanged code and outputs',
      noted: notes.length ? `; ${notes.join('; ')}` : '',
      baseName,
    });
  });
}

/**
 * The same verdict on each format description (.bmf) in `dir` against `base`: one changed when its
 * tokens did, comments, spacing and the version itself aside
 */
export function formatVersionVerdicts(base, dir, repo = REPO) {
  const rel = path.relative(repo, dir).split(path.sep).join('/');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.bmf')) : [];
  return files.sort().map(file => {
    const now = fs.readFileSync(path.join(dir, file), 'utf8');
    const was = git(['show', `${base}:${rel}/${file}`], repo);
    const version = text => bmfHeader(text)?.version ?? 0;
    const changed = was.ok && bmfTokensButVersion(was.out) !== bmfTokensButVersion(now);
    return versionVerdict({
      id: `format ${file}`,
      base: was.ok ? version(was.out) : null,
      version: version(now),
      reasons: changed ? ['its description changed'] : [],
      same: 'an unchanged description',
      baseName: base,
    });
  });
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
/** The trees: the Tree op's rows, Set, Delete and Merge (tests/fuzz_tree.cpp), as XML's */
export const TREE_TARGET = 'tree';
/** Parse CSV and Format CSV, read, written and read back (tests/fuzz_csv.cpp), as XML's */
export const CSV_TARGET = 'csv';
/** Template: its slots and values against a reference (tests/fuzz_template.cpp), as XML's too */
export const TEMPLATE_TARGET = 'template';
/** Files only the template target depends on (the record's changes run it too) */
export const FUZZ_TEMPLATE = [
  'src-shared/cpp/bitsmixer/tests/fuzz_template.cpp',
  'src-shared/ops/text/template/',
];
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
/**
 * The charcode and escape ops, each family's reading op on any bytes and its writing op read
 * back (tests/fuzz_escapes.cpp, built once a family)
 */
export const CHARCODE_TARGET = 'charcode';
export const STRING_ESCAPE_TARGET = 'string-escape';
export const UNICODE_ESCAPE_TARGET = 'unicode-escape';
/** Files only each family's target depends on (the core's changes run them with every op) */
export const FUZZ_ESCAPES = {
  [CHARCODE_TARGET]: [
    'src-shared/cpp/bitsmixer/tests/fuzz_escapes.cpp',
    'src-shared/cpp/bineye/text/utf8_reader.h',
    'src-shared/ops/encode/charcode-encode/',
    'src-shared/ops/encode/charcode-decode/',
  ],
  [STRING_ESCAPE_TARGET]: [
    'src-shared/cpp/bitsmixer/tests/fuzz_escapes.cpp',
    'src-shared/cpp/bineye/text/utf8_reader.h',
    'src-shared/ops/encode/string-escape/',
    'src-shared/ops/encode/string-unescape/',
  ],
  [UNICODE_ESCAPE_TARGET]: [
    'src-shared/cpp/bitsmixer/tests/fuzz_escapes.cpp',
    'src-shared/cpp/bineye/text/utf8_reader.h',
    'src-shared/ops/encode/unicode-escape/',
    'src-shared/ops/encode/unicode-unescape/',
  ],
};
/**
 * Normalise Unicode and Remove Diacritics: their agreements (idempotent, NFC(NFD(x)) = NFC(x),
 * the same whatever the pieces) on any bytes (tests/fuzz_normalize.cpp)
 */
export const NORMALIZE_TARGET = 'normalize';
/** Files only the normalize target depends on (the core's changes run it with every op) */
export const FUZZ_NORMALIZE = [
  'src-shared/cpp/bitsmixer/tests/fuzz_normalize.cpp',
  'src-shared/cpp/bineye/text/unicode.cpp',
  'src-shared/cpp/bineye/text/unicode.h',
  'src-shared/cpp/bineye/text/unicode_tables.inc',
  'src-shared/cpp/bineye/text/utf8_reader.h',
  'src-shared/ops/text/normalize/',
  'src-shared/ops/text/remove-diacritics/',
];
/**
 * Filter bytes, Remove ANSI, Change IP format and MIME header decode: each op's agreements on any
 * bytes, whole and cut (tests/fuzz_filters.cpp, built once an op)
 */
export const FILTER_BYTES_TARGET = 'filter-bytes';
export const ANSI_TARGET = 'ansi';
export const IP_TARGET = 'ip';
export const MIME_TARGET = 'mime';
/** Files only each of these targets depends on (the core's changes run them with every op) */
export const FUZZ_FILTERS = {
  [FILTER_BYTES_TARGET]: [
    'src-shared/cpp/bitsmixer/tests/fuzz_filters.cpp',
    'src-shared/ops/bytes/filter/',
  ],
  [ANSI_TARGET]: [
    'src-shared/cpp/bitsmixer/tests/fuzz_filters.cpp',
    'src-shared/ops/text/ansi-remove/',
  ],
  [IP_TARGET]: [
    'src-shared/cpp/bitsmixer/tests/fuzz_filters.cpp',
    'src-shared/ops/text/ip-convert/',
  ],
  [MIME_TARGET]: [
    'src-shared/cpp/bitsmixer/tests/fuzz_filters.cpp',
    'src-shared/cpp/bineye/text/charset_names.cpp',
    'src-shared/cpp/bineye/text/charset_names.h',
    'src-shared/cpp/bineye/text/codec.h',
    'src-shared/ops/encode/mime-decode/',
  ],
};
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
  'src-shared/ops/pki/x25519-agree/',
  'src-shared/ops/pq/',
];
/**
 * The JWT ops: hostile tokens, keys and headers, Sign into Verify, changed tokens
 * (tests/fuzz_jwt.cpp)
 */
export const JWT_TARGET = 'jwt';
/** Files only the jwt target depends on (the core's changes run it with every op) */
export const FUZZ_JWT = [
  'src-shared/cpp/bitsmixer/tests/fuzz_jwt.cpp',
  'src-shared/ops/token/',
  'src-shared/cpp/bineye/pki/',
];
/**
 * The keys and certificates ops: Parse ASN.1, PEM and OIDs read and written back, Parse X.509 and
 * Public key on hostile bytes (tests/fuzz_pki.cpp)
 */
export const PKI_TARGET = 'pki';
/** Files only the pki target depends on (the core's changes run it with every op) */
export const FUZZ_PKI = [
  'src-shared/cpp/bitsmixer/tests/fuzz_pki.cpp',
  'src-shared/cpp/bineye/pki/',
  'src-shared/ops/pki/',
  'src-shared/ops/encode/pem-decode/',
  'src-shared/ops/encode/pem-encode/',
  'src-shared/ops/encode/oid-decode/',
  'src-shared/ops/encode/oid-encode/',
  'src-shared/ops/parse/asn1-parse/',
];
/**
 * The web values ops: Parse cookies and Parse URI on hostile text, and what they read composed and
 * read back (tests/fuzz_web.cpp, a build each)
 */
export const COOKIE_TARGET = 'cookie';
export const URI_TARGET = 'uri';
/** Files only the cookie and uri targets depend on (the core's changes run them with every op) */
export const FUZZ_WEB = {
  [COOKIE_TARGET]: [
    'src-shared/cpp/bitsmixer/tests/fuzz_web.cpp',
    'src-shared/ops/web/web.h',
    'src-shared/ops/web/cookie-parse/',
    'src-shared/ops/web/cookie-compose/',
  ],
  [URI_TARGET]: [
    'src-shared/cpp/bitsmixer/tests/fuzz_web.cpp',
    'src-shared/ops/web/web.h',
    'src-shared/ops/web/uri-parse/',
    'src-shared/ops/web/uri-compose/',
  ],
};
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
/** Parse P-list: hostile binary and XML property lists (tests/fuzz_plist.cpp) */
export const PLIST_TARGET = 'plist';
/** Files only the plist target depends on (the record's changes run it with the other parsers) */
export const FUZZ_PLIST = [
  'src-shared/cpp/bitsmixer/tests/fuzz_plist.cpp',
  'src-shared/ops/parse/plist-parse/',
];
/** The format interpreter: every shipped and test description (tests/fuzz_format_views.cpp) */
export const FORMAT_VIEWS_TARGET = 'format-views';
/** Files the format interpreter's target depends on beside the core's */
export const FUZZ_FORMAT_VIEWS = [
  'src-shared/cpp/bitsmixer/tests/fuzz_format_views.cpp',
  'src-shared/cpp/bitsmixer/tests/formats/',
  'src-shared/cpp/bineye/format/',
  'src-shared/cpp/bineye/record/fields.cpp',
  'src-shared/cpp/bineye/record/fields.h',
  'src-shared/formats/',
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
 * pins) when it changes
 */
export const FUZZ_RECORD = [
  'src-shared/cpp/bineye/record/',
  'src-shared/cpp/bitsmixer/tests/fuzz_jsonpath.cpp',
  'src-shared/cpp/bitsmixer/tests/fuzz_structured.cpp',
  'src-shared/cpp/bitsmixer/tests/fuzz_xml.cpp',
  'src-shared/cpp/bitsmixer/tests/fuzz_html.cpp',
  'src-shared/cpp/bitsmixer/tests/fuzz_convert.cpp',
  'src-shared/cpp/bitsmixer/tests/fuzz_tree.cpp',
  'src-shared/cpp/bitsmixer/engine/tree_value.cpp',
  'src-shared/cpp/bitsmixer/engine/tree_value.h',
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

/** True if `file` is one of `list`'s files or under one of its folders (ending in "/") */
function within(file, list) {
  return list.some(c => (c.endsWith('/') ? file.startsWith(c) : file === c));
}

export function fuzzPlan(base, ops, repo = REPO) {
  // Only the files some target depends on are read for their code
  const watched = [
    ...FUZZ_CORE,
    ...FUZZ_CONTAINER,
    ...FUZZ_REPEAT,
    ...FUZZ_LIST,
    ...FUZZ_TEXT,
    ...FUZZ_NUMBER,
    ...FUZZ_CHECK,
    ...Object.values(FUZZ_ESCAPES).flat(),
    ...Object.values(FUZZ_FILTERS).flat(),
    ...FUZZ_HASH,
    ...FUZZ_CIPHER,
    ...FUZZ_JWT,
    ...FUZZ_PKI,
    ...Object.values(FUZZ_WEB).flat(),
    ...FUZZ_COMPRESS,
    ...FUZZ_ARCHIVE,
    ...FUZZ_MEDIA,
    ...FUZZ_PLIST,
    ...FUZZ_FORMAT,
    ...FUZZ_RECORD,
    ...FUZZ_TEMPLATE,
    ...ops.map(op => `${opFolder(op, repo)}/`),
  ];
  const files = withCodeChanges(
    base,
    changedFiles(base, [], repo).filter(f => within(f, watched)),
    repo
  );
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
        TREE_TARGET,
        CSV_TARGET,
        TEMPLATE_TARGET,
        LIST_TARGET,
        REGEX_TARGET,
        TEXT_TARGET,
        NUMBER_TARGET,
        CHECK_TARGET,
        CHARCODE_TARGET,
        STRING_ESCAPE_TARGET,
        UNICODE_ESCAPE_TARGET,
        NORMALIZE_TARGET,
        FILTER_BYTES_TARGET,
        ANSI_TARGET,
        IP_TARGET,
        MIME_TARGET,
        HASH_TARGET,
        CIPHER_TARGET,
        JWT_TARGET,
        PKI_TARGET,
        COOKIE_TARGET,
        URI_TARGET,
        COMPRESS_TARGET,
        ARCHIVE_TARGET,
        MEDIA_TARGET,
        PLIST_TARGET,
        FORMAT_TARGET,
        FORMAT_VIEWS_TARGET,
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
  for (const [target, list] of Object.entries(FUZZ_ESCAPES)) {
    const esc = files.filter(f => within(f, list));
    if (esc.length) {
      picked.push(target);
      reasons.push(...esc);
    }
  }
  const nrm = files.filter(f => within(f, FUZZ_NORMALIZE));
  if (nrm.length) {
    picked.push(NORMALIZE_TARGET);
    reasons.push(...nrm);
  }
  for (const [target, list] of Object.entries(FUZZ_FILTERS)) {
    const own = files.filter(f => within(f, list));
    if (own.length) {
      picked.push(target);
      reasons.push(...own);
    }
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
  const jwt = files.filter(f => FUZZ_JWT.some(c => (c.endsWith('/') ? f.startsWith(c) : f === c)));
  if (jwt.length) {
    picked.push(JWT_TARGET);
    reasons.push(...jwt);
  }
  const pki = files.filter(f => FUZZ_PKI.some(c => (c.endsWith('/') ? f.startsWith(c) : f === c)));
  if (pki.length) {
    picked.push(PKI_TARGET);
    reasons.push(...pki);
  }
  for (const [target, list] of Object.entries(FUZZ_WEB)) {
    const hit = files.filter(f => within(f, list));
    if (hit.length) {
      picked.push(target);
      reasons.push(...hit);
    }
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
  const plist = files.filter(f =>
    FUZZ_PLIST.some(c => (c.endsWith('/') ? f.startsWith(c) : f === c))
  );
  if (plist.length) {
    picked.push(PLIST_TARGET);
    reasons.push(...plist);
  }
  const formats = files.filter(f =>
    FUZZ_FORMAT.some(c => (c.endsWith('/') ? f.startsWith(c) : f === c))
  );
  if (formats.length) {
    picked.push(FORMAT_TARGET);
    reasons.push(...formats);
  }
  const views = files.filter(f =>
    FUZZ_FORMAT_VIEWS.some(c => (c.endsWith('/') ? f.startsWith(c) : f === c))
  );
  if (views.length) {
    picked.push(FORMAT_VIEWS_TARGET);
    reasons.push(...views);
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
      CONVERT_TARGET,
      TREE_TARGET,
      CSV_TARGET,
      TEMPLATE_TARGET,
      PLIST_TARGET
    );
    reasons.push(...rec);
  } else {
    const tpl = files.filter(f =>
      FUZZ_TEMPLATE.some(c => (c.endsWith('/') ? f.startsWith(c) : f === c))
    );
    if (tpl.length) {
      picked.push(TEMPLATE_TARGET);
      reasons.push(...tpl);
    }
  }
  for (const op of ops) {
    const dir = `${opFolder(op, repo)}/`;
    const mine = files.filter(f => f.startsWith(dir));
    if (rec.length && ['parse', 'record', 'format'].includes(op.spec.category)) mine.push(...rec);
    if (mine.length) {
      picked.push(op.spec.id);
      reasons.push(...mine);
    }
  }
  return { mode: picked.length ? 'ops' : 'none', ops: picked, reasons };
}
