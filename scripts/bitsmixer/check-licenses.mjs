#!/usr/bin/env node
// Licenses (bitsmixer-nodes.md section 6, "A rule for CI"): every vcpkg package BinEye uses, with
// what it pulls in, must have a license on the list below; and every library built from its source
// in src-shared/cpp (its SOURCE.json's license). The packages are vcpkg.json's: the desktop app's
// own and the "engine" feature's, resolved through the ports at the manifest's baseline (with the
// features asked for, and the ports' default features unless turned off), or in
// src-shared/cpp/vcpkg-ports where the port is ours. Host-only tools are skipped.
//
//   node scripts/bitsmixer/check-licenses.mjs [--vcpkg <root>]
//
// A license is an SPDX expression: "A OR B" passes when one side does, "A AND B" when both do.
// This is the one list of what may come into BinEye: scripts/third-party-notices.mjs holds the npm
// packages, the data and everything else that ships to it.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './lib/ops.mjs';
import { parseArgs } from './lib/toolchain.mjs';

/** What may be part of BinEye: each can be combined with AGPL-3.0 */
export const ALLOWED = new Set([
  'MIT',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Zlib',
  'ISC',
  'Apache-2.0',
  '0BSD',
  'BSL-1.0',
  'CC0-1.0',
  'Unicode-3.0',
  'bzip2-1.0.6',
  'libpng-2.0',
  'IJG',
  'curl',
  // Placed in the public domain by its author (the file says so): no license to name
  'LicenseRef-Public-Domain',
]);

/** For a font only: it comes along as a file of its own, and stays under its license */
export const ALLOWED_FONTS = new Set([...ALLOWED, 'OFL-1.1']);

/**
 * For a separate program that comes with a package of BinEye and isn't part of it: the AppImage's
 * runtime, the installer's stub, the snap's launcher scripts
 */
export const ALLOWED_SEPARATE = new Set([...ALLOWED, 'LGPL-2.1-only', 'GPL-3.0-only', 'CPL-1.0']);

/**
 * For what NOTICE.md's additional permission (term 4) lets BinEye be distributed with: the Visual
 * C++ runtime's DLLs beside the Windows app
 */
export const ALLOWED_BY_PERMISSION = new Set([
  ...ALLOWED,
  'LicenseRef-Microsoft-Distributable-Code',
]);

/**
 * For a compiler's runtime linked into a program, under the compiler's exception that lets the
 * program keep its own license: GCC's libstdc++ and libgcc in bineye-cli on Linux. The exception
 * itself is required where the list is used, since `allowed` passes any WITH
 */
export const ALLOWED_RUNTIME = new Set([...ALLOWED, 'GPL-3.0-or-later']);

/** Whether an SPDX expression is allowed: OR needs one side, AND both, WITH an allowed base */
export function allowed(expr, list = ALLOWED) {
  const tokens = expr.match(/\(|\)|[^\s()]+/g) ?? [];
  let i = 0;
  const primary = () => {
    if (tokens[i] === '(') {
      i++;
      const v = or();
      i++; // ')'
      return v;
    }
    const id = tokens[i++];
    if (tokens[i] === 'WITH') i += 2; // an exception only adds permissions
    return list.has(id?.replace(/\+$/, ''));
  };
  const and = () => {
    let v = primary();
    while (tokens[i] === 'AND') {
      i++;
      v = primary() && v;
    }
    return v;
  };
  const or = () => {
    let v = and();
    while (tokens[i] === 'OR') {
      i++;
      v = and() || v;
    }
    return v;
  };
  return tokens.length > 0 && or() && i === tokens.length;
}

const asDep = d => (typeof d === 'string' ? { name: d } : d);

/** A port's version as one text, with vcpkg's own revision of it: `0.19-20260627#1` */
const portVersion = p =>
  (p.version ?? p['version-semver'] ?? p['version-date'] ?? p['version-string']) +
  (p['port-version'] ? `#${p['port-version']}` : '');

