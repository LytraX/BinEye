// What changed against a base ref, for the checks that test only what changed: the version bump
// (check-version-bump.mjs), the engine's size (wasm-size.mjs) and the fuzz job (fuzz.mjs).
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

/**
 * The texts of `files` at `ref`, by path (null: it has no such file), from one git process: a
 * process a file is slow where there are hundreds
 */
export function textsAt(ref, files, repo = REPO) {
  const texts = new Map();
  if (!files.length) return texts;
  const r = spawnSync('git', ['cat-file', '--batch'], {
    cwd: repo,
    input: files.map(f => `${ref}:${f}\n`).join(''),
    maxBuffer: 1 << 30,
  });
  if (r.status !== 0) throw new Error(`git cat-file at ${ref}: ${r.error ?? r.stderr}`);
  let at = 0;
  for (const f of files) {
    const end = r.stdout.indexOf(10, at);
    const blob = / blob (\d+)$/.exec(r.stdout.toString('utf8', at, end));
    at = end + 1;
    if (blob) {
      texts.set(f, r.stdout.toString('utf8', at, at + Number(blob[1])));
      at += Number(blob[1]) + 1;
    } else texts.set(f, null);
  }
  return texts;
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
  const isCode = f => ['c', 'ts'].includes(syntaxOf(f));
  const before = textsAt(base, files.filter(isCode), repo);
  return files.filter(f => {
    if (!isCode(f)) return true;
    const file = path.join(repo, f);
    const now = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    return !sameCode(before.get(f), now, syntaxOf(f), f);
  });
}

/** The files under `paths`, of those `wanted`, whose code changed since `base` (one added or removed has) */
export function changedCode(base, paths = [], repo = REPO, wanted = () => true) {
  return withCodeChanges(base, changedFiles(base, paths, repo).filter(wanted), repo);
}

/** An op's folder, repo-relative with forward slashes */
export function opFolder(op, repo = REPO) {
  return path.relative(repo, op.dir).split(path.sep).join('/');
}

/** The record library: code the record ops include from outside their folders */
export const RECORD_LIB = 'src-shared/cpp/bineye/record/';
/** The shared engine code (record/, format/, text/ …): each folder a library an op may include */
export const SHARED_LIB = 'src-shared/cpp/bineye/';
/** The engine itself (engine/ …), which an op's code includes as "engine/x.h" */
export const ENGINE_LIB = 'src-shared/cpp/bitsmixer/';
/** The ops' folders: a header of a category (web/web.h) is the code of the ops that include it */
const OPS = 'src-shared/ops/';

/** The engine's core: nearly every op is built on it, so an op's include of it is told apart */
function isCore(rel) {
  return rel.startsWith(`${SHARED_LIB}core/`) || rel.startsWith(ENGINE_LIB);
}

const INCLUDE = /^[ \t]*#[ \t]*include[ \t]*"([^"]+)"/gm;

const folderOf = rel => rel.slice(0, rel.lastIndexOf('/') + 1);
const cppOf = header => `${header.slice(0, -2)}.cpp`;

/** The tree's code and its includes, each file read once: share one over many ops */
export function codeReader(repo = REPO) {
  const includes = new Map();
  const there = new Map();
  const cpps = new Map();
  const exists = rel => {
    if (!there.has(rel)) there.set(rel, fs.existsSync(path.join(repo, rel)));
    return there.get(rel);
  };
  return {
    exists,
    /**
     * The files that `rel` includes: each name is of a file beside it or from its folder
     * ("../web.h"), else of one from the shared code or the engine ("record/x.h", "engine/op.h")
     */
    includes(rel) {
      if (!includes.has(rel)) {
        const text = fs.readFileSync(path.join(repo, rel), 'utf8');
        const found = [...text.matchAll(INCLUDE)].flatMap(m => {
          const names = [folderOf(rel), SHARED_LIB, ENGINE_LIB].map(d => path.posix.join(d, m[1]));
          return names.find(exists) ?? [];
        });
        includes.set(rel, found);
      }
      return includes.get(rel);
    },
    /** The folder's .cpp files */
    cppsIn(folder) {
      if (!cpps.has(folder)) {
        const names = fs.readdirSync(path.join(repo, folder)).filter(f => f.endsWith('.cpp'));
        cpps.set(
          folder,
          names.map(f => folder + f)
        );
      }
      return cpps.get(folder);
    },
  };
}

