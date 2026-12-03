#!/usr/bin/env node
// No side effects in pure ops (bitsmixer-nodes.md 3.6): lists what each object file of the ops
// library imports, and refuses files, the clock, randomness, sockets, threads, the environment
// and processes. An op gets everything through its OpContext.
//
//   node scripts/bitsmixer/check-op-imports.mjs --build <dir>
//
// The library is the build's bm_engine_ops (its path is in <build>/bm_engine_ops_library.txt).
// Windows: lib /list and /extract, then dumpbin /symbols per object; elsewhere: nm -A -u -C.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isWindows, log, parseArgs, run } from './lib/toolchain.mjs';

// Each pattern is matched against an undefined symbol's name (demangled where the tool can)
const REFUSED = [
  [
    'files',
    /\b(_?w?fopen|freopen|fdopen|_?w?open(at)?|creat|CreateFile[AW2]?|_wsopen|fstream|filebuf|unlink|remove|rename|mkdir|opendir|readdir|FindFirstFile[AW]?)\b/,
  ],
  [
    'the clock',
    // MSVC's std::chrono clocks are inline and import _Query_perf_counter or _Xtime_get_ticks
    /\b(_?time(64)?|_time32|clock|gettimeofday|clock_gettime|mach_absolute_time|QueryPerformanceCounter|_Query_perf_(counter|frequency)|_Xtime_get_ticks|GetSystemTime\w*|GetTickCount\w*|timespec_get)\b|chrono::\w+_clock::now/,
  ],
  [
    'randomness',
    /\b(s?rand|random|srandom|arc4random\w*|getrandom|getentropy|BCryptGenRandom|RtlGenRandom|RAND_\w+)\b|random_device/,
  ],
  [
    'sockets',
    /\b(socket|connect|bind|listen|accept|send(to)?|recv(from)?|getaddrinfo|gethostbyname|WSAStartup|closesocket)\b/,
  ],
  [
    'threads',
    /\b(pthread_create|_beginthread(ex)?|CreateThread|_Thrd_start|_Thrd_create)\b|std::thread|std::jthread|std::async/,
  ],
  [
    'the environment and processes',
    /\b(getenv|_wgetenv|putenv|setenv|system|popen|_popen|fork|exec[lv]p?e?|CreateProcess[AW]?|ShellExecute\w*)\b/,
  ],
];

const a = parseArgs();
if (!a.build) {
  console.error('usage: check-op-imports.mjs --build <dir>');
  process.exit(2);
}
const lib = fs
  .readFileSync(path.join(path.resolve(a.build), 'bm_engine_ops_library.txt'), 'utf8')
  .trim();

/** Map of object file → its undefined symbols */
function imports() {
  const byObject = new Map();
  if (isWindows) {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-imports-'));
    try {
      const members = run('lib', ['/nologo', '/list', lib], { quiet: true })
        .stdout.split(/\r?\n/)
        .filter(Boolean);
      for (const m of members) {
        const out = path.join(work, path.basename(m));
        run('lib', ['/nologo', `/extract:${m}`, `/out:${out}`, lib], { quiet: true });
        const dump = run('dumpbin', ['/nologo', '/symbols', out], { quiet: true }).stdout;
        const syms = [];
        for (const line of dump.split(/\r?\n/)) {
          const hit = line.match(/\bUNDEF\b.*\bExternal\s+\|\s+(\S+)(?:\s+\((.*)\))?/);
          if (hit) syms.push(hit[2] ?? hit[1]);
        }
        byObject.set(path.basename(m), syms);
      }
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  } else {
    const r = run('nm', ['-A', '-u', '-C', lib], { quiet: true });
    for (const line of r.stdout.split('\n')) {
      // "<lib>:<object>:                 U <name>" (GNU) or "<lib>:<object>: <name>" (macOS,
      // whose nm -u leaves out the U)
      const hit = line.match(/^.*?:([^:/]+\.o(?:bj)?):\s+(?:U\s+)?(.+)$/);
      if (!hit) continue;
      if (!byObject.has(hit[1])) byObject.set(hit[1], []);
      byObject.get(hit[1]).push(hit[2].trim());
    }
  }
  return byObject;
}

// A C symbol's plain name: without Windows' DLL import prefix (__imp_) and without the leading
// underscores of macOS and of the CRT's own names (_time64, _wfopen)
const plain = s => s.replace(/^__imp_/, '').replace(/^_+/, '');

const byObject = imports();
let refused = 0;
for (const [object, syms] of byObject) {
  log(`${object}: ${syms.length} imports`);
  for (const s of syms) {
    for (const [what, re] of REFUSED) {
      if (re.test(s) || re.test(plain(s))) {
        console.log(`  REFUSED (${what}): ${s}`);
        refused++;
      }
    }
  }
}
if (!byObject.size) {
  console.log('no object files found in the ops library');
  process.exit(1);
}
console.log(`${byObject.size} op objects, ${refused} refused imports`);
process.exit(refused ? 1 : 0);
