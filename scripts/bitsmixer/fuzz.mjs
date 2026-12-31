#!/usr/bin/env node
// Runs the per-op fuzz targets (libFuzzer + AddressSanitizer) of a --fuzz build, with small seeds
// made from the op's own vectors (libFuzzer crawls at a few inputs a second on large seeds, so
// seeds and inputs stay small: -max_len). ENGINE.md, "The fuzz job".
//
//   node scripts/bitsmixer/fuzz.mjs --build <dir> [--base <ref> | --all | --op <id>]
//        [--ops a,b] [--seconds 60] [--core-seconds 10] [--total-minutes n]
//        [--max-len 4096] [--jobs n] [--fork n]
//        [--max-jobs n] [--worker-memory-mib n]
//        [--corpus <dir>] [--corpus-cap-mb 16] [--artifacts <dir>] [--json <file>]
//   node scripts/bitsmixer/fuzz.mjs --plan --base <ref> [--github-output]
//   node scripts/bitsmixer/fuzz.mjs --plan --all --total-minutes 240
//
// Which ops:
// - --base <ref>: only what changed since it (lib/changes.mjs, as the version check compares):
//   an op whose folder changed runs for --seconds; a change to the engine's core, the fuzz
//   harness, the build or the vcpkg ports runs every op for --core-seconds; nothing changed,
//   nothing runs;
// - --all: every op for --seconds (the weekly long run, with --fork);
// - --op <id>: that op; --ops a,b: these (a plan made before, the workflow's).
// The document container's reader is a target beside the ops, named `container`
// (tests/fuzz_container.cpp): it runs with every op, and alone when its own harness changed. So
// do `jsonpath` (tests/fuzz_jsonpath.cpp), `repeat` (tests/fuzz_repeat.cpp), and
// `yaml` and `toml` (tests/fuzz_structured.cpp, with the record's library too), and
// `xml` and `xpath` (tests/fuzz_xml.cpp), `html` and `css` (tests/fuzz_html.cpp), `convert`
// (tests/fuzz_convert.cpp), `tree` (tests/fuzz_tree.cpp), `csv` (tests/fuzz_csv.cpp) and `template`
// (tests/fuzz_template.cpp), and `charcode`, `string-escape` and `unicode-escape`
// (tests/fuzz_escapes.cpp, a build each), `normalize` (tests/fuzz_normalize.cpp), and
// `filter-bytes`, `ansi`, `ip` and `mime` (tests/fuzz_filters.cpp, a build each), `plist`
// (tests/fuzz_plist.cpp), `image` (tests/fuzz_image.cpp), `svg` (tests/fuzz_svg.cpp), `jwt` (tests/fuzz_jwt.cpp), `pki` (tests/fuzz_pki.cpp), and `cookie`
// and `uri` (tests/fuzz_web.cpp, a build each), and `format-views` (tests/fuzz_format_views.cpp,
// the format interpreter over every description).
// --plan prints the choice without running anything (and with --github-output writes mode=,
// ops= and seconds= for the workflow, which then skips the build when the mode is none).
//
// --total-minutes: the whole run's time instead of each op's. Every op gets the same share, by how many
// there are and how many run at once, less what its start and its corpus merge take
// (lib/fuzz-time.ts). The plan says the share; a merge that takes longer shortens the next ones'.
//
// The default job count divides half the cores by the fork fanout and caps the result at 8.
// Up to --jobs targets run at once, each with -rss_limit_mb=2048 and a deadline of its time plus
// 2 minutes. --corpus keeps each op's corpus
// between runs (<dir>/<op>): each run reads it, and its new inputs are merged in with -merge=1,
// then the oldest files go until the op's corpus is under --corpus-cap-mb. A target fails on a
// crash, a leak, an AddressSanitizer report, an exception that isn't a typed op error, or a run
// past -timeout; its inputs go to --artifacts. --json is written after each target, so a run that is
// stopped leaves what it did.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CONTAINER_TARGET,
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
  CSS_TARGET,
  HTML_TARGET,
  JSON5_TARGET,
  JSONPATH_TARGET,
  REPEAT_TARGET,
  TOML_TARGET,
  XML_TARGET,
  XPATH_TARGET,
  YAML_TARGET,
  fuzzPlan,
  isCommit,
} from './lib/changes.mjs';
import { AROUND_SECONDS, LEAST_SECONDS, leastMinutes, roundsOf, shareOf } from './lib/fuzz-time.ts';
import { generateSeedFiles, inputBytes } from './lib/seeds.mjs';
import { cppName, loadOps, REPO } from './lib/ops.mjs';
import { availableMemory, buildEnv, isWindows, log, parseArgs } from './lib/toolchain.mjs';

const a = parseArgs();
const ops = loadOps();
const seconds = Number(a.seconds ?? 60);
const coreSeconds = Number(a['core-seconds'] ?? 10);
const maxLen = Number(a['max-len'] ?? 4096);
const totalMinutes = a['total-minutes'] === undefined ? null : Number(a['total-minutes']);
if (totalMinutes !== null) {
  if (!(totalMinutes > 0) || a['total-minutes'] === true)
    throw new Error('--total-minutes needs the minutes of the whole run');
  if (a.seconds !== undefined || a['core-seconds'] !== undefined)
    throw new Error('--total-minutes gives each op its time: not with --seconds or --core-seconds');
}

// ---- how many at once ---------------------------------------------------------------------------

const fork = Number(a.fork ?? 0);
const cores = os.availableParallelism ? os.availableParallelism() : os.cpus().length;
const maxJobs = Number(a['max-jobs'] ?? 8);
const workerMiB = Number(a['worker-memory-mib'] ?? 0);
const fanout = Math.max(1, fork);
// CI budgets for all forked children and leaves capacity for other jobs.
const memoryJobs = workerMiB
  ? Math.floor(availableMemory() / 2 / (workerMiB * 1024 ** 2) / fanout)
  : Infinity;
const coreJobs = Math.floor(cores / 2 / fanout);
const jobs = Number(a.jobs ?? Math.max(1, Math.min(maxJobs, coreJobs, memoryJobs)));
if (
  !Number.isSafeInteger(jobs) ||
  jobs < 1 ||
  a.jobs === true ||
  !Number.isSafeInteger(maxJobs) ||
  maxJobs < 1 ||
  a['max-jobs'] === true ||
  !Number.isSafeInteger(fork) ||
  fork < 0 ||
  a.fork === true ||
  !Number.isSafeInteger(workerMiB) ||
  workerMiB < 0 ||
  a['worker-memory-mib'] === true
)
  throw new Error('fuzz jobs, fork count and worker memory need explicit valid values');

// ---- the plan -----------------------------------------------------------------------------------

/** A uuencoded file's bytes (libarchive's test archives) */
function uudecode(raw) {
  const out = [];
  let begun = false;
  for (const line of raw.toString('latin1').split(/\r?\n/)) {
    if (!begun) {
      begun = line.startsWith('begin ');
      continue;
    }
    if (line === 'end') break;
    if (!line) continue;
    const six = i => (i < line.length ? (line.charCodeAt(i) - 32) & 63 : 0);
    const n = six(0);
    for (let k = 1, got = 0; got < n; k += 4) {
      const [a, b, c, d] = [six(k), six(k + 1), six(k + 2), six(k + 3)];
      for (const x of [(a << 2) | (b >> 4), ((b & 15) << 4) | (c >> 2), ((c & 3) << 6) | d]) {
        if (got++ < n) out.push(x & 0xff);
      }
    }
  }
  return Buffer.from(out);
}

function plan() {
  const known = id =>
    id === CONTAINER_TARGET ||
    id === JSONPATH_TARGET ||
    id === REPEAT_TARGET ||
    id === YAML_TARGET ||
    id === TOML_TARGET ||
    id === JSON5_TARGET ||
    id === XML_TARGET ||
    id === XPATH_TARGET ||
    id === HTML_TARGET ||
    id === CSS_TARGET ||
    id === CONVERT_TARGET ||
    id === TREE_TARGET ||
    id === CSV_TARGET ||
    id === TEMPLATE_TARGET ||
    id === LIST_TARGET ||
    id === REGEX_TARGET ||
    id === TEXT_TARGET ||
    id === NUMBER_TARGET ||
    id === CHECK_TARGET ||
    id === CHARCODE_TARGET ||
    id === STRING_ESCAPE_TARGET ||
    id === UNICODE_ESCAPE_TARGET ||
    id === NORMALIZE_TARGET ||
    id === FILTER_BYTES_TARGET ||
    id === ANSI_TARGET ||
    id === IP_TARGET ||
    id === MIME_TARGET ||
    id === HASH_TARGET ||
    id === CIPHER_TARGET ||
    id === JWT_TARGET ||
    id === PKI_TARGET ||
    id === COOKIE_TARGET ||
    id === URI_TARGET ||
    id === COMPRESS_TARGET ||
    id === ARCHIVE_TARGET ||
    id === MEDIA_TARGET ||
    id === PLIST_TARGET ||
    id === IMAGE_TARGET ||
    id === SVG_TARGET ||
    id === FORMAT_TARGET ||
    id === FORMAT_VIEWS_TARGET ||
    ops.some(o => o.spec.id === id);
  if (a.op) {
    if (!known(a.op)) throw new Error(`no op ${a.op}`);
    return { mode: 'ops', ops: [a.op], seconds, reasons: ['--op'] };
  }
  if (a.ops) {
    // A plan made earlier (the workflow's): its ops, by id
    const ids = String(a.ops).split(',').filter(Boolean);
    for (const id of ids) if (!known(id)) throw new Error(`no op ${id}`);
    return { mode: ids.length ? 'ops' : 'none', ops: ids, seconds, reasons: ['--ops'] };
  }
  if (a.all) {
    const all = [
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
    ];
    return { mode: 'all', ops: all, seconds, reasons: ['--all'] };
  }
  if (!a.base) throw new Error('say which ops: --base <ref>, --all or --op <id>');
  if (!isCommit(a.base)) throw new Error(`the base ${a.base} isn't a commit here (fetch it first)`);
  const p = fuzzPlan(a.base, ops);
  return { ...p, seconds: p.mode === 'all' ? coreSeconds : seconds };
}