/**
 * The files that `files` include and `follow` takes, directly or through another of them, each
 * header with the .cpp beside it. A header's code can be in other .cpp files too (date.h's in
 * epoch.cpp): a .cpp includes the header that declares it first, and joins when that header did
 */
function includedBy(files, follow, code) {
  const found = new Set();
  const visit = rel => {
    for (const inc of code.includes(rel)) {
      if (found.has(inc) || !follow(inc)) continue;
      found.add(inc);
      visit(inc);
      const cpp = inc.endsWith('.h') ? cppOf(inc) : null;
      if (cpp && !found.has(cpp) && code.exists(cpp)) {
        found.add(cpp);
        visit(cpp);
      }
    }
  };
  files.forEach(visit);
  for (let grew = true; grew; ) {
    grew = false;
    for (const folder of new Set([...found].map(folderOf))) {
      if (folder.startsWith(OPS)) continue;
      for (const rel of code.cppsIn(folder)) {
        if (found.has(rel) || !found.has(code.includes(rel)[0])) continue;
        found.add(rel);
        visit(rel);
        grew = true;
      }
    }
  }
  return found;
}

/**
 * The files an op's code includes beside its own folder's (repo-relative, sorted), read from the
 * tree's files:
 *
 * - `own`, whose changes are the op's as its own code's are: the shared engine files (record/,
 *   format/, text/ …) and the headers its category shares (src-shared/ops/web/web.h), with all
 *   that these include;
 * - `core`, the rest: the engine's core (core/, engine/), and what is reached through it alone.
 *   Nearly every op's code reaches much of it, so a change there may be the op's or not
 */
