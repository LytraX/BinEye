// Runs a Linux download of bineye-cli on clean systems: the images of the distributions below, with
// nothing installed, no network and no write outside /tmp. In each it is unpacked by the system's
// own tar, then says its version and runs a BitsMixer example and a Words one.
//
// Usage: node scripts/cli/check-containers.mjs --package <file.tar.gz> --images <folder>
//   [--documents <json>] [--only <a system's name>]
// `--images` keeps the downloaded images. `--documents`: documents.mjs says when it's needed.
// It needs bubblewrap (`bwrap`) and user namespaces, but neither root nor a container engine.

import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { REPO } from '../utils/repo.mjs';
import { containerBytes } from './container.mjs';
import { exampleDocuments } from './documents.mjs';
import { packageName, tool, version } from './platform.mjs';

const { values: options } = parseArgs({
  options: {
    package: { type: 'string' },
    images: { type: 'string' },
    documents: { type: 'string' },
    only: { type: 'string', default: '' },
  },
});
if (!options.package || !options.images) throw new Error('--package and --images are needed');

/**
 * Each system's official image for x64, which is one layer: its root filesystem, named by its
 * SHA-256 in Docker's registry. The registry also has Debian's slim image, which Debian's servers
 * don't, and needs no account
 */
const IMAGES = [
  {
    name: 'Ubuntu 22.04',
    image: 'ubuntu',
    sha256: 'c9d5474fbbdf42c1b4618ae53b4ed8653f0d60cf1e3bc0f062290a0c717df00a',
  },
  {
    name: 'Debian 12 (slim)',
    image: 'debian',
    sha256: '4f533ded413922a274cb1da49863b31e97ccade8007d1238b7644a7534bc3200',
  },
  {
    name: 'Ubuntu 24.04',
    image: 'ubuntu',
    sha256: '973cd1c1109b3f09e66de7df94ff94586a69c1363c6fa3ceee2dc99f975cdd55',
  },
];

/** The SHA-256 of "abc" is FIPS 180-4's example; the adder's is 1 + 0 + 1 */
const EXPECTED = [
  `BinEye ${version}`,
  'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  'Sum: 0',
  'Carry out: 1',
].join('\n');

async function download(url, headers = {}) {
  const reply = await fetch(url, { headers, signal: AbortSignal.timeout(120_000) });
  if (!reply.ok) throw new Error(`${url}: ${reply.status}`);
  return reply;
}

/** The image's root filesystem as a file, downloaded once */
async function rootOf({ image, sha256 }) {
  const file = join(resolve(options.images), `${image}-${sha256.slice(0, 12)}.tar.gz`);
  if (!existsSync(file)) {
    const scope = `service=registry.docker.io&scope=repository:library/${image}:pull`;
    const { token } = await (await download(`https://auth.docker.io/token?${scope}`)).json();
    const blob = await download(
      `https://registry-1.docker.io/v2/library/${image}/blobs/sha256:${sha256}`,
      { authorization: `Bearer ${token}` }
    );
    mkdirSync(options.images, { recursive: true });
    writeFileSync(`${file}.part`, Buffer.from(await blob.arrayBuffer()));
    renameSync(`${file}.part`, file);
  }
  const got = createHash('sha256').update(readFileSync(file)).digest('hex');
  if (got !== sha256) {
    rmSync(file);
    throw new Error(`${file} was ${got}, not ${sha256}`);
  }
  return file;
}

const work = mkdtempSync(join(tmpdir(), 'bineye-containers-'));
try {
  const given = join(work, 'given');
  mkdirSync(given);
  const file = basename(options.package);
  cpSync(options.package, join(given, file));
  const examples = await exampleDocuments(options.documents);
  writeFileSync(join(given, 'sha2.bitsmixer.bineye'), containerBytes(examples['hash/sha2#abc']));
  const adder = 'src-app/features/examples/library/full-adder/document.json';
  cpSync(join(REPO, adder), join(given, 'adder.words.bineye'));
  const script = `set -e
cd /tmp
tar -xzf given/${file}
cli=/tmp/${packageName('linux-x64')}/bineye-cli
$cli --version
$cli run given/sha2.bitsmixer.bineye
echo
$cli run given/adder.words.bineye`;

  for (const one of IMAGES.filter(({ name }) => name.includes(options.only))) {
    const root = join(work, one.sha256.slice(0, 12));
    mkdirSync(root);
    tool('tar', ['-xzf', await rootOf(one), '-C', root, '--no-same-owner', '--exclude=dev/*']);
    const inside = ['--unshare-all', '--die-with-parent', '--clearenv'];
    inside.push('--setenv', 'PATH', '/usr/local/bin:/usr/bin:/bin');
    inside.push('--ro-bind', root, '/', '--proc', '/proc', '--dev', '/dev');
    inside.push('--tmpfs', '/tmp', '--ro-bind', given, '/tmp/given');
    const said = tool('bwrap', [...inside, '/bin/sh', '-c', script]).trim();
    const lines = said.replace(/\n+/g, '\n');
    if (lines !== EXPECTED) throw new Error(`${one.name} gave\n${said}\nnot\n${EXPECTED}`);
    console.log(`ok   ${one.name}: ${lines.replaceAll('\n', '; ')}`);
  }
} finally {
  // A root filesystem has folders its owner can't write in
  if (existsSync(work)) tool('chmod', ['-R', 'u+rwX', work]);
  rmSync(work, { recursive: true, force: true });
}