const chosen = plan();
const totalSeconds = totalMinutes === null ? null : totalMinutes * 60;
if (totalSeconds !== null && chosen.ops.length) {
  chosen.seconds = shareOf(chosen.ops.length, jobs, totalSeconds);
  chosen.totalMinutes = totalMinutes;
  if (chosen.seconds < LEAST_SECONDS)
    throw new Error(
      `${totalMinutes} minutes are too few for ${chosen.ops.length} op(s), ${jobs} at once: ` +
        `at least ${leastMinutes(chosen.ops.length, jobs)}`
    );
}
log(
  `fuzz plan: ${chosen.mode}` +
    (chosen.ops.length ? `, ${chosen.ops.length} op(s) for ${chosen.seconds} s each` : '') +
    (chosen.reasons.length
      ? ` (${chosen.reasons.slice(0, 6).join(', ')}${chosen.reasons.length > 6 ? ', ...' : ''})`
      : '')
);
if (chosen.totalMinutes)
  log(
    `fuzz time: ${totalMinutes} min in all, ${jobs} at once: ${roundsOf(chosen.ops.length, jobs)} ` +
      `round(s) of ${chosen.seconds} s and ${AROUND_SECONDS} s for each op's start and corpus merge`
  );
if (a.plan) {
  console.log(JSON.stringify(chosen, null, 2));
  if (a['github-output'] && process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(
      process.env.GITHUB_OUTPUT,
      `mode=${chosen.mode}\nops=${chosen.ops.join(',')}\nseconds=${chosen.seconds}\n`
    );
  }
  process.exit(0);
}
if (chosen.mode === 'none') {
  log('nothing to fuzz');
  process.exit(0);
}
if (!a.build) {
  console.error('fuzz.mjs: --build <dir> is needed to run');
  process.exit(2);
}

// ---- the runs -----------------------------------------------------------------------------------

const build = path.resolve(a.build);
const corpusRoot = a.corpus ? path.resolve(a.corpus) : null;
const capBytes = Number(a['corpus-cap-mb'] ?? 16) * 1024 * 1024;
const artifacts = a.artifacts ? path.resolve(a.artifacts) : null;
const env = buildEnv();
log(`fuzz: ${jobs} at once (${cores} cores${fork ? `, -fork=${fork}` : ''})`);

// The json5 target's seeds: JSON5's and JSONC's shapes, comments everywhere
const JSON5_SEEDS = [
  "// c\n{a: 'b', \"c\": [0x1F, .5, +Infinity, NaN,], /* d */ $e_\\u0066: 'g\\\nh',}\n",
  '{"a": 1, // one\n "b": [true, null,], /* two */}\n',
  "['\\x41\\0\\v', \"\\'\", \u00fcn\u00efc\u00f6d\u00e9, 5., -.5e-2]\u2028// ls\u2029",
  '/* a */ ["//", "/*", {"k": "v" /* b */ },] // end',
];

function exeOf(id) {
  return path.join(build, `bm-fuzz-${cppName(id)}${isWindows ? '.exe' : ''}`);
}

// On Linux the target runs with address randomisation off for its own process. AddressSanitizer
// before LLVM 18 can die as it starts when the kernel randomises with 32 bits (vm.mmap_rnd_bits =
// 32, as WSL's and newer kernels do): CI's clang 14 on Ubuntu 22.04 did, with a signal and no
// output. Fuzzing doesn't need the randomisation.
function command(exe, args) {
  return process.platform === 'linux'
    ? ['setarch', [os.machine(), '-R', exe, ...args]]
    : [exe, args];
}

