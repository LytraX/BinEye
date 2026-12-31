// Checks a download of bineye-cli (package.mjs) as its user has it: unpacked into an empty folder,
// its files, what the program is built for and what it needs from the system, and, where it can
// run, its version and the checks beside this file.
//
// Usage: node scripts/cli/check-package.mjs --package <file> --work <folder> [--run]
//   [--documents <json>]
// `--run` runs the program. `--documents`: documents.mjs says when it's needed.

import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { REPO } from '../utils/repo.mjs';
import { isWindows, packageName, PLATFORMS, programName, TAR, tool, version } from './platform.mjs';

const { values: options } = parseArgs({
  options: {
    package: { type: 'string' },
    work: { type: 'string' },
    documents: { type: 'string' },
    run: { type: 'boolean', default: false },
  },
});
if (!options.package || !options.work) throw new Error('--package and --work are needed');
const file = resolve(options.package);
const platform = PLATFORMS.find(one => basename(file).startsWith(`${packageName(one)}.`));
if (!platform) throw new Error(`${basename(file)} isn't a download of bineye-cli ${version}`);
const windows = isWindows(platform);

/** The newest glibc a program from our build machine (Ubuntu 22.04) can ask for; cli-install.md */
const GLIBC = [2, 35];

function same(what, got, wanted) {
  const [a, b] = [got, wanted].map(value => JSON.stringify(value));
  if (a !== b) throw new Error(`${what}: ${a}, not ${b}`);
  console.log(`ok   ${what}: ${a}`);
}

/** A tar's entries as its headers have them: the Mac's tar doesn't list its `._` files */
function tarEntries(bytes) {
  const entries = [];
  for (let at = 0; bytes[at]; ) {
    const field = (from, size) =>
      bytes.toString('latin1', at + from, at + from + size).replace(/[\0 ]+$/, '');
    entries.push(
      `${field(0, 100)} ${field(156, 1)} ${(parseInt(field(100, 8), 8) & 0o777).toString(8)}`
    );
    at += 512 + Math.ceil(parseInt(field(124, 12), 8) / 512) * 512;
  }
  return entries.sort();
}

/** The processor in a program's header: PE, ELF or Mach-O */
function processorOf(bytes) {
  const pe = bytes.readUInt16LE(0) === 0x5a4d;
  const elf = bytes.readUInt32BE(0) === 0x7f454c46;
  const id = pe
    ? bytes.readUInt16LE(bytes.readUInt32LE(0x3c) + 4)
    : elf
      ? bytes.readUInt16LE(18)
      : bytes.readUInt32LE(4);
  const names = pe
    ? { 0x8664: 'x64', 0xaa64: 'arm64' }
    : elf
      ? { 62: 'x64', 183: 'arm64' }
      : { 0x01000007: 'x64', 0x0100000c: 'arm64' };
  return names[id] ?? `0x${id.toString(16)}`;
}

/** What the program needs from the system it runs on, by that system's own tools */
function checkNeeds(program) {
  if (windows) {
    const dlls = tool('dumpbin', ['/nologo', '/dependents', program]).match(/\S+\.dll/gi);
    console.log(`     it needs ${dlls.join(', ')}`);
    same(
      'the C++ runtime’s DLLs',
      dlls.filter(dll => /^(vcruntime|msvcp|ucrt|api-ms-win-crt)/i.test(dll)),
      []
    );
  } else if (platform.startsWith('macos')) {
    tool('codesign', ['--verify', '--strict', program]);
    const target = readFileSync(join(REPO, 'cmake', 'BinEyeMacOS.cmake'), 'utf8').match(
      /BINEYE_MACOS_DEPLOYMENT_TARGET ([\d.]+)/
    )[1];
    const [, minos] = tool('vtool', ['-show-build', program]).match(/minos ([\d.]+)/);
    same('the oldest macOS, and signed', minos, target);
    console.log(tool('otool', ['-L', program]).trimEnd());
  } else {
    const needed = [...tool('readelf', ['-d', program]).matchAll(/NEEDED.*\[(.+)\]/g)].map(
      m => m[1]
    );
    console.log(`     it needs ${needed.join(', ')}`);
    same(
      'libraries besides glibc’s',
      needed.filter(name => !/^(libc|libm|ld-linux-.*)\.so\./.test(name)),
      []
    );
    const [major, minor] = [...tool('readelf', ['-V', program]).matchAll(/GLIBC_(\d+)\.(\d+)/g)]
      .map(m => [Number(m[1]), Number(m[2])])
      .sort((a, b) => b[0] - a[0] || b[1] - a[1])[0];
    console.log(`     its newest glibc symbol is of ${major}.${minor}`);
    same(`glibc ${GLIBC.join('.')} is enough`, major === GLIBC[0] && minor <= GLIBC[1], true);
  }
}

/** Runs one of the checks beside this file, its lines after its name */
function check(name, program, work) {
  const args = [join(REPO, 'scripts', 'cli', `check-${name}.mjs`)];
  args.push('--program', program, '--work', join(work, name));
  if (options.documents) args.push('--documents', resolve(options.documents));
  const started = Date.now();
  return new Promise((done, failed) => {
    const child = spawn(process.execPath, args, { timeout: 5 * 60_000 });
    let said = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', data => (said += data));
    child.on('error', failed);
    child.on('close', code => {
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      if (code !== 0) failed(new Error(`check-${name} ended with ${code}:\n${said}`));
      else done(console.log(`ok   check-${name}, ${seconds} s: ${said.trim().split('\n').at(-1)}`));
    });
  });
}

const work = resolve(options.work);
const unpacked = join(work, 'unpacked');
rmSync(work, { recursive: true, force: true });
mkdirSync(unpacked, { recursive: true });
tool(TAR, ['-xf', file, '-C', unpacked]);

const name = packageName(platform);
const files = ['LICENSE', 'README.txt', 'THIRD-PARTY-NOTICES.txt', programName(platform)];
same('the folder', readdirSync(unpacked), [name]);
same('its files', readdirSync(join(unpacked, name)).sort(), files);
if (!windows) {
  const modes = files.map(one => `${name}/${one} 0 ${one === programName(platform) ? 755 : 644}`);
  same('in the archive', tarEntries(gunzipSync(readFileSync(file))), [`${name}/ 5 755`, ...modes]);
}

const program = join(unpacked, name, programName(platform));
const processor = platform.endsWith('arm64') ? 'arm64' : 'x64';
same('the processor', processorOf(readFileSync(program)), processor);
checkNeeds(program);
if (options.run) {
  same('--version', tool(program, ['--version']).trim(), `BinEye ${version}`);
  await Promise.all(
    ['examples', 'writes', 'images', 'secrets'].map(name => check(name, program, work))
  );
  // It measures how soon the program ends: alone
  await check('mcp', program, work);
}