/** vcpkg.json and the baseline its ports are read at */
export function vcpkgManifest() {
  const read = name => JSON.parse(fs.readFileSync(path.join(REPO, name), 'utf8'));
  return {
    manifest: read('vcpkg.json'),
    baseline: read('vcpkg-configuration.json')['default-registry'].baseline,
  };
}

/**
 * Every vcpkg package that comes with the app: `{ name, what, version, license, via }`, the
 * features with a license of their own among them
 */
export function vcpkgPackages(vcpkg) {
  const { manifest, baseline } = vcpkgManifest();
  const ports = new Map();
  function port(name) {
    if (ports.has(name)) return ports.get(name);
    // Ours before vcpkg's, as vcpkg itself takes them
    const ours = path.join(REPO, 'src-shared', 'cpp', 'vcpkg-ports', name, 'vcpkg.json');
    if (fs.existsSync(ours)) {
      const p = JSON.parse(fs.readFileSync(ours, 'utf8'));
      ports.set(name, p);
      return p;
    }
    const r = spawnSync('git', ['-C', vcpkg, 'show', `${baseline}:ports/${name}/vcpkg.json`], {
      encoding: 'utf8',
    });
    if (r.status !== 0)
      throw new Error(`port ${name} isn't at the baseline ${baseline} in ${vcpkg}`);
    const p = JSON.parse(r.stdout);
    ports.set(name, p);
    return p;
  }
  const results = [];
  const seen = new Set();
  function visit(dep, via) {
    if (dep.host) return; // a build tool, not shipped
    const p = port(dep.name);
    const features = new Set(dep.features ?? []);
    if (dep['default-features'] !== false)
      for (const f of p['default-features'] ?? []) features.add(asDep(f).name);
    const key = `${dep.name}[${[...features].sort().join(',')}]`;
    if (seen.has(key)) return;
    seen.add(key);
    const version = portVersion(p);
    results.push({ name: dep.name, what: dep.name, version, license: p.license ?? null, via });
    for (const d of p.dependencies ?? []) visit(asDep(d), dep.name);
    for (const f of features) {
      const spec = p.features?.[f];
      if (!spec) continue;
      const what = `${dep.name}[${f}]`;
      if (spec.license) results.push({ name: dep.name, what, version, license: spec.license, via });
      for (const d of spec.dependencies ?? []) visit(asDep(d), what);
    }
  }
  for (const d of manifest.dependencies) visit(asDep(d), 'the desktop app');
  for (const [feature, { dependencies }] of Object.entries(manifest.features))
    for (const d of dependencies) visit(asDep(d), `feature ${feature}`);
  return results;
}

/** Libraries built from their source in src-shared/cpp (libarchive's readers), by SOURCE.json */
export function sourceLibraries() {
  const results = [];
  for (const e of fs.readdirSync(path.join(REPO, 'src-shared', 'cpp'), { withFileTypes: true })) {
    const file = path.join(REPO, 'src-shared', 'cpp', e.name, 'SOURCE.json');
    if (!e.isDirectory() || !fs.existsSync(file)) continue;
    const src = JSON.parse(fs.readFileSync(file, 'utf8'));
    results.push({
      name: src.library,
      what: `${src.library} ${src.version}`,
      version: src.version,
      license: src.license ?? null,
      via: `src-shared/cpp/${e.name}, built from its source`,
    });
  }
  return results;
}

function main() {
  const vcpkg = parseArgs().vcpkg ?? process.env.VCPKG_ROOT;
  if (!vcpkg) {
    console.error('usage: check-licenses.mjs --vcpkg <root> (or VCPKG_ROOT)');
    process.exit(2);
  }
  const results = [...vcpkgPackages(vcpkg), ...sourceLibraries()];
  let failures = 0;
  for (const r of results) {
    const ok = r.license !== null && allowed(r.license);
    if (!ok) failures++;
    console.log(
      `${ok ? 'ok     ' : 'REFUSED'} ${r.what}: ${r.license ?? 'no license in the port'} (via ${r.via})`
    );
  }
  const { baseline } = vcpkgManifest();
  console.log(`${results.length} packages checked at ${baseline.slice(0, 7)}, ${failures} refused`);
  process.exit(failures ? 1 : 0);
}

if (import.meta.main) main();
