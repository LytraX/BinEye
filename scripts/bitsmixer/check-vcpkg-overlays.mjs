#!/usr/bin/env node
// BitsMixer's vcpkg overlay ports (src-shared/cpp/vcpkg-ports: the trimmed OpenSSL, and since task
// 140 fix 1 zstd without its legacy decoders; README.md there) against vcpkg's own ports at the
// baseline of vcpkg-configuration.json. For each port folder there, fails when:
// - the overlay's version or port-version isn't the baseline's (a baseline bump must update the
//   overlay: see the README). So the version-bump check, which reads the baseline, sees the
//   library's version (task 140);
// - a file of vcpkg's port is missing from the overlay or differs, apart from portfile.cmake;
// - the overlay has a file vcpkg's port doesn't;
// - portfile.cmake differs from vcpkg's anywhere but its one block, from a "# BinEye: <why>" line
//   to "# BinEye: end".
//
//   node scripts/bitsmixer/check-vcpkg-overlays.mjs [--vcpkg <root>] [--overlay <dir>]
//
// --overlay checks one port folder (default: every folder in src-shared/cpp/vcpkg-ports). vcpkg's
// ports are read from the vcpkg clone's git at the baseline commit (git show), so the clone must
// have that commit (CI's setup-vcpkg checks it out; a local clone at any later commit has it).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './lib/ops.mjs';
import { parseArgs } from './lib/toolchain.mjs';

const a = parseArgs();
const vcpkg = a.vcpkg ?? process.env.VCPKG_ROOT;
if (!vcpkg) {
  console.error('usage: check-vcpkg-overlays.mjs --vcpkg <root> [--overlay <dir>]');
  process.exit(2);
}
const config = JSON.parse(fs.readFileSync(path.join(REPO, 'vcpkg-configuration.json'), 'utf8'));
const baseline = config['default-registry'].baseline;
const overlayRoot = 'src-shared/cpp/vcpkg-ports';
const overlays = a.overlay
  ? [path.resolve(a.overlay)]
  : fs
      .readdirSync(path.join(REPO, overlayRoot), { withFileTypes: true })
      .filter(e => e.isDirectory())
      .map(e => path.join(REPO, overlayRoot, e.name))
      .sort();
let problems = 0;

if (!(config['overlay-ports'] ?? []).some(p => path.posix.normalize(p) === overlayRoot)) {
  console.log(`FAIL vcpkg-configuration.json's overlay-ports doesn't name ${overlayRoot}`);
  problems++;
}

function git(...args) {
  const r = spawnSync('git', ['-C', vcpkg, ...args], { maxBuffer: 64 << 20 });
  if (r.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed in ${vcpkg}: ${r.stderr.toString().trim()}`);
  }
  return r.stdout;
}

const versions = JSON.parse(git('show', `${baseline}:versions/baseline.json`).toString());

// The block BinEye adds, removed: what's left must be vcpkg's portfile
function withoutBlock(text) {
  const lines = text.split('\n');
  const start = lines.findIndex(l => l.startsWith('# BinEye:') && !l.startsWith('# BinEye: end'));
  const end = lines.findIndex(l => l.startsWith('# BinEye: end'));
  if (start < 0 || end < start) return null;
  // The blank line before the block goes with it
  const from = start > 0 && lines[start - 1] === '' ? start - 1 : start;
  return [...lines.slice(0, from), ...lines.slice(end + 1)].join('\n');
}

const listOverlay = dir =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? listOverlay(p).map(f => `${e.name}/${f}`) : [e.name];
  });

for (const overlay of overlays) {
  const port = path.basename(overlay);
  const found = [];
  // vcpkg's port at the baseline: its files, and the version the baseline gives it
  const files = git('ls-tree', '-r', '--name-only', baseline, `ports/${port}`)
    .toString()
    .split('\n')
    .filter(Boolean)
    .map(f => f.slice(`ports/${port}/`.length));
  if (!files.length) {
    console.log(`FAIL ${port}: vcpkg has no port ${port} at ${baseline.slice(0, 7)}`);
    problems++;
    continue;
  }
  const upstream = name => git('show', `${baseline}:ports/${port}/${name}`);
  const want = versions.default[port];

  const ours = JSON.parse(fs.readFileSync(path.join(overlay, 'vcpkg.json'), 'utf8'));
  const have = { baseline: ours.version, 'port-version': ours['port-version'] ?? 0 };
  if (have.baseline !== want.baseline || have['port-version'] !== (want['port-version'] ?? 0)) {
    found.push(
      `the overlay is ${port} ${have.baseline}#${have['port-version']}, the baseline ${baseline.slice(0, 7)} ` +
        `has ${want.baseline}#${want['port-version'] ?? 0}: update the overlay (vcpkg-ports/README.md)`
    );
  }

  const extra = listOverlay(overlay).filter(f => !files.includes(f));
  for (const f of extra) found.push(`the overlay has ${f}, which vcpkg's port doesn't`);

  for (const f of files) {
    const mine = path.join(overlay, f);
    if (!fs.existsSync(mine)) {
      found.push(`the overlay has no ${f}`);
      continue;
    }
    const theirs = upstream(f);
    const local = fs.readFileSync(mine);
    if (f === 'portfile.cmake') {
      const stripped = withoutBlock(local.toString('utf8'));
      if (stripped === null)
        found.push('portfile.cmake has no "# BinEye: ..." ... "# BinEye: end" block');
      else if (stripped !== theirs.toString('utf8')) {
        found.push("portfile.cmake differs from vcpkg's outside the BinEye block");
      }
    } else if (!local.equals(theirs)) {
      found.push(`${f} differs from vcpkg's`);
    }
  }

  console.log(
    `${port} overlay: ${have.baseline}#${have['port-version']}, baseline ${baseline.slice(0, 7)} has ` +
      `${want.baseline}#${want['port-version'] ?? 0}; ${files.length} files compared`
  );
  for (const p of found) console.log(`FAIL ${port}: ${p}`);
  problems += found.length;
}
console.log(problems ? `${problems} problems` : 'ok');
process.exit(problems ? 1 : 0);