function runAsync(exe, args, { cwd, timeoutMs }) {
  const [cmd, all] = command(exe, args);
  return new Promise(resolve => {
    const child = spawn(cmd, all, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    const keep = d => {
      text += d.toString();
      if (text.length > 4 << 20) text = text.slice(-(1 << 20)); // the tail is what matters
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.on('close', (status, signal) => {
      clearTimeout(timer);
      resolve({ status: timedOut ? -1 : status, signal, text, timedOut });
    });
    child.on('error', error => {
      clearTimeout(timer);
      resolve({ status: -1, signal: null, text: String(error), timedOut: false });
    });
  });
}

function dirBytes(dir) {
  let n = 0;
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : [])
    n += fs.statSync(path.join(dir, f)).size;
  return n;
}

// The oldest files go until the corpus is under the cap
function capCorpus(dir) {
  const files = fs
    .readdirSync(dir)
    .map(f => {
      const st = fs.statSync(path.join(dir, f));
      return { f, size: st.size, t: st.mtimeMs };
    })
    .sort((x, y) => x.t - y.t);
  let total = files.reduce((s, x) => s + x.size, 0);
  let removed = 0;
  for (const x of files) {
    if (total <= capBytes) break;
    fs.rmSync(path.join(dir, x.f));
    total -= x.size;
    removed++;
  }
  return { bytes: total, removed };
}

async function fuzzOne(id, seconds) {
  const op = ops.find(o => o.spec.id === id);
  const exe = exeOf(id);
  const t0 = Date.now();
  if (!fs.existsSync(exe)) return { op: id, status: 'missing', ms: 0 };
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-fuzz-'));
  const fresh = path.join(work, 'corpus');
  // The container's target builds its valid container itself: its seeds pick the modes
  let seeds;
  if (id === CONTAINER_TARGET) {
    fs.mkdirSync(fresh, { recursive: true });
    [[0], [1, 80, 75, 3, 4], [2, 1, 2, 3]].forEach((b, k) =>
      fs.writeFileSync(path.join(fresh, `seed-${k}`), Buffer.from(b))
    );
    seeds = 3;
  } else if (id === REPEAT_TARGET) {
    // An op's index, its parameters' bytes, the mode, the input (tests/fuzz_repeat.cpp): layered
    // Base64 and percent signs, so the first passes decode
    fs.mkdirSync(fresh, { recursive: true });
    const b64 = s => Buffer.from(s).toString('base64');
    [
      Buffer.from(b64(b64(b64('{"a":1}')))),
      Buffer.from('%2525252541'),
      Buffer.from('The quick brown fox'),
    ].forEach((input, k) =>
      [0, 7, 13].forEach((op, j) =>
        fs.writeFileSync(
          path.join(fresh, `seed-${k}-${j}`),
          Buffer.concat([Buffer.from([op, 0, 0, 0, 0, k * 9, 11]), input])
        )
      )
    );
    seeds = 9;
  } else if (id === YAML_TARGET || id === TOML_TARGET || id === JSON5_TARGET) {
    // A mode byte, then the text (tests/fuzz_structured.cpp): the formats' shapes, aliases,
    // block scalars, tags, out-of-order tables, comments; json5: the byte picks the dialect
    fs.mkdirSync(fresh, { recursive: true });
    const texts =
      id === JSON5_TARGET
        ? JSON5_SEEDS
        : id === YAML_TARGET
          ? [
              'a: &x [1, "two", 0x3]\nb: *x\n? [c, d]\n: !tag e\n',
              "- |\n  line\n  more\n- >-\n  folded\n  text\n- 'q''s'\n",
              '%TAG !e! tag:e.com,2000:\n--- !e!t\n{a: [b, {c: ~}]}\n...\n---\n.inf\n',
              'a: &a [x,x]\nb: &b [*a,*a]\nc: [*b,*b]\n',
            ]
          : [
              'a = 1\n[t.u]\nb = "x\\u00e9"\n[[arr]]\nc = 1979-05-27T07:32:00Z\n',
              's = \'\'\'\nraw\'\'\'\nm = """\nx \\\n  y"""\ni = { k = [1, 2.5e3, -inf], j.k = true }\n',
              'x.y.z = 0xDEAD_BEEF\n[x.w]\nd = 07:32:00\n',
            ];
    texts.forEach((t, k) =>
      [0, 1].forEach(m =>
        fs.writeFileSync(
          path.join(fresh, `seed-${k}-${m}`),
          Buffer.concat([Buffer.from([m]), Buffer.from(t)])
        )
      )
    );
    seeds = texts.length * 2;
  } else if (id === XML_TARGET || id === XPATH_TARGET) {
    // xml: a steps byte, then a document; xpath: an expression, a zero byte, a document
    // (tests/fuzz_xml.cpp)
    fs.mkdirSync(fresh, { recursive: true });
    const docs = [
      '<?xml version="1.0"?>\n<!DOCTYPE r [<!ATTLIST e k ID #IMPLIED d CDATA "x">]>\n<r xmlns="urn:d" xmlns:p="urn:p"><e k="a" p:v="1">t<![CDATA[<c>]]>&amp;&#x263A;<!--c--><?pi d?></e><p:f/> </r>',
      '<a>one <b>two</b> three<c x="1&#10;2"/></a>',
      '\ufeff<x:y xmlns:x="urn:x"><z/><z>1</z><z>2</z></x:y>',
    ];
    const exprs = [
      '//e[@k="a"]/text()',
      'count(//*) + sum(//z) div 2',
      '//*[local-name()="z"][last()]/preceding-sibling::*',
      'id("a")/@p:v | //namespace::*',
      'substring-after(string(/), "o")',
      '//node()[position() mod 2 = 1]/following::node()',
    ];
    let k = 0;
    if (id === XML_TARGET) {
      docs.forEach(d =>
        [1, 7].forEach(s =>
          fs.writeFileSync(
            path.join(fresh, `seed-${k++}`),
            Buffer.concat([Buffer.from([s]), Buffer.from(d)])
          )
        )
      );
    } else {
      exprs.forEach((e, j) =>
        fs.writeFileSync(path.join(fresh, `seed-${k++}`), `${e}\0${docs[j % docs.length]}`)
      );
    }
    seeds = k;
  } else if (id === HTML_TARGET || id === CSS_TARGET) {
    // html: a steps byte, then a page; css: a selector, a zero byte, a page (tests/fuzz_html.cpp)
    fs.mkdirSync(fresh, { recursive: true });
    const pages = [
      '<!DOCTYPE html><title>t &amp; u</title><table>x<tr><td>1<td class=a>2</table><b><p>y</b>z',
      '<p id=a class="b c">one<!--c--><svg viewbox="0 0 1 1"><foreignobject><![CDATA[q]]></foreignobject></svg><select><option selected>s</select>',
      '\ufeff<html><frameset><frame></frameset><?pi x?><script>if (a<b) {}</script><textarea>\nt</textarea>',
    ];
    const selectors = [
      'table tr:nth-child(odd) td:last-child',
      'p:has(> svg), [id=a i]',
      ':is(td, th):not(.a) ~ *',
      'svg *:nth-last-of-type(1)',
      'p:nth-child(2n+1 of .b)',
      '*:empty, :root > body',
    ];
    let k = 0;
    if (id === HTML_TARGET) {
      pages.forEach(d =>
        [1, 7].forEach(s =>
          fs.writeFileSync(
            path.join(fresh, `seed-${k++}`),
            Buffer.concat([Buffer.from([s]), Buffer.from(d)])
          )
        )
      );
    } else {
      selectors.forEach((e, j) =>
        fs.writeFileSync(path.join(fresh, `seed-${k++}`), `${e}\0${pages[j % pages.length]}`)
      );
    }
    seeds = k;
  } else if (id === REGEX_TARGET) {
    // A flags byte, a pattern's length, the pattern, then a text (tests/fuzz_regex.cpp): the
    // templates on their own texts
    fs.mkdirSync(fresh, { recursive: true });
    const tpl = JSON.parse(
      fs.readFileSync(path.join(REPO, 'src-shared', 'regex', 'templates.json'), 'utf8')
    ).templates;
    let k = 0;
    for (const t of tpl) {
      const p = Buffer.from(t.pattern);
      if (p.length > 255) continue;
      const flags =
        (t.flags.ignoreCase ? 1 : 0) | (t.flags.multiLine ? 2 : 0) | (t.flags.dotAll ? 4 : 0);
      const text = Buffer.from(t.match.slice(0, 3).join('\n').replace(/[«»]/g, ''));
      fs.writeFileSync(
        path.join(fresh, `seed-${k++}`),
        Buffer.concat([Buffer.from([flags, p.length]), p, text])
      );
    }
    for (const [p, t] of [
      ['(a)|(b)x*', 'abxd'],
      ['(?P<n>\\w+)@(\\d+)?', 'ada@1 bob@'],
      ['[^]a', 'x'],
    ]) {
      const pb = Buffer.from(p);
      fs.writeFileSync(
        path.join(fresh, `seed-${k++}`),
        Buffer.concat([Buffer.from([0, pb.length]), pb, Buffer.from(t)])
      );
    }
    // Every flag on, bytes and Ignore case among them, and a class ending in \\- among octal
    // escapes and runs of \\ (Ignore case's fold on bytes puts letters beside a class's last -)
    fs.writeFileSync(
      path.join(fresh, `seed-${k++}`),
      Buffer.from(
        'X1xeYQRcXFxcXFxcYnxeYQRcXFxcXFxdLVtvW29uJ2JeXDEyAHJlcGVhdEFyZ3VtZW5iXDExIAAAAFxcLV1cXBxcXFxc' +
          'XDMzMzMzMyUzMzMzMyUzMzMzXDMzXDMzAV9fXFxeYQRcXFxcXFxcYnxcXFwzMzMzMyUzMzMzM/////////////////8z' +
          'XDMzMw==',
        'base64'
      )
    );
    seeds = k;
  } else if (id === TEXT_TARGET) {
    // An op byte and two parameter bytes, then a text as pairs of bytes (tests/fuzz_text.cpp):
    // Trim, Pad text, Change case (its five choices: the second byte), Contains text
    // and Replace
    fs.mkdirSync(fresh, { recursive: true });
    let k = 0;
    for (const [op, a] of [
      [2, 3],
      [2, 4],
      [3, 1],
      [3, 5],
    ]) {
      const b = Buffer.alloc(3 + 64);
      b[0] = op;
      b[1] = a;
      b[2] = 9 * a;
      for (let i = 3; i < b.length; i++) b[i] = (i * a * 29) & 255;
      fs.writeFileSync(path.join(fresh, `seed-${k++}`), b);
    }
    for (let op = 0; op < 5; op++) {
      for (const seed of [1, 7, 42]) {
        const b = Buffer.alloc(3 + 64);
        b[0] = op;
        b[1] = seed;
        b[2] = seed * 3;
        for (let i = 3; i < b.length; i++) b[i] = (i * seed * 31) & 255;
        fs.writeFileSync(path.join(fresh, `seed-${k++}`), b);
      }
    }
    seeds = k;
  } else if (id === NUMBER_TARGET) {
    // A mode byte and two parameter bytes, then the rest (tests/fuzz_number.cpp): numbers' texts
    // for the reader, bytes for Read number, number values for Number to text
    fs.mkdirSync(fresh, { recursive: true });
    let k = 0;
    const texts = [
      '19.99',
      '-0x1F',
      '1,234,567.5',
      '1e308',
      '0.1',
      '-0',
      '123456789012345678901234567890',
    ];
    for (const [i, t] of texts.entries()) {
      fs.writeFileSync(
        path.join(fresh, `seed-${k++}`),
        Buffer.concat([Buffer.from([0, i, i * 7]), Buffer.from(t)])
      );
    }
    for (let mode = 1; mode < 3; mode++) {
      for (const a of [0, 3, 7, 12, 15]) {
        const b = Buffer.alloc(3 + 24);
        b[0] = mode;
        b[1] = a;
        b[2] = a * 11;
        for (let i = 3; i < b.length; i++) b[i] = (i * (a + 3) * 37) & 255;
        fs.writeFileSync(path.join(fresh, `seed-${k++}`), b);
      }
    }
    seeds = k;
  } else if (
    id === CHARCODE_TARGET ||
    id === STRING_ESCAPE_TARGET ||
    id === UNICODE_ESCAPE_TARGET
  ) {
    // A parameters byte, a cuts byte, then the input (tests/fuzz_escapes.cpp): real text in
    // several scripts, and text written in each family's escapes, for its reading op
    fs.mkdirSync(fresh, { recursive: true });
    const texts = [
      'Hello, World!',
      'caf\u00e9 \u20ac \ud83d\ude00 \u65e5\u672c "q" \\ \t\n\x00\x7f',
      Buffer.from([0x61, 0xff, 0xc3, 0x28, 0xed, 0xa0, 0x80, 0xf0, 0x9f, 0x98]),
    ];
    const escaped = {
      [CHARCODE_TARGET]: [
        '72 101 108 108 111',
        '48,65,1f600',
        '0000720000101',
        '72\n\n101',
        '72\n101\r\n\n \t',
      ],
      [STRING_ESCAPE_TARGET]: [
        'Hi\\nthere \\ud83d\\ude00 \\"q\\"',
        '\\x41\\101\\u{1F600}\\0\\\nx',
        'a\\xff\\377\\U0001F600\\N{X}\\q\\u12',
        'What??! ??= ?\\??',
      ],
      [UNICODE_ESCAPE_TARGET]: [
        'caf\\u00E9 \\uD83D\\uDE00 \\u12z',
        'U+00E9 U+1F600 U+12 %u00E9 %uD83D%uDE00',
        '&#xE9; &#233; &amp; &#x110000; &#xD800;',
        '\\u{1F302} \\u{e9} \\u{0000E9} \\u{110000} \\u{D800} \\u{12',
        'r\u00e9alit\u00e9 \u00e91 \ud83d\ude00A',
      ],
    }[id];
    let k = 0;
    for (const t of [...texts, ...escaped]) {
      for (const mode of [0, 1, 2, 3, 4, 5, 6, 7, 8, 13, 15, 18]) {
        fs.writeFileSync(
          path.join(fresh, `seed-${k++}`),
          Buffer.concat([Buffer.from([mode, k & 7]), Buffer.from(t)])
        );
      }
    }
    seeds = k;
  } else if (id === NORMALIZE_TARGET) {
    // A mode byte (the form, Remove Diacritics too, and its Keep the Greek dialytika), a cuts
    // byte, then the input
    // (tests/fuzz_normalize.cpp): text in several scripts, composed and decomposed, with marks
    // typed out of the canonical order, compatibility characters, Hangul, and bytes that aren't
    // UTF-8
    fs.mkdirSync(fresh, { recursive: true });
    const texts = [
      'Hello, World!',
      'café café naïve résumé Ångström Ångström',
      'Ελληνικά Ἀρχὴ ῴ',
      'Ευρωπαϊκή πρωτεΐνη ΠΡΩΤΕΪΝΗ ῒ naïve',
      'Tiếng Việt ậ ệ́ ợ',
      '한국어 각 각 ㄱㅏ',
      'ﬁ ① ＡＢ ½ ﷺ Ω क़ ̈́ ཱི',
      '𝅗𝅥 𑂚 😀️ 1️⃣ कि',
      // A dropped mark of class 0 between two code points that compose
      'ᄀुᅡ கெुா नु़',
      Buffer.from([0x65, 0xcc, 0x81, 0xff, 0xc3, 0x28, 0xed, 0xa0, 0x80, 0xcc]),
    ];
    let k = 0;
    for (const t of texts) {
      for (const mode of [0, 1, 2, 3, 4, 5, 6, 7, 12, 15]) {
        fs.writeFileSync(
          path.join(fresh, `seed-${k++}`),
          Buffer.concat([Buffer.from([mode, k & 7]), Buffer.from(t)])
        );
      }
    }
    seeds = k;
  } else if (
    id === FILTER_BYTES_TARGET ||
    id === ANSI_TARGET ||
    id === IP_TARGET ||
    id === MIME_TARGET
  ) {
    // A parameters byte, a cuts byte, then the input (tests/fuzz_filters.cpp): each op's real
    // input, and bytes of every kind
    fs.mkdirSync(fresh, { recursive: true });
    const texts = {
      [FILTER_BYTES_TARGET]: [
        '48 65 6c 6c 6f\n2c 20 57 6f\r\n\t\v\f',
        Buffer.from('H\0e\0l\0l\0o\0\x7f\x1b'),
        'caf\u00e9 \u00a0 \u3000 \u65e5',
      ],
      [ANSI_TARGET]: [
        '\x1b[01;34mdocs\x1b[0m  \x1b[01;32mbuild.sh\x1b[0m\n',
        '\x1b]8;;https://example.com\x1b\\link\x1b]8;;\x1b\\ \x1b]0;title\x07',
        'Downloading 50%\r\x1b[K\x1b[?25l\x1b(B\x1bP1$r\x1b\\\x1b7\x1b',
        Buffer.from([0x1b, 0x5b, 0x33, 0x0a, 0x6d, 0x9b, 0x33, 0x31, 0x6d, 0x1b, 0x1b, 0x5d]),
      ],
      [IP_TARGET]: [
        '192.168.1.1\n10.0.0.1\r\n\n  127.0.0.1\t\n',
        '3232235777\n0xc0a80101\n030052000401\n0\n',
        'c0a80101\n010.1.1.1\n1.2.3\n4294967296\n0x\n',
      ],
      [MIME_TARGET]: [
        'Subject: =?UTF-8?B?zprOsc67z47PgiDOv8+Bzq/Pg86xz4TOtQ==?=',
        '=?UTF-8?Q?caf=C3?=\r\n =?utf-8?q?=A9_menu?= =?ISO-8859-1?Q?caf=E9?=',
        '=?ISO-2022-JP?B?GyRCRnxLXDhsGyhC?= =?Shift_JIS?B?g2WDWINn?= =?x?Q?a b?= =?UTF-8?B?w6k?=',
      ],
    }[id];
    let k = 0;
    for (const t of texts) {
      for (const mode of [0, 1, 2, 3, 4, 5, 6, 7, 9, 12, 19, 44]) {
        fs.writeFileSync(
          path.join(fresh, `seed-${k++}`),
          Buffer.concat([Buffer.from([mode, k & 7]), Buffer.from(t)])
        );
      }
    }
    seeds = k;
  } else if (id === CHECK_TARGET) {
    // A mode byte and three parameter bytes, then the rest (tests/fuzz_check.cpp): two values
    // that differ somewhere for Equal, a pattern and a text for Contains bytes, UTF-8 for the check
    fs.mkdirSync(fresh, { recursive: true });
    let k = 0;
    const rests = [
      Buffer.from('hello world, hello bytes'),
      Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52,
      ]),
      Buffer.from('aé€😀 Οδυσσευς 日本語'),
      Buffer.from([0xc0, 0x80, 0xed, 0xa0, 0x80, 0xf4, 0x90, 0x80, 0x80, 0xe2, 0x82]),
    ];
    for (let mode = 0; mode < 3; mode++) {
      for (const [i, r] of rests.entries()) {
        const head = Buffer.from([mode, i + 1, i * 7 + 3, i * 13 + 5]);
        fs.writeFileSync(path.join(fresh, `seed-${k++}`), Buffer.concat([head, r]));
      }
    }
    seeds = k;
  } else if (id === HASH_TARGET) {
    // A mode byte (the op: tests/fuzz_hash.cpp), three parameter bytes, then the input: a seed
    // per op, on text, binary and a run past a few blocks
    fs.mkdirSync(fresh, { recursive: true });
    const rests = [
      Buffer.from('The quick brown fox jumps over the lazy dog'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0xff, 0x00]),
      Buffer.alloc(300, 0x61),
    ];
    let k = 0;
    for (let mode = 0; mode < 17; mode++) {
      for (const [i, r] of rests.entries()) {
        const head = Buffer.from([mode, i * 37 + 5, i * 11 + 2, i * 7 + 3]);
        fs.writeFileSync(path.join(fresh, `seed-${k++}`), Buffer.concat([head, r]));
      }
    }
    seeds = k;
  } else if (id === CIPHER_TARGET) {
    // A mode byte (the op and the case: tests/fuzz_cipher.cpp), three parameter bytes (the keys'
    // seed, the lengths), then the input: each mode on text, binary and a run past a few blocks
    fs.mkdirSync(fresh, { recursive: true });
    const rests = [
      Buffer.from('The quick brown fox jumps over the lazy dog'),
      Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0xff, 0x00, 1, 2,
      ]),
      Buffer.alloc(300, 0x61),
    ];
    let k = 0;
    for (let mode = 0; mode < 12; mode++) {
      for (const [i, r] of rests.entries()) {
        const head = Buffer.from([mode, i * 37 + 5, i * 11 + 7, i * 7 + 3]);
        fs.writeFileSync(path.join(fresh, `seed-${k++}`), Buffer.concat([head, r]));
      }
    }
    seeds = k;
  } else if (id === JWT_TARGET) {
    // A mode byte (tests/fuzz_jwt.cpp: Decode, Verify, a hostile key, Sign into Verify, a changed
    // token, Sign's Header), three parameter bytes (the algorithm, the key's form, the time), then
    // the rest: tokens of each algorithm and each refusal's shape, keys of each form, payloads and
    // headers
    fs.mkdirSync(fresh, { recursive: true });
    const b64 = s => Buffer.from(s).toString('base64url');
    const body = b64('{"sub":"1234567890","name":"Ada","iat":1516239022}');
    const algs = ['HS256', 'HS384', 'HS512', 'RS256', 'RS384', 'RS512', 'PS256', 'PS384'];
    algs.push('PS512', 'ES256', 'ES384', 'ES512', 'ES256K', 'EdDSA');
    const tokens = [
      // RFC 7515 A.1 (HS256) and A.5 (alg none), RFC 8037 A.4 (EdDSA)
      'eyJ0eXAiOiJKV1QiLA0KICJhbGciOiJIUzI1NiJ9.eyJpc3MiOiJqb2UiLA0KICJleHAiOjEzMDA4MTkzODAsDQogImh0dHA6Ly9leGFtcGxlLmNvbS9pc19yb290Ijp0cnVlfQ.dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
      'eyJhbGciOiJub25lIn0.eyJpc3MiOiJqb2UiLA0KICJleHAiOjEzMDA4MTkzODAsDQogImh0dHA6Ly9leGFtcGxlLmNvbS9pc19yb290Ijp0cnVlfQ.',
      'eyJhbGciOiJFZERTQSJ9.RXhhbXBsZSBvZiBFZDI1NTE5IHNpZ25pbmc.hgyY0il_MGCjP0JzlnLWG1PPOt7-09PGcvMg3AIbQR6dWbhijcNR4ki4iylGjg5BhVsPt9g7sVvpAr_MuM0KAg',
      // Each algorithm's header (a signature not the key's: false)
      ...algs.map(alg => `${b64(`{"alg":"${alg}","typ":"JWT"}`)}.${body}.${b64('x'.repeat(64))}`),
      // Each refusal's shape: two parts, five (JWE), not base64url, a header not an object,
      // crit, b64, a kid, a header jwk, a name twice and claims of the wrong type after Bearer
      `${b64('{"alg":"HS256"}')}.${body}`,
      'eyJhbGciOiJSU0EtT0FFUCJ9.a.b.c.d',
      `${b64('{"alg":"HS256"}')}.ab+c.${b64('s')}=`,
      `${b64('[1]')}.${body}.`,
      `${b64('{"alg":"HS256","crit":["x"],"x":1}')}.${body}.AA`,
      `${b64('{"alg":"HS256","b64":false,"crit":["b64"]}')}.${body}.AA`,
      `${b64('{"alg":"ES256","kid":"ec"}')}.${body}.${b64('\0'.repeat(64))}`,
      `${b64('{"alg":"ES256","jwk":{"kty":"EC"}}')}.${body}.AA`,
      `Bearer ${b64('{"alg":"HS256","alg":"none"}')}.${b64('{"exp":"x","aud":[1]}')}.AA`,
    ];
    const keys = [
      '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAGb9ECWmEzf6FQbrBZ9w7lshQhqowtrbLDFw4rXAxZuE=\n-----END PUBLIC KEY-----\n',
      '{"kty":"OKP","crv":"Ed25519","x":"11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo"}',
      '{"keys":[{"kty":"oct","k":"AA","kid":"a"},{"kty":"EC","crv":"P-256","x":"AA","y":"AA"}]}',
      '-----BEGIN ENCRYPTED PRIVATE KEY-----\nAAAA\n-----END ENCRYPTED PRIVATE KEY-----\n',
      'a secret',
    ];
    const payloads = [
      '{"sub":"1234567890","name":"Ada","iat":1516239022}',
      '{ "n": 1.50, "e": 1E3, "s": "\u00e9", "z": [ ], "o": {"a": null} }',
      '[1, 2]',
      '{"a":',
    ];
    const headers = ['{"cty":"JWT"}', '{"alg":"none"}', '{"crit":["x"],"x":1}', '{"a":1,"a":2}'];
    headers.push('[1]');
    const made = [];
    for (const [i, t] of tokens.entries()) {
      made.push([0, i, i, i, t]);
      made.push([1, i * 3 + 1, i, i * 5, t]);
      made.push([4, 0, i % 14, i, `${String.fromCharCode(i)}${t}`]);
    }
    for (const [i, k] of keys.entries()) made.push([2, i, i * 3, i, k]);
    for (let alg = 0; alg < 14; alg++) {
      for (const [i, p] of payloads.entries()) made.push([3, i, alg + 14 * (i % 2), alg, p]);
    }
    for (const [i, h] of headers.entries()) made.push([5, i, i * 3, i, h]);
    for (const [k, [mode, a, b, c, rest]] of made.entries()) {
      const head = Buffer.from([mode, a & 255, b & 255, c & 255]);
      fs.writeFileSync(path.join(fresh, `seed-${k}`), Buffer.concat([head, Buffer.from(rest)]));
    }
    seeds = made.length;
  } else if (id === PKI_TARGET) {
    // A mode byte (tests/fuzz_pki.cpp: Parse ASN.1, PEM decode, PEM encode, OIDs, Parse X.509 and
    // Public key, Open key, Open PKCS #12), three parameter bytes, then the input: the vectors' certificates, CSR, CRL and
    // keys (PEM and DER), and OIDs as text and bytes
    fs.mkdirSync(fresh, { recursive: true });
    const rests = [];
    for (const sub of ['x509-parse', 'public-key']) {
      const dir = path.join(REPO, 'src-shared', 'ops', 'pki', sub, 'vectors');
      for (const f of fs.readdirSync(dir).sort()) {
        if (f.endsWith('.pem') || f.endsWith('.der'))
          rests.push(fs.readFileSync(path.join(dir, f)));
      }
    }
    rests.push(
      Buffer.from('1.2.840.113549.1.1.11'),
      Buffer.from('2.25.329800735698586629295641978511506172918')
    );
    rests.push(
      Buffer.from('06092a864886f70d01010b', 'hex'),
      Buffer.from('3080020101000030800000', 'hex'),
      // One element by its header whose content Element only refuses (an arc starting 80) and
      // Content only reads: Auto must give the element's refusal
      Buffer.concat([Buffer.from('0681808001', 'hex'), Buffer.alloc(126, 1)])
    );
    let k = 0;
    for (let mode = 0; mode < 5; mode++) {
      for (const [i, r] of rests.entries()) {
        const head = Buffer.from([mode, (i * 37 + 5) & 255, (i * 11 + 7) & 255, (i * 7 + 3) & 255]);
        fs.writeFileSync(path.join(fresh, `seed-${k++}`), Buffer.concat([head, r]));
      }
    }
    // Open key and Open PKCS #12 (5 and 6), each file with its password and without (a's lowest
    // bit), an encrypted key in DER as a PEM block too (2)
    const files = (sub, ends) => {
      const dir = path.join(REPO, 'src-shared', 'ops', 'pki', sub, 'vectors');
      const made = JSON.parse(fs.readFileSync(path.join(dir, 'made.json'), 'utf8'));
      return [
        ...fs
          .readdirSync(dir)
          .filter(f => ends.some(end => f.endsWith(end)))
          .sort()
          .map(f => fs.readFileSync(path.join(dir, f))),
        ...made.cases.filter(one => one.in.in.hex).map(one => Buffer.from(one.in.in.hex, 'hex')),
      ];
    };
    for (const [mode, found] of [
      [5, files('key-open', ['.pem', '.der'])],
      [6, files('pkcs12-open', ['.p12', '.pfx'])],
    ]) {
      for (const [i, r] of found.entries()) {
        for (const a of mode === 5 ? [0, 1, 3] : [0, 1]) {
          fs.writeFileSync(
            path.join(fresh, `seed-${k++}`),
            Buffer.concat([Buffer.from([mode, a, i, i * 7]), r])
          );
        }
      }
    }
    // PEM decode's and PEM encode's other paths on every PEM (the chains hold several blocks):
    // CR LF line ends (8) and the label wired (16), the block picked again and the whole file
    for (const [i, r] of rests.entries()) {
      if (!r.subarray(0, 64).toString('latin1').includes('-----BEGIN')) continue;
      for (const mode of [1, 2]) {
        const head = Buffer.from([mode, 8 | 16 | (i & 3), (i * 11 + 7) & 255, (i * 7 + 3) & 255]);
        fs.writeFileSync(path.join(fresh, `seed-${k++}`), Buffer.concat([head, r]));
      }
    }
    seeds = k;
  } else if (id === COOKIE_TARGET || id === URI_TARGET) {
    // A mode byte and a parameter byte (tests/fuzz_web.cpp), then the input: the parsers'
    // vectors' texts in every mode, and Compose cookie's JSON in its own mode (2)
    fs.mkdirSync(fresh, { recursive: true });
    const inputs = sub =>
      JSON.parse(
        fs.readFileSync(
          path.join(REPO, 'src-shared', 'ops', 'web', sub, 'vectors', 'made.json'),
          'utf8'
        )
      ).cases.map(c =>
        c.in.in.text !== undefined ? Buffer.from(c.in.in.text) : Buffer.from(c.in.in.hex, 'hex')
      );
    const parsed = inputs(id === COOKIE_TARGET ? 'cookie-parse' : 'uri-parse');
    let k = 0;
    for (const [i, r] of parsed.entries()) {
      for (const mode of [0, 1, 2]) {
        if (id === COOKIE_TARGET && mode === 2) continue;
        const head = Buffer.from([mode, (i * 37 + mode) & 255]);
        fs.writeFileSync(path.join(fresh, `seed-${k++}`), Buffer.concat([head, r]));
      }
    }
    if (id === COOKIE_TARGET) {
      for (const [i, r] of inputs('cookie-compose').entries()) {
        const head = Buffer.from([2, i & 255]);
        fs.writeFileSync(path.join(fresh, `seed-${k++}`), Buffer.concat([head, r]));
      }
    }
    seeds = k;
  } else if (id === COMPRESS_TARGET) {
    // A mode byte (tests/fuzz_compress.cpp: 0 to 7 a round trip, 8 to 14 hostile bytes into a
    // decompressor), three parameter bytes (the level, the pieces), then the input: each mode on
    // text, binary, a run, and the start of each format's header
    fs.mkdirSync(fresh, { recursive: true });
    const rests = [
      Buffer.from('The quick brown fox jumps over the lazy dog. '.repeat(20)),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0xff, 0x00, 1]),
      Buffer.alloc(3000, 0x61),
      Buffer.from([0x1f, 0x8b, 0x08, 0, 0, 0, 0, 0, 0, 0xff, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
      Buffer.from([0x78, 0x9c, 3, 0, 0, 0, 0, 1]),
      Buffer.from('BZh91AY&SY'),
      Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0, 0, 4, 0xe6, 0xd6, 0xb4, 0x46]),
      Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0x24, 0x05, 0x29, 0, 0, 0x68, 0x65, 0x6c, 0x6c, 0x6f]),
    ];
    let k = 0;
    for (let mode = 0; mode < 15; mode++) {
      for (const [i, r] of rests.entries()) {
        const head = Buffer.from([mode, i * 37 + 5, i * 11 + 7, i * 7 + 3]);
        fs.writeFileSync(path.join(fresh, `seed-${k++}`), Buffer.concat([head, r]));
      }
    }
    seeds = k;
  } else if (id === ARCHIVE_TARGET) {
    // A mode byte (tests/fuzz_archive.cpp: 0 ZIP, 1 tar, 2 7z, 3 RAR listed; 4 to 7 each entry
    // extracted too), three parameter bytes, then the archive: the vectors' own ZIPs and tars,
    // and the 7z and RAR archives (libarchive's uudecoded), each in its modes
    fs.mkdirSync(fresh, { recursive: true });
    const dir = path.join(REPO, 'src-shared', 'ops', 'compress', 'archive-extract', 'vectors');
    const sub = path.join(dir, 'sevenzip-rar');
    const files = [
      ...fs.readdirSync(dir).map(f => path.join(dir, f)),
      ...(fs.existsSync(sub) ? fs.readdirSync(sub).map(f => path.join(sub, f)) : []),
    ].sort();
    let k = 0;
    for (const f of files) {
      const kind = /\.zip$/.test(f)
        ? 0
        : /\.tar$/.test(f)
          ? 1
          : /\.7z(\.\d+)?$/.test(f)
            ? 2
            : /\.rar\.uu$/.test(f)
              ? 3
              : -1;
      if (kind < 0) continue;
      const raw = fs.readFileSync(f);
      const body = kind === 3 ? uudecode(raw) : raw;
      if (body.length > 64 * 1024) continue;
      for (const mode of [kind, kind + 4]) {
        // the third byte's bit 2: the made 7z's password, for its encrypted header and entries
        const head = Buffer.from([
          mode,
          k * 37 + 5,
          (k * 11 + 7) | (kind === 2 ? 4 : 0),
          k * 7 + 3,
        ]);
        fs.writeFileSync(path.join(fresh, `seed-${k++}`), Buffer.concat([head, body]));
      }
    }
    seeds = k;
  } else if (id === FORMAT_TARGET) {
    fs.mkdirSync(fresh, { recursive: true });
    const seedsHex = [
      '89504E470D0A1A0A0000000D49484452',
      '0061736D01000000',
      'CAFEBABE0000003400020100044A617661',
      '504B0506000000000000000000000000000000000000',
      '4D5A',
    ];
    seedsHex.forEach((hex, i) =>
      fs.writeFileSync(path.join(fresh, `seed-${i}`), Buffer.from(hex, 'hex'))
    );
    seeds = seedsHex.length;
  } else if (id === MEDIA_TARGET) {
    // A mode byte (tests/fuzz_media.cpp: its low 3 bits the format, whose signature the target
    // puts first), then the rest: the vectors' own files without their signature, in their
    // format's mode, up to --max-len
    fs.mkdirSync(fresh, { recursive: true });
    const dir = path.join(REPO, 'src-shared', 'ops', 'parse', 'media-parse', 'vectors');
    const kinds = [
      [/\.jpg$/, 0, 3],
      [/\.png$/, 1, 16],
      [/\.gif$/, 2, 6],
      [/\.webp$/, 3, 12],
      [/\.tif$/, 4, 4],
      [/\.bmp$/, 5, 18],
      [/\.(heic|avif)$/, 6, 24],
    ];
    let k = 0;
    for (const f of fs.readdirSync(dir).sort()) {
      const kind = kinds.find(([re]) => re.test(f));
      if (!kind) continue;
      const raw = fs.readFileSync(path.join(dir, f));
      // A HEIF's own ftyp goes (the target's is its own); the others' signature
      const strip = kind[1] === 6 ? raw.readUInt32BE(0) : kind[2];
      const rest = raw.subarray(strip, strip + maxLen);
      const big = kind[1] === 4 && raw[0] === 0x4d;
      const head = Buffer.from([kind[1] | (big ? 8 : 0) | 0x60]);
      fs.writeFileSync(path.join(fresh, `seed-${k++}`), Buffer.concat([head, rest]));
    }
    seeds = k;
  } else if (id === FORMAT_VIEWS_TARGET) {
    // The input as it is (every description reads it): Read PQ key's vectors, Parse media's PNGs,
    // Extract file's ZIPs and Read format's samples (the archives, PNGs and executables), each up
    // to --max-len, then mutants of each made from a fixed seed (a few bytes flipped, a boundary
    // value written at an aligned offset or in the first KiB, cut short, a region copied after
    // itself)
    fs.mkdirSync(fresh, { recursive: true });
    const opsDir = path.join(REPO, 'src-shared', 'ops');
    const samples = [];
    for (const f of ['acvp.json', 'made.json']) {
      const v = JSON.parse(
        fs.readFileSync(path.join(opsDir, 'pq', 'key-read', 'vectors', f), 'utf8')
      );
      for (const c of v.cases) if (c.in?.in?.hex) samples.push(Buffer.from(c.in.in.hex, 'hex'));
    }
    for (const [dir, re] of [
      [path.join(opsDir, 'parse', 'media-parse', 'vectors'), /\.png$/],
      [path.join(opsDir, 'compress', 'archive-extract', 'vectors'), /\.zip$/],
      [
        path.join(opsDir, 'parse', 'format-read', 'vectors'),
        /\.(zip|tar|gz|png)$|^(pe|elf|macho)-/,
      ],
    ]) {
      for (const f of fs.readdirSync(dir).sort()) {
        if (re.test(f)) samples.push(fs.readFileSync(path.join(dir, f)));
      }
    }
    let x = 0x9e3779b97f4a7c15n;
    const next = n => {
      x ^= x << 13n;
      x &= 0xffffffffffffffffn;
      x ^= x >> 7n;
      x ^= x << 17n;
      x &= 0xffffffffffffffffn;
      return n > 0 ? Number(x % BigInt(n)) : 0;
    };
    const boundary = [
      0, 1, 0x7f, 0x80, 0xff, 0x7fff, 0xffff, 0x7fffffff, 0x80000000, 0xffffffff, 0x10, 0x1000,
    ];
    const mutate = b => {
      const m = Buffer.from(b);
      if (!m.length) return m;
      switch (next(5)) {
        case 0: {
          const flips = 1 + next(16);
          for (let k = 0; k < flips; k++) m[next(m.length)] ^= 1 << next(8);
          return m;
        }
        case 1:
        case 2: {
          const width = [1, 2, 4][next(3)];
          if (m.length < width) return m;
          const span = next(2) ? Math.min(m.length, 1024) : m.length;
          const at = Math.min(next(span) & ~(width - 1), m.length - width);
          const v = boundary[next(boundary.length)];
          if (width === 1) m[at] = v & 0xff;
          else if (width === 2) m.writeUInt16LE(v & 0xffff, at);
          else m.writeUInt32LE(v >>> 0, at);
          return m;
        }
        case 3:
          return m.subarray(0, next(m.length));
        default: {
          const at = next(m.length);
          const len = 1 + next(Math.min(4096, m.length - at));
          return Buffer.concat([
            m.subarray(0, at + len),
            m.subarray(at, at + len),
            m.subarray(at + len),
          ]);
        }
      }
    };
    let k = 0;
    for (const s of samples) {
      fs.writeFileSync(path.join(fresh, `seed-${k++}`), s.subarray(0, maxLen));
      for (let j = 0; j < 4; j++)
        fs.writeFileSync(path.join(fresh, `seed-${k++}`), mutate(s).subarray(0, maxLen));
    }
    seeds = k;
  } else if (id === PLIST_TARGET) {
    // A mode byte (tests/fuzz_plist.cpp: 0 puts nothing in front of the rest, 0x0C a Deepest
    // nesting of 4,096 and 0x30 the default Most items), then the vectors' own P-lists, up to
    // --max-len
    fs.mkdirSync(fresh, { recursive: true });
    const dir = path.join(REPO, 'src-shared', 'ops', 'parse', 'plist-parse', 'vectors');
    let k = 0;
    for (const f of fs.readdirSync(dir).sort()) {
      if (!f.endsWith('.plist')) continue;
      const raw = fs.readFileSync(path.join(dir, f)).subarray(0, maxLen);
      fs.writeFileSync(path.join(fresh, `seed-${k++}`), Buffer.concat([Buffer.from([0x3c]), raw]));
    }
    seeds = k;
  } else if (id === IMAGE_TARGET) {
    // 24 bytes of choices and a body (tests/fuzz_image.cpp): every pixel format once as it should
    // be, once with a byte of its trailer broken. Then PNGs, JPEGs, GIFs, BMPs and WebPs: the vectors' own, and
    // those the choices make of each kind, still and animated; and pictures of QR codes
    fs.mkdirSync(fresh, { recursive: true });
    let k = 0;
    for (let format = 0; format < 12; format++) {
      for (const broken of [0, 2]) {
        const choices = Buffer.alloc(24);
        choices.set([format, 3, 6, 4, format % 3, 40, 50, 0, format, format & 3, 6, 0, 3, 0, 4]);
        choices.set([broken, 0, 0, 8 + format * 3, 200], 15);
        const body = Buffer.from(Array.from({ length: 300 }, (_, i) => (i * 37) & 255));
        fs.writeFileSync(path.join(fresh, `seed-${k++}`), Buffer.concat([choices, body]));
      }
    }
    const decode = (mode, own, body) => {
      const choices = Buffer.alloc(24);
      choices.set([1 + (k % 4), k & 1, 0, 0, 0, 0, 20 + (k % 200), 0, ...own]);
      choices[22] = mode;
      fs.writeFileSync(path.join(fresh, `seed-${k++}`), Buffer.concat([choices, body]));
    };
    const vectors = path.join(REPO, 'src-shared', 'ops', 'image', 'decode', 'vectors');
    for (const name of fs.readdirSync(vectors).filter(f => f.endsWith('.json'))) {
      const { cases } = JSON.parse(fs.readFileSync(path.join(vectors, name), 'utf8'));
      for (const c of cases) {
        const file = inputBytes(c.in.in, vectors);
        if (file?.length && file.length + 24 <= maxLen) decode(1, [], file);
      }
    }
    for (let kind = 0; kind < 16; kind++)
      for (const [flags, frames] of [
        [0, 0],
        [4, 0],
        [32, 3],
        [64, 2],
      ])
        decode(
          3,
          [kind, flags, 7, 5, frames, 30, 19, 40, 3, 9, 17, 6, 12],
          Buffer.from(Array.from({ length: 900 }, (_, i) => (i % 3 ? i & 1 : 0)))
        );
    const body = Buffer.from(Array.from({ length: 900 }, (_, i) => (i * 7) & 255));
    for (const flags of [0, 4, 128, 132])
      for (const frames of [0, 1, 4])
        decode(19, [0, flags, 11, 8, frames, 40, 8, 0, 9, 1 | (k << 3), 6, 12, 1], body);
    for (const kind of [0, 1, 2])
      for (const flags of [0, 4, 32, 128])
        for (const parts of [[1], [0, 0, 0, 0], [0, 0x11, 0, 0], [0, 0x20, 0x10, 0x31]])
          decode(11, [kind, flags, 33, 21, ...parts], body);
    for (let size = 0; size < 9; size++)
      for (let bits = 0; bits < 7; bits++)
        for (const how of [0, 1, 2, 3])
          decode(27, [size, 8, 7, 5, bits, how, 40, size + bits], body);
    for (const kind of [0, 1, 2, 10, 14])
      for (const flags of [0, 1, 32])
        for (const how of [0, 1, 4, 9])
          for (const first of [30, 200]) decode(67, [kind, flags, 33, 21, how, first, 9], body);
    for (const kind of [16, 26, 48, 58])
      for (const flags of [0, 32])
        for (const frames of [0, 1, 4])
          for (const own of [
            [3, 0, 2, 0, 3, 0],
            [0x41, 9, 0x84, 14, 0xc1, 5],
          ])
            decode(67, [kind, flags, 33, 21, 0, 30, 9, frames, ...own], body);
    // Read QR's vectors that are small enough, as pixels: the value without its 64 bytes at the end
    const qr = path.join(REPO, 'src-shared', 'ops', 'image', 'qr-read', 'vectors');
    for (const name of fs.readdirSync(qr).filter(f => f.endsWith('.json'))) {
      const { cases } = JSON.parse(fs.readFileSync(path.join(qr, name), 'utf8'));
      for (const c of cases) {
        const value = Buffer.from(c.in.in.base64 ?? '', 'base64');
        const pixels = value.length - 64;
        if (pixels < 1 || pixels + 24 > maxLen) continue;
        const [format, width] = [value[pixels + 6], value.readUInt32LE(pixels + 8) - 1];
        if (format !== 1 && format !== 12) continue;
        const own = [0, format, width & 255, width >> 8, k & 255, k % 40];
        decode(32, own, value.subarray(0, pixels));
      }
    }
    seeds = k;
  } else if (id === SVG_TARGET) {
    // 6 bytes of choices, then a file or what one is made of (tests/fuzz_svg.cpp): the vectors' own, and
    // made ones from numbers that follow from the seed's
    fs.mkdirSync(fresh, { recursive: true });
    let k = 0;
    const put = (made, body) => {
      const choices = Buffer.from([
        made + (k % 9 ? 2 : 0),
        k * 7,
        k,
        k % 40,
        k & 1,
        k % 5 ? 90 : 1,
      ]);
      fs.writeFileSync(path.join(fresh, `seed-${k++}`), Buffer.concat([choices, body]));
    };
    const vectors = path.join(REPO, 'src-shared', 'ops', 'image', 'svg-draw', 'vectors');
    for (const c of JSON.parse(fs.readFileSync(path.join(vectors, 'draw.json'), 'utf8')).cases) {
      const file = inputBytes(c.in.in, vectors);
      if (file && file.length + 6 <= maxLen) put(0, file);
    }
    for (let x = 1; x <= 150; x++) {
      let v = x;
      const next = () => (v = Math.imul(v ^ (v >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 24;
      put(1, Buffer.from(Array.from({ length: 40 + x * 6 }, next)));
    }
    seeds = k;
  } else if (id === LIST_TARGET) {
    // A mode byte (lines or a separator, keep empty, a limit), a separator, Join's, an op's index
    // and its parameters' bytes, then an input (tests/fuzz_list.cpp): lines, CSV, numbers
    fs.mkdirSync(fresh, { recursive: true });
    const inputs = [
      'one\ntwo\r\nthree\rfour\n',
      'a,b,,c,',
      '1\n-2\n0x1F\n3.5e2\nx\n 7 \n',
      'aGVsbG8=\nd29ybGQ=\n!!\n',
      '%41%42\n%zz\n',
    ];
    let k = 0;
    for (const input of inputs) {
      for (const [mode, op] of [
        [1, 0],
        [2 | 8, 5],
        [3 | 4, 11],
      ]) {
        fs.writeFileSync(
          path.join(fresh, `seed-${k++}`),
          Buffer.concat([Buffer.from([mode, 2, 0, 1, 1, op, 0, 0, 0, 0]), Buffer.from(input)])
        );
      }
    }
    // A failing input kept: its op byte picked PEM encode, whose input takes the list whole, in the
    // op table it was found with (the pick moves as ops come), on bytes that aren't UTF-8
    fs.writeFileSync(
      path.join(fresh, `seed-${k++}`),
      Buffer.from('AXJmYzkyNGZtd3d3AmkiXQBzig==', 'base64')
    );
    seeds = k;
  } else if (id === TEMPLATE_TARGET) {
    // Mode, escapings and syntax bytes, a zero-terminated template, then zero-separated values.
    fs.mkdirSync(fresh, { recursive: true });
    const templates = [
      [0, '{"user": "${name}", "id": ${id}}'],
      [0, 'https://x.test/q?u=${u}&v=${v}'],
      [0, '<a t="${a}">${b}</a> $${not} ${a}'],
      [0, '${a}${a}${b}'],
      [0, '$$${a} ${'],
      [1, '$x|literal ${y | as=text}'],
      [2, '{x | as=text}'],
      [3, '{{ x | as=text }}'],
      [4, '%x|width=50%, height=25%%'],
      [4, '%x|width=abc50%%'],
      [4, '%x|width 50%%'],
      [4, '%x|width=\n50%%'],
      [4, '%x|as=text\r,width=50%%'],
      [4, '%x|width=50%, height=25%'],
    ];
    const values = Buffer.concat([
      Buffer.from('He said "hi"\nbye\0'),
      Buffer.from([0xc3, 0xa9, 0xe2, 0x82, 0xac, 0xf0, 0x9f, 0x98, 0x80, 0x20, 0x3c, 0x26, 0]),
      Buffer.from([1, 2, 0xff, 0xfe]),
    ]);
    let k = 0;
    for (const [syntax, t] of templates) {
      for (const [mode, rules] of [
        [0, 0x00],
        [8, 0xe4],
        [1 | 16, 0x55],
        [7 | 32, 0xaa],
        [3 | 48, 0xff],
        [64, 0x1b],
      ]) {
        fs.writeFileSync(
          path.join(fresh, `seed-${k++}`),
          Buffer.concat([
            Buffer.from([mode, rules, syntax]),
            Buffer.from(t),
            Buffer.from([0]),
            values,
          ])
        );
      }
    }
    fs.writeFileSync(
      path.join(fresh, `seed-${k++}`),
      Buffer.from('J6podHRwc2k6Ly94LnRlc3QvcT91PSR7dXwmdj0ke3Z9AEj+Jg==', 'base64')
    );
    seeds = k;
  } else if (id === CSV_TARGET) {
    // A mode byte, a byte whose bit 0 leaves out Format CSV's last line break, then CSV (mode bit 7
    // clear) or JSON (set) (tests/fuzz_csv.cpp): quoting, line breaks, a BOM, a title line, each
    // delimiter; records and lists with nested values; the last line break written and left out
    fs.mkdirSync(fresh, { recursive: true });
    const csv = [
      'id,name,note\r\n1,"Ada, C.","says ""hi"""\r\n2,,"two\nlines"\r\n',
      'Title\nitem;count\ntea;12\nmilk;3\n',
      '﻿a\tb\r1\t2\r',
      'x|y\n"|"|""\n\n',
      'one\n\ntwo',
    ];
    const json = [
      '[{"a":1,"b":"x, y"},{"b":null,"c":[1,{"d":true}]}]',
      '[[1,2,3],["a"],[]]',
      '[{" a ":"\\u00e9\\n"},{}]',
    ];
    let k = 0;
    for (const t of csv) {
      for (const [i, mode] of [0, 8, 1 | 8 | 64, 2 | 8 | 16, 3, 4 | 8 | 32].entries()) {
        fs.writeFileSync(
          path.join(fresh, `seed-${k++}`),
          Buffer.concat([Buffer.from([mode, i & 1]), Buffer.from(t)])
        );
      }
    }
    for (const t of json) {
      for (const [i, mode] of [128, 128 | 8, 128 | 1 | 64, 128 | 3 | 8].entries()) {
        fs.writeFileSync(
          path.join(fresh, `seed-${k++}`),
          Buffer.concat([Buffer.from([mode, i & 1]), Buffer.from(t)])
        );
      }
    }
    seeds = k;
  } else if (id === TREE_TARGET) {
    // A mode byte, then rows (even) or a path (odd), a zero byte, a document (tests/fuzz_tree.cpp)
    fs.mkdirSync(fresh, { recursive: true });
    const doc = '{"a":[1,{"b":"x","b":2},[3,4]],"c":{"d":null,"e":true},"f":"\\u00e9"}';
    const rows = [
      '{"treeVersion":1,"outline":{"kind":"object","children":[{"kind":"text","name":"t","slot":0},{"kind":"text","name":"r","slot":4,"missing":"null"}]}}',
      '{"treeVersion":1,"outline":{"kind":"array","perItem":true,"children":[{"kind":"object","children":[{"kind":"text","nameSlot":5,"slot":6},{"kind":"text","name":"s","value":"x${value}$${","slot":1}]}]}}',
      '{"treeVersion":1,"outline":{"kind":"object","children":[{"kind":"text","name":"b","slot":3,"bytes":"hex","missing":"omit"},{"kind":"number","name":"n","value":"1e400"}]}}',
    ];
    const paths = ['$.a[1].b', '$..b', '$.c.new', '$.a[*]', '$'];
    let k = 0;
    for (const r of rows) {
      for (const mode of [0, 6, 0x7e]) {
        fs.writeFileSync(
          path.join(fresh, `seed-${k++}`),
          Buffer.concat([Buffer.from([mode]), Buffer.from(r), Buffer.from([0]), Buffer.from(doc)])
        );
      }
    }
    for (const p of paths) {
      for (const mode of [1, 3, 15]) {
        fs.writeFileSync(
          path.join(fresh, `seed-${k++}`),
          Buffer.concat([Buffer.from([mode]), Buffer.from(p), Buffer.from([0]), Buffer.from(doc)])
        );
      }
    }
    // Each lone surrogate form (a low one, a high one, a high one before another escape and before
    // a pair), in a name and in a value: in a document to edit, and in a template's own texts
    const lone = ['\\udddd', '\\ud800', '\\ud800\\u0041', '\\ud800\\ud83d\\ude00'];
    for (const s of lone) {
      for (const seed of [
        [1, '$.x', `{"c":"${s}","${s}":[1]}`],
        [3, "$['c']", `{"c":"${s}"}`],
        [
          0,
          `{"treeVersion":1,"outline":{"kind":"object","children":[{"kind":"text","name":"${s}","value":"${s}"},{"kind":"text","name":"r","slot":4}]}}`,
          `{"${s}":"${s}"}`,
        ],
      ]) {
        const [mode, head, body] = seed;
        fs.writeFileSync(
          path.join(fresh, `seed-${k++}`),
          Buffer.concat([
            Buffer.from([mode]),
            Buffer.from(head),
            Buffer.from([0]),
            Buffer.from(body),
          ])
        );
      }
    }
    seeds = k;
  } else if (id === CONVERT_TARGET) {
    // A mode byte (the parser, then the options: tests/fuzz_convert.cpp), then a text: the other
    // structured targets' seeds, each through its parser with two sets of options
    fs.mkdirSync(fresh, { recursive: true });
    const texts = [
      [0, '{"a":[1,{"b":"x\\ny","c":null}],"d":{"e":true,"f":{}},"g":[[]],"h":"012"}'],
      [2, JSON5_SEEDS[0]],
      [2, '{a: Infinity, b: -NaN, c: 0x1F, d: [{x: 1}, {y: "z"}]}'],
      [3, 'a: &x [1, "two", 0x3]\nb: *x\nc: |\n  line\n   more\nd: "yes"\n'],
      [4, '- x\n---\nk: v\n--- text\n'],
      [5, 'a = 1\n[t.u]\nb = "x\\u00e9"\n[[arr]]\nc = 1979-05-27T07:32:00Z\nd = [1, { e = 2 }]\n'],
      [
        6,
        '<r xmlns:p="urn:p" k="1"><e>t<![CDATA[<c>]]>&amp;</e><e p:v="2"/> <item>x</item>mix</r>',
      ],
      [7, '<!DOCTYPE html><table><tr><td>1<td class=a>2</table><p>a<b>b</b>c'],
    ];
    let k = 0;
    for (const [m, t] of texts) {
      for (const opts of [0, 0x58, 0xa0]) {
        fs.writeFileSync(
          path.join(fresh, `seed-${k++}`),
          Buffer.concat([Buffer.from([m | opts]), Buffer.from(t)])
        );
      }
    }
    seeds = k;
  } else if (id === JSONPATH_TARGET) {
    // A query, a zero byte, a document (tests/fuzz_jsonpath.cpp)
    fs.mkdirSync(fresh, { recursive: true });
    const doc = '{"a":[1,{"b":"x","b":2},[3,4]],"c":{"d":null,"e":true},"f":"\\u00e9"}';
    [
      '$.a[1].b',
      '$..*',
      '$.a[?@.b==2]',
      '$[?length(@) > 1 && !(@.d)]',
      "$['c']['e']",
      '$.a[-1:0:-1]',
      '$[?count(@..*)>2]',
      '$..[0]',
    ].forEach((q, k) => fs.writeFileSync(path.join(fresh, `seed-${k}`), `${q}\0${doc}`));
    seeds = 8;
  } else {
    seeds = generateSeedFiles(op, fresh, maxLen);
  }
  const kept = corpusRoot ? path.join(corpusRoot, cppName(id)) : null;
  if (kept) fs.mkdirSync(kept, { recursive: true });
  const keptBefore = kept ? fs.readdirSync(kept).length : 0;
  // A 7z's header is at its end: the archive target's inputs up to 64 KiB, so its 7z
  // seeds aren't cut before it
  const lenOf = id === ARCHIVE_TARGET ? Math.max(maxLen, 65536) : maxLen;
  const args = [
    fresh,
    ...(kept ? [kept] : []),
    `-max_total_time=${seconds}`,
    `-max_len=${lenOf}`,
    '-timeout=10',
    '-rss_limit_mb=2048',
    '-print_final_stats=1',
    `-artifact_prefix=${work}${path.sep}`,
    ...(fork ? [`-fork=${fork}`, '-ignore_crashes=0'] : []),
  ];
  const r = await runAsync(exe, args, { cwd: work, timeoutMs: (seconds + 120) * 1000 });
  const stat = name => Number(r.text.match(new RegExp(`stat::${name}:\\s+(\\d+)`))?.[1] ?? NaN);
  const result = {
    op: id,
    seconds,
    seeds,
    status: r.status,
    timedOut: r.timedOut,
    runs: stat('number_of_executed_units'),
    execPerSec: stat('average_exec_per_sec'),
    peakRssMb: stat('peak_rss_mb'),
    keptBefore,
  };
  const crashes = fs.readdirSync(work).filter(f => /^(crash|leak|timeout|oom|slow-unit)-/.test(f));
  if (r.status !== 0) {
    result.output = r.text.split('\n').slice(-40).join('\n');
    result.crashes = crashes;
    if (artifacts && crashes.length) {
      const dst = path.join(artifacts, cppName(id));
      fs.mkdirSync(dst, { recursive: true });
      for (const c of crashes) fs.copyFileSync(path.join(work, c), path.join(dst, c));
    }
  }
  // The new inputs join the kept corpus (after a failure too: they're the ones that matter)
  if (kept) {
    const m = await runAsync(exe, ['-merge=1', `-max_len=${lenOf}`, kept, fresh], {
      cwd: work,
      timeoutMs: 300_000,
    });
    const cap = capCorpus(kept);
    result.corpus = {
      files: fs.readdirSync(kept).length,
      bytes: cap.bytes,
      removed: cap.removed,
      mergeStatus: m.status,
    };
  } else {
    result.corpus = { files: fs.readdirSync(fresh).length, bytes: dirBytes(fresh) };
  }
  if (r.status === 0) fs.rmSync(work, { recursive: true, force: true });
  else result.kept = work;
  result.ms = Date.now() - t0;
  return result;
}

const t0 = Date.now();
const queue = [...chosen.ops];
const results = [];

// The op's time: the plan's, or less when the ones before it took more than theirs
function secondsNow() {
  if (totalSeconds === null) return chosen.seconds;
  const left = totalSeconds - (Date.now() - t0) / 1000;
  const share = shareOf(queue.length + 1, jobs, left);
  return Math.max(LEAST_SECONDS, Math.min(chosen.seconds, share));
}

function writeResults() {
  if (!a.json) return;
  fs.writeFileSync(
    a.json,
    `${JSON.stringify({ plan: chosen, jobs, cores, wallMs: Date.now() - t0, results }, null, 2)}\n`
  );
}

async function worker() {
  for (let id = queue.shift(); id; id = queue.shift()) {
    const seconds = secondsNow();
    log(`${id}: ${seconds} s`);
    const r = await fuzzOne(id, seconds);
    results.push(r);
    writeResults();
    if (r.status === 'missing') console.log(`${id}: no target ${exeOf(id)}`);
    else if (r.status === 0)
      console.log(
        `${id}: ok, ${r.runs} runs (${r.execPerSec}/s), corpus ${r.corpus.files} files, peak ${r.peakRssMb} MB, ${(r.ms / 1000).toFixed(1)} s`
      );
    else {
      console.log(r.output);
      console.log(
        `${id}: FAILED (${r.timedOut ? 'past its deadline' : r.signal ? `signal ${r.signal}` : `exit ${r.status}`}) ${r.crashes.join(' ')}`
      );
      console.log(`  kept for inspection: ${r.kept}`);
    }
  }
}
await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, worker));
const failures = results.filter(r => r.status !== 0).length;
log(
  `fuzz: ${results.length} op(s) in ${((Date.now() - t0) / 1000).toFixed(1)} s, ${failures} failed`
);
writeResults();
process.exit(failures ? 1 : 0);
