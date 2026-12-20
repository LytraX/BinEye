// Makes a download of bineye-cli from a built program: bineye-cli-<version>-<platform>.zip for
// Windows, .tar.gz for macOS and Linux, with one folder of the same name in it.
//
// Usage: node scripts/cli/package.mjs --program <bineye-cli> --platform <platform> --out <folder>
// Run it on the platform's own system (a Mac for macOS): the program is stripped, and signed for
// macOS, with that system's tools. The program given isn't changed.

import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { REPO } from '../utils/repo.mjs';
import { isWindows, packageName, PLATFORMS, programName, TAR, tool, version } from './platform.mjs';

const { values: options } = parseArgs({
  options: {
    program: { type: 'string' },
    platform: { type: 'string' },
    out: { type: 'string' },
  },
});
const { platform } = options;
if (!options.program || !options.out) throw new Error('--program and --out are needed');
if (!PLATFORMS.includes(platform)) throw new Error(`--platform is one of ${PLATFORMS.join(', ')}`);

const windows = isWindows(platform);
const macos = platform.startsWith('macos');

const README = `bineye-cli ${version}

BinEye's command-line program. It runs BinEye's documents in a terminal, in scripts and on
servers, and gives AI agents BinEye's tools.

  bineye-cli --help          shows the commands
  bineye-cli run <document>  runs a document and prints its results

How to install and use it: https://bineye.lytrax.io/help/cli-install
`;

const name = packageName(platform);
const work = mkdtempSync(join(tmpdir(), 'bineye-cli-'));
try {
  const folder = join(work, name);
  mkdirSync(folder);
  const program = join(folder, programName(platform));
  copyFileSync(resolve(options.program), program);
  copyFileSync(join(REPO, 'src-vscode', 'LICENSE.md'), join(folder, 'LICENSE'));
  copyFileSync(join(REPO, 'THIRD-PARTY-NOTICES.txt'), join(folder, 'THIRD-PARTY-NOTICES.txt'));
  writeFileSync(join(folder, 'README.txt'), README);
  // An artifact of a workflow, or a copy through another file system, has lost the program's
  for (const file of ['LICENSE', 'THIRD-PARTY-NOTICES.txt', 'README.txt'])
    chmodSync(join(folder, file), 0o644);
  for (const path of [folder, program]) chmodSync(path, 0o755);

  const built = statSync(program).size;
  // An x64 system's own strip can't write an ARM64 Linux program, which is built there by a cross compiler
  const cross = platform === 'linux-arm64' && process.arch !== 'arm64';
  if (!windows) tool(cross ? 'aarch64-linux-gnu-strip' : 'strip', [program]);
  // After strip, which breaks the linker's own signature: Apple Silicon kills a program without one
  if (macos) tool('codesign', ['--force', '-s', '-', program]);

  mkdirSync(options.out, { recursive: true });
  const file = join(resolve(options.out), `${name}${windows ? '.zip' : '.tar.gz'}`);
  rmSync(file, { force: true });
  // Nobody's user in the archive. On a Mac, its tar would add each file's extended attributes as a
  // `._` file beside it
  const form = windows
    ? ['--format', 'zip', '-cf']
    : macos
      ? ['--format', 'ustar', '--uid', '0', '--gid', '0', '--uname', '', '--gname', ''].concat(
          '--no-mac-metadata',
          '--no-xattrs',
          '-czf'
        )
      : ['--format=ustar', '--owner=0', '--group=0', '--numeric-owner', '-czf'];
  tool(TAR, [...form, file, '-C', work, name]);
  console.log(
    `${file}: ${statSync(file).size} bytes; the program ${statSync(program).size}, as built ${built}`
  );
} finally {
  rmSync(work, { recursive: true, force: true });
}
