#!/usr/bin/env node
// BitsMixer's vcpkg overlay ports (src-shared/cpp/vcpkg-ports: the trimmed OpenSSL and libcurl, and
// zstd without its legacy decoders; README.md there) against vcpkg's own ports at the
// baseline of vcpkg-configuration.json. For each port folder there, fails when:
// - the overlay's version or port-version isn't the baseline's (a baseline bump must update the
//   overlay: see the README). So the version-bump check, which reads the baseline, sees the
//   library's version;
// - a file of vcpkg's port is missing from the overlay or differs, apart from portfile.cmake, and
//   from vcpkg.json where MANIFESTS below says what we change in it;
// - the overlay has a file vcpkg's port doesn't;
// - portfile.cmake differs from vcpkg's anywhere but its one block, from a "# BinEye: <why>" line
//   to "# BinEye: end".
// A port of our own (OWN below: ZXing-C++ and libwebp's decoder, which vcpkg has at the baseline under
// other names, as an older version and with all of the library) has nothing to be compared with. It fails when vcpkg has a port of its name
// after all, when its portfile names no SHA-512 of its source, or when a patch and the portfile
// don't name each other.
//
//   node scripts/bitsmixer/check-vcpkg-overlays.mjs [--vcpkg <root>] [--overlay <dir>]
//        [--libarchive-tarball <libarchive's release .tar.gz>]
//
// --overlay checks one port folder (default: every folder in src-shared/cpp/vcpkg-ports). vcpkg's
// ports are read from the vcpkg clone's git at the baseline commit (git show), so the clone must
// have that commit (CI's setup-vcpkg checks it out; a local clone at any later commit has it).
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import zlib from 'node:zlib';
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

/** Ports that aren't vcpkg's, by our name: the name of vcpkg's nearest one */
const OWN = { 'libwebp-trimmed': 'libwebp', 'zxing-cpp': 'nu-book-zxing-cpp' };

function checkOwn(overlay, port) {
  const found = [];
  const read = name => fs.readFileSync(path.join(overlay, name), 'utf8');
  const portfile = read('portfile.cmake');
  if (git('ls-tree', '--name-only', baseline, `ports/${port}`).toString().trim())
    found.push(`vcpkg has a port ${port} now: is ours still needed? (vcpkg-ports/README.md)`);
  if (!/SHA512\s+[0-9a-f]{128}/.test(portfile))
    found.push('portfile.cmake names no SHA-512 of the source');
  const patches = listOverlay(overlay).filter(f => /\.(patch|diff)$/.test(f));
  const named = [...portfile.matchAll(/^\s+(\S+\.(?:patch|diff))$/gm)].map(m => m[1]);
  for (const f of patches.filter(f => !named.includes(f)))
    found.push(`portfile.cmake doesn't use ${f}`);
  for (const f of named.filter(f => !patches.includes(f))) found.push(`there is no ${f}`);
  console.log(
    `${port}: our own port, ${JSON.parse(read('vcpkg.json')).version}; vcpkg's ${OWN[port]} at ` +
      `${baseline.slice(0, 7)} is ${versions.default[OWN[port]]?.baseline}`
  );
  return found;
}

