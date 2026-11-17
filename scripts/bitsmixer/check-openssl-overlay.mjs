#!/usr/bin/env node
// The trimmed OpenSSL overlay (src-shared/cpp/engine/vcpkg-ports/openssl, README.md there) against
// vcpkg's own openssl port at the baseline of vcpkg-configuration.json. Fails when:
// - the overlay's version or port-version isn't the baseline's openssl (a baseline bump must update
//   the overlay: see the README);
// - a file of vcpkg's port is missing from the overlay or differs, apart from portfile.cmake;
// - the overlay has a file vcpkg's port doesn't;
// - portfile.cmake differs from vcpkg's anywhere but the block between "# BinEye: trimmed" and
//   "# BinEye: end".
//
//   node scripts/bitsmixer/check-openssl-overlay.mjs [--vcpkg <root>] [--overlay <dir>]
//
// vcpkg's port is read from the vcpkg clone's git at the baseline commit (git show), so the clone
// must have that commit (CI's setup-vcpkg checks it out; a local clone at any later commit has it).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './lib/ops.mjs';
import { parseArgs } from './lib/toolchain.mjs';

const a = parseArgs();
const vcpkg = a.vcpkg ?? process.env.VCPKG_ROOT;
if (!vcpkg) {
  console.error('usage: check-openssl-overlay.mjs --vcpkg <root> [--overlay <dir>]');
  process.exit(2);
}
const config = JSON.parse(fs.readFileSync(path.join(REPO, 'vcpkg-configuration.json'), 'utf8'));
const baseline = config['default-registry'].baseline;
const overlayRoot = 'src-shared/cpp/engine/vcpkg-ports';
const overlay = path.resolve(a.overlay ?? path.join(REPO, overlayRoot, 'openssl'));
const problems = [];

if (!(config['overlay-ports'] ?? []).some(p => path.posix.normalize(p) === overlayRoot)) {
  problems.push(`vcpkg-configuration.json's overlay-ports doesn't name ${overlayRoot}`);
}

function git(...args) {
  const r = spawnSync('git', ['-C', vcpkg, ...args], { maxBuffer: 64 << 20 });
  if (r.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed in ${vcpkg}: ${r.stderr.toString().trim()}`);
  }
  return r.stdout;
}

// vcpkg's port at the baseline: its files, and the version the baseline gives openssl
const files = git('ls-tree', '-r', '--name-only', baseline, 'ports/openssl')
  .toString()
  .split('\n')
  .filter(Boolean)
  .map(f => f.slice('ports/openssl/'.length));
const upstream = name => git('show', `${baseline}:ports/openssl/${name}`);
const versions = JSON.parse(git('show', `${baseline}:versions/baseline.json`).toString());
const want = versions.default.openssl;

const ours = JSON.parse(fs.readFileSync(path.join(overlay, 'vcpkg.json'), 'utf8'));
const have = { baseline: ours.version, 'port-version': ours['port-version'] ?? 0 };
if (have.baseline !== want.baseline || have['port-version'] !== want['port-version']) {
  problems.push(
    `the overlay is openssl ${have.baseline}#${have['port-version']}, the baseline ${baseline.slice(0, 7)} ` +
      `has ${want.baseline}#${want['port-version']}: update the overlay (vcpkg-ports/README.md)`
  );
}

// The block BinEye adds, removed: what's left must be vcpkg's portfile
function withoutBlock(text) {
  const lines = text.split('\n');
  const start = lines.findIndex(l => l.startsWith('# BinEye: trimmed'));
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
const extra = listOverlay(overlay).filter(f => !files.includes(f));
for (const f of extra) problems.push(`the overlay has ${f}, which vcpkg's port doesn't`);

for (const f of files) {
  const mine = path.join(overlay, f);
  if (!fs.existsSync(mine)) {
    problems.push(`the overlay has no ${f}`);
    continue;
  }
  const theirs = upstream(f);
  const local = fs.readFileSync(mine);
  if (f === 'portfile.cmake') {
    const stripped = withoutBlock(local.toString('utf8'));
    if (stripped === null)
      problems.push('portfile.cmake has no "# BinEye: trimmed" ... "# BinEye: end" block');
    else if (stripped !== theirs.toString('utf8')) {
      problems.push("portfile.cmake differs from vcpkg's outside the BinEye block");
    }
  } else if (!local.equals(theirs)) {
    problems.push(`${f} differs from vcpkg's`);
  }
}

console.log(
  `openssl overlay: ${have.baseline}#${have['port-version']}, baseline ${baseline.slice(0, 7)} has ` +
    `${want.baseline}#${want['port-version']}; ${files.length} files compared`
);
for (const p of problems) console.log(`FAIL ${p}`);
console.log(problems.length ? `${problems.length} problems` : 'ok');
process.exit(problems.length ? 1 : 0);
