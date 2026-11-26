#!/usr/bin/env node
// Licenses (bitsmixer-nodes.md section 6, "A rule for CI"): every vcpkg package the engine uses,
// with what it pulls in, must have a license on the allowlist; and every library built from its
// source in src-shared/cpp (task 147: its SOURCE.json's license). The packages are the "engine"
// feature of vcpkg.json, resolved through the ports at the manifest's baseline (with the features
// asked for, and the ports' default features unless turned off). Host-only tools are skipped.
//
//   node scripts/bitsmixer/check-licenses.mjs [--vcpkg <root>] [--feature engine]
//
// A license is an SPDX expression: "A OR B" passes when one side does, "A AND B" when both do.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './lib/ops.mjs';
import { parseArgs } from './lib/toolchain.mjs';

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
]);

/** Whether an SPDX expression is allowed: OR needs one side, AND both, WITH an allowed base */
export function allowed(expr) {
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
    return ALLOWED.has(id?.replace(/\+$/, ''));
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

const a = parseArgs();
const vcpkg = a.vcpkg ?? process.env.VCPKG_ROOT;
const feature = a.feature ?? 'engine';
if (!vcpkg) {
  console.error('usage: check-licenses.mjs --vcpkg <root> (or VCPKG_ROOT)');
  process.exit(2);
}
const manifest = JSON.parse(fs.readFileSync(path.join(REPO, 'vcpkg.json'), 'utf8'));
const config = JSON.parse(fs.readFileSync(path.join(REPO, 'vcpkg-configuration.json'), 'utf8'));
const baseline = config['default-registry'].baseline;

const ports = new Map();
function port(name) {
  if (ports.has(name)) return ports.get(name);
  const r = spawnSync('git', ['-C', vcpkg, 'show', `${baseline}:ports/${name}/vcpkg.json`], {
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(`port ${name} isn't at the baseline ${baseline} in ${vcpkg}`);
  const p = JSON.parse(r.stdout);
  ports.set(name, p);
  return p;
}

const asDep = d => (typeof d === 'string' ? { name: d } : d);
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
  results.push({ name: dep.name, what: dep.name, license: p.license ?? null, via });
  for (const d of p.dependencies ?? []) visit(asDep(d), dep.name);
  for (const f of features) {
    const spec = p.features?.[f];
    if (!spec) continue;
    if (spec.license)
      results.push({ name: dep.name, what: `${dep.name}[${f}]`, license: spec.license, via });
    for (const d of spec.dependencies ?? []) visit(asDep(d), `${dep.name}[${f}]`);
  }
}

const roots = manifest.features?.[feature]?.dependencies;
if (!roots) {
  console.error(`vcpkg.json has no feature "${feature}"`);
  process.exit(2);
}
for (const d of roots) visit(asDep(d), `feature ${feature}`);
// Libraries built from their source in src-shared/cpp (task 147: libarchive's readers), each with
// its SOURCE.json: its license as an SPDX expression, the same allowlist
for (const e of fs.readdirSync(path.join(REPO, 'src-shared', 'cpp'), { withFileTypes: true })) {
  const file = path.join(REPO, 'src-shared', 'cpp', e.name, 'SOURCE.json');
  if (!e.isDirectory() || !fs.existsSync(file)) continue;
  const src = JSON.parse(fs.readFileSync(file, 'utf8'));
  results.push({
    name: src.library,
    what: `${src.library} ${src.version}`,
    license: src.license ?? null,
    via: `src-shared/cpp/${e.name}, built from its source`,
  });
}

let failures = 0;
for (const r of results) {
  const ok = r.license !== null && allowed(r.license);
  if (!ok) failures++;
  console.log(
    `${ok ? 'ok     ' : 'REFUSED'} ${r.what}: ${r.license ?? 'no license in the port'} (via ${r.via})`
  );
}
console.log(`${results.length} packages checked at ${baseline.slice(0, 7)}, ${failures} refused`);
process.exit(failures ? 1 : 0);