/** What we change in a port's vcpkg.json, done to vcpkg's own */
const MANIFESTS = {
  // A feature of ours, so that only who asks for it gets another library
  openssl(port) {
    port.features.tls = {
      description: "BinEye: TLS, for the app's requests on macOS and Linux",
    };
  },
  // Turned off in the portfile: without this it's built for nobody
  curl(port) {
    port.dependencies = port.dependencies.filter(d => d !== 'zlib');
  },
};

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
  if (port in OWN) {
    const own = checkOwn(overlay, port);
    for (const p of own) console.log(`FAIL ${port}: ${p}`);
    problems += own.length;
    continue;
  }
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
    } else if (f === 'vcpkg.json' && MANIFESTS[port]) {
      const changed = JSON.parse(theirs.toString('utf8'));
      MANIFESTS[port](changed);
      if (!isDeepStrictEqual(ours, changed))
        found.push("vcpkg.json differs from vcpkg's in more than what MANIFESTS says");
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

// ---- libarchive's readers, built from their source (src-shared/cpp/libarchive) ----------------
// Not an overlay: vcpkg's libarchive port can't be cut down to them (its README.md says why), so
// its files are kept in upstream/, as libarchive's release ships them. Held to SOURCE.json: its
// version and tarball are vcpkg's port's at the baseline (a baseline that moves libarchive fails
// here until the files follow), and each file is the SHA-256 there. With --libarchive-tarball
// <the release's .tar.gz>, each file is also compared with the tarball's own, byte for byte.
{
  const dir = path.join(REPO, 'src-shared', 'cpp', 'libarchive');
  const src = JSON.parse(fs.readFileSync(path.join(dir, 'SOURCE.json'), 'utf8'));
  const found = [];
  const port = git('show', `${baseline}:ports/${src.vcpkgPort}/vcpkg.json`).toString();
  const portfile = git('show', `${baseline}:ports/${src.vcpkgPort}/portfile.cmake`).toString();
  const portVersion = JSON.parse(port).version;
  const portSha = /SHA512\s+([0-9a-f]{128})/.exec(portfile)?.[1];
  if (portVersion !== src.version)
    found.push(
      `SOURCE.json is ${src.version}, the baseline's port ${portVersion}: update upstream/`
    );
  if (portSha !== src.sha512) found.push("SOURCE.json's tarball SHA-512 isn't the baseline port's");
  const upstream = path.join(dir, 'upstream');
  const have = listOverlay(upstream).sort();
  const want = Object.keys(src.files).sort();
  for (const f of have.filter(f => !want.includes(f)))
    found.push(`upstream/${f} isn't in SOURCE.json`);
  for (const f of want.filter(f => !have.includes(f))) found.push(`upstream/${f} is missing`);
  for (const f of want.filter(f => have.includes(f))) {
    const sha = crypto
      .createHash('sha256')
      .update(fs.readFileSync(path.join(upstream, f)))
      .digest('hex');
    if (sha !== src.files[f]) found.push(`upstream/${f} isn't the file SOURCE.json names`);
  }
  let compared = 0;
  if (a['libarchive-tarball']) {
    const tgz = fs.readFileSync(a['libarchive-tarball']);
    if (crypto.createHash('sha512').update(tgz).digest('hex') !== src.sha512)
      found.push("the tarball isn't the release SOURCE.json names (its SHA-512)");
    // ustar's members: a 512-byte header (the name at 0, its prefix at 345, the size in octal at
    // 124), the data padded to 512; GitHub's tarballs put each under libarchive-<version>/
    const tar = zlib.gunzipSync(tgz);
    const members = new Map();
    let longName = null;
    for (let p = 0; p + 512 <= tar.length; ) {
      const h = tar.subarray(p, p + 512);
      if (h.every(b => b === 0)) break;
      const field = (o, n) =>
        h
          .subarray(o, o + n)
          .toString('latin1')
          .replace(/\0.*$/s, '');
      const size = parseInt(field(124, 12).trim() || '0', 8);
      const type = String.fromCharCode(h[156]);
      const data = tar.subarray(p + 512, p + 512 + size);
      let name = longName ?? [field(345, 155), field(0, 100)].filter(Boolean).join('/');
      longName = null;
      if (type === 'L') longName = data.toString('latin1').replace(/\0.*$/s, '');
      else if (type === '0' || type === '\0') members.set(name.split('/').slice(1).join('/'), data);
      p += 512 + Math.ceil(size / 512) * 512;
    }
    for (const f of want) {
      const theirs = members.get(f);
      if (!theirs) found.push(`the tarball has no ${f}`);
      else if (!theirs.equals(fs.readFileSync(path.join(upstream, f))))
        found.push(`upstream/${f} differs from the tarball's`);
      else compared++;
    }
  }
  console.log(
    `libarchive ${src.version} (source, src-shared/cpp/libarchive): the baseline's port is ` +
      `${portVersion}; ${want.length} files held to SOURCE.json` +
      (a['libarchive-tarball'] ? `, ${compared} equal to the tarball's` : '')
  );
  for (const p of found) console.log(`FAIL libarchive: ${p}`);
  problems += found.length;
}
console.log(problems ? `${problems} problems` : 'ok');
process.exit(problems ? 1 : 0);