export function includedFiles(op, repo = REPO, code = codeReader(repo)) {
  const folder = `${opFolder(op, repo)}/`;
  const dir = path.join(repo, folder);
  const files = (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
    .filter(f => /\.(cpp|h|inc)$/.test(f))
    .map(f => folder + f);
  const outside = found => [...found].filter(f => !f.startsWith(folder)).sort();
  const own = includedBy(files, f => !isCore(f), code);
  const all = includedBy(files, () => true, code);
  return { own: outside(own), core: outside(all).filter(f => !own.has(f)) };
}

/** The files among them whose changes are the op's */
export function includedSharedFiles(op, repo = REPO, code = undefined) {
  return includedFiles(op, repo, code).own;
}

/** The record library's part of them (the files the record ops share) */
export function includedRecordFiles(op, repo = REPO) {
  return includedSharedFiles(op, repo).filter(f => f.startsWith(RECORD_LIB));
}

/** An op.json's text without its version and `without`, or null when it isn't JSON */
export function opJsonButVersion(text, without = []) {
  try {
    const spec = JSON.parse(text);
    if (spec && typeof spec === 'object') for (const k of ['version', ...without]) delete spec[k];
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
 * The ops whose own built files (.cpp, .h, op.json in their folder) changed in code since `base`: a
 * new op, or a change in its folder. The vectors aren't built in, and of its texts only the error
 * ids are, which take a change of its code: a caption's change is no size to measure. An op.json
 * whose version alone was raised isn't a change. A shared file the op includes isn't followed: the
 * size step's question is what the op itself adds
 */
export function changedOps(base, ops, repo = REPO) {
  return ops
    .filter(op =>
      changedCode(base, [opFolder(op, repo)], repo).some(
        f =>
          !f.includes('/vectors/') &&
          /(\.cpp|\.h|\/op\.json)$/.test(f) &&
          (!f.endsWith('/op.json') || opJsonChanged(base, f, repo))
      )
    )
    .map(op => op.spec.id);
}

/** The files that say which libraries the engine is linked with, and how those are built */
export const LIBRARY_FILES = [
  'vcpkg.json',
  'vcpkg-configuration.json',
  'src-shared/cpp/vcpkg-ports',
  'src-shared/cpp/triplets',
];

/**
 * The files changed in code since `base` that the shipped engine is compiled from: its C++ and
 * CMake files, the libraries' and the build's script. What the generators make of the op.json files,
 * the texts and the format descriptions isn't among them: compare their output (wasm-size.mjs)
 */
export function engineCodeChanges(base, repo = REPO) {
  const built = f => {
    if (f.startsWith(OPS)) return /\.(cpp|h|inc)$/.test(f);
    return !/^src-shared\/cpp\/(bitsmixer\/tests|headless|running)\/|\.md$/.test(f);
  };
  const paths = ['src-shared/cpp', OPS, ...LIBRARY_FILES, 'scripts/bitsmixer/build-engine.mjs'];
  return changedCode(base, paths, repo, built).sort();
}

/** JSON text of a value with every object's members by name, so a reordering isn't a change */
export function canonicalJson(v) {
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

/** A list for one line: its first three, and how many more there are */
function shortList(names) {
  const more = names.length - 3;
  return names.slice(0, 3).join(', ') + (more > 0 ? ` and ${more} more` : '');
}

/**
 * The verdict on one version, an op's or a format description's: a version counts releases, so
 * against the last one it is the base's + 1 when the thing changed, however many times it did, the
 * base's when it didn't, and 1 when the base hasn't it. `base` is its version at the base (null:
 * new), `reasons` what changed, `same` what is said of one that didn't change, `noted` is added to
 * the line. Where only `maybe` changed, files that may have changed it or not, both the base's
 * version and the next one pass. Returns { id, ok, line }; a failed one's line says the version it
 * must have
 */
function versionVerdict({ id, base, version, reasons, maybe = [], same, noted = '', baseName }) {
  const why = reasons.join('; ');
  const may = base !== null && !reasons.length && maybe.length > 0;
  const changed = `it may have changed (${shortList(maybe)} changed)`;
  const must = base === null ? 1 : reasons.length ? base + 1 : base;
  if (version === must || (may && version === base + 1)) {
    const raised = version === base ? version : `${base} -> ${version}`;
    if (base === null) return { id, ok: true, line: `${id}: new since ${baseName} (version 1)` };
    if (may) return { id, ok: true, line: `${id}: version ${raised}: ${changed}${noted}` };
    return reasons.length
      ? { id, ok: true, line: `${id}: version ${raised} (${why})${noted}` }
      : { id, ok: true, line: `${id}: ${same} (version ${version})${noted}` };
  }
  const because =
    base === null
      ? `it's new since ${baseName}`
      : `it's ${base} in ${baseName}, ` +
        (reasons.length ? `and ${why}` : may ? `and ${changed}` : `with ${same}`);
  return {
    id,
    ok: false,
    line: `${id}: FAIL: version ${version} must be ${must}${may ? ` or ${base + 1}` : ''}: ${because}${noted}`,
  };
}

/**
 * The version check's verdict on each op. `entries`: { id, base (its version at the base, null when
 * it is new), version, reasons (its code's and libraries' changes), results (its vectors' changed
 * expectations), examples (its changed example results, changedExampleResults), maybe (the changed
 * files that nearly every op is built on), formats (the format descriptions it reads that changed) }.
 *
 * An op changed since the base when it is new, its version was raised, or it has a reason. A changed
 * result is one, but for two cases, where it is put down to what is held to the same rules by itself
 * and the line names it, and the op hasn't changed for it:
 * - a description the op reads changed: that one's version is in the op's cache key;
 * - an example's graph runs another op that changed (a parser before the op or a formatter after it),
 *   or one that reads such a description.
 * Returns versionVerdict's { id, ok, line } per entry, `baseName` naming the base
 */
export function opVersionVerdicts(entries, baseName = 'the base') {
  const formatsOf = new Map(entries.map(e => [e.id, e.formats ?? []]));
  const changed = new Set(
    entries
      .filter(
        e =>
          e.base === null ||
          e.version > e.base ||
          e.reasons.length ||
          (e.results?.length && !e.formats?.length)
      )
      .map(e => e.id)
  );
  const unsure = new Set(entries.filter(e => e.maybe?.length).map(e => e.id));
  const described = ids =>
    `the format description${ids.length > 1 ? 's' : ''} ${ids.join(', ')}, which changed`;
  return entries.map(e => {
    const reasons = [...e.reasons];
    const notes = [];
    for (const result of e.results ?? []) {
      if (e.formats?.length) notes.push(`${result} changed with ${described(e.formats)}`);
      else reasons.push(`${result} changed`);
    }
    for (const ex of e.examples) {
      // An op the graph runs that isn't an op here any more is gone: it changed too, and the line
      // says it was removed
      const others = ex.ops.filter(o => o !== e.id && formatsOf.has(o) && changed.has(o));
      const removed = ex.ops.filter(o => o !== e.id && !formatsOf.has(o));
      const formats = [...new Set(ex.ops.flatMap(o => formatsOf.get(o) ?? []))].sort();
      const parts = [];
      if (others.length) parts.push(`${others.join(', ')}, which changed`);
      if (removed.length) {
        parts.push(`${removed.join(', ')}, which ${removed.length > 1 ? 'were' : 'was'} removed`);
      }
      if (formats.length) parts.push(described(formats));
      if (parts.length) {
        notes.push(`the example "${ex.name}" changed with ${parts.join(', and with ')}`);
      } else {
        // Another op of the graph may be the one that changed: then it's that one to raise
        const perhaps = ex.ops.filter(o => o !== e.id && unsure.has(o));
        const unless = perhaps.length ? `, unless it changed with ${perhaps.join(' or ')}` : '';
        reasons.push(`the expected result of the example "${ex.name}" changed${unless}`);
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
 * The format descriptions (.bmf) in `dir` against `base`: { id, base and version (its own, at the
 * base and now; null when the base hasn't it), changed }. One changed when its tokens did, comments,
 * spacing and the version itself aside
 */
export function formatChanges(base, dir, repo = REPO) {
  const rel = path.relative(repo, dir).split(path.sep).join('/');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.bmf')) : [];
  const before = textsAt(
    base,
    files.map(f => `${rel}/${f}`),
    repo
  );
  const version = text => bmfHeader(text)?.version ?? 0;
  return files.sort().map(file => {
    const now = fs.readFileSync(path.join(dir, file), 'utf8');
    const was = before.get(`${rel}/${file}`);
    return {
      id: file.slice(0, -4),
      base: was === null ? null : version(was),
      version: version(now),
      changed: was === null || bmfTokensButVersion(was) !== bmfTokensButVersion(now),
    };
  });
}

/** The same verdict on each of them (formatChanges) */
export function formatVersionVerdicts(base, dir, repo = REPO) {
  return formatChanges(base, dir, repo).map(({ id, changed, ...versions }) =>
    versionVerdict({
      id: `format ${id}.bmf`,
      ...versions,
      reasons: changed ? ['its description changed'] : [],
      same: 'an unchanged description',
      baseName: base,
    })
  );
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
/** The image value and the ops that read and make one (tests/fuzz_image.cpp) */
export const IMAGE_TARGET = 'image';
/** Files only the image target depends on (the core's changes run it with every op) */
export const FUZZ_IMAGE = [
  'src-shared/cpp/bitsmixer/tests/fuzz_image.cpp',
  'src-shared/cpp/bineye/image/',
  'src-shared/cpp/bineye/media/bmp_header.h',
  'src-shared/cpp/bineye/media/gif_blocks.h',
  'src-shared/cpp/bineye/media/jpeg_markers.h',
  'src-shared/cpp/bineye/media/png_chunks.h',
  'src-shared/ops/image/',
];
/** Draw SVG: SVGs made of pieces, and files as they come (tests/fuzz_svg.cpp) */
export const SVG_TARGET = 'svg';
/** Files only the svg target depends on, beside the image target */
export const FUZZ_SVG = [
  'src-shared/cpp/bitsmixer/tests/fuzz_svg.cpp',
  'src-shared/cpp/bineye/image/svg',
  'src-shared/ops/image/decode/',
  'src-shared/ops/image/svg-draw/',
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
    ...FUZZ_NORMALIZE,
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
    ...FUZZ_IMAGE,
    ...FUZZ_FORMAT,
    ...FUZZ_FORMAT_VIEWS,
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
        IMAGE_TARGET,
        SVG_TARGET,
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
  const img = files.filter(f => within(f, FUZZ_IMAGE));
  if (img.length) {
    picked.push(IMAGE_TARGET);
    reasons.push(...img);
  }
  const svg = files.filter(f => FUZZ_SVG.some(c => f.startsWith(c)));
  if (svg.length) {
    picked.push(SVG_TARGET);
    reasons.push(...svg);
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
