// What the scripts that make and check bineye-cli's downloads share: the files' names, and running
// the system's tools.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { readPackage } from '../utils/repo.mjs';

export const { version } = readPackage();

/** The system and processor in a download's name */
export const PLATFORMS = [
  'win64',
  'win-arm64',
  'macos-arm64',
  'macos-x64',
  'linux-x64',
  'linux-arm64',
];

export const isWindows = platform => platform.startsWith('win');
export const programName = platform => `bineye-cli${isWindows(platform) ? '.exe' : ''}`;

/** The one folder in a download, and the file's name without its ending */
export const packageName = platform => `bineye-cli-${version}-${platform}`;

/** Windows' own tar, which makes and reads ZIP files: Git's, first on a runner's PATH, can't */
export const TAR =
  process.platform === 'win32' ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';

/** Runs a tool and gives what it printed; one that fails or hangs ends the script */
export function tool(command, args, { minutes = 2, ...options } = {}) {
  const run = spawnSync(command, args, {
    encoding: 'utf8',
    timeout: minutes * 60_000,
    maxBuffer: 64 << 20,
    ...options,
  });
  if (run.error) throw run.error;
  if (run.status !== 0)
    throw new Error(`${command} ${args.join(' ')} ended with ${run.status}:\n${run.stderr}`);
  return run.stdout;
}
