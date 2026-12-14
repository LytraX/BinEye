// The versions of vcpkg's ports at a commit of this repository, for the version check: a library's
// version is its op's too. A port's version is its overlay's (src-shared/cpp/vcpkg-ports/), else an
// override's (vcpkg.json's `overrides`), else the baseline's (vcpkg-configuration.json).
//
// A baseline is a commit of vcpkg's repository. A clone made for a build has the current one only,
// so the one before a move is fetched by itself, into a temporary folder.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { textsAt } from './changes.mjs';
import { REPO } from './ops.mjs';

/** Our copies of ports, with patches of their own, which vcpkg takes before the baseline's */
export const OVERLAY_PORTS = 'src-shared/cpp/vcpkg-ports/';
const CONFIG = 'vcpkg-configuration.json';
const MANIFEST = 'vcpkg.json';

/** A port's version as one text, "1.5.7#0", from a manifest's or an override's fields */
export function versionText(fields) {
  const version =
    fields.version ??
    fields['version-semver'] ??
    fields['version-date'] ??
    fields['version-string'];
  return String(version).includes('#') ? version : `${version}#${fields['port-version'] ?? 0}`;
}

/**
 * What says the ports' versions, at `ref` (null: in the tree): { baseline, repository, overrides,
 * overlays }, the last two by port
 */
export function vcpkgPins(ref, repo = REPO) {
  const dir = path.join(repo, OVERLAY_PORTS);
  const overlaid = fs.existsSync(dir)
    ? fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory())
    : [];
  const manifestOf = new Map(overlaid.map(e => [e.name, `${OVERLAY_PORTS}${e.name}/vcpkg.json`]));
  const files = [CONFIG, MANIFEST, ...manifestOf.values()];
  const now = f =>
    fs.existsSync(path.join(repo, f)) ? fs.readFileSync(path.join(repo, f), 'utf8') : null;
  const texts = ref ? textsAt(ref, files, repo) : new Map(files.map(f => [f, now(f)]));
  const json = f => JSON.parse(texts.get(f) ?? '{}');
  const registry = json(CONFIG)['default-registry'] ?? {};
  return {
    baseline: registry.baseline,
    repository: registry.repository,
    overrides: Object.fromEntries(
      (json(MANIFEST).overrides ?? []).map(o => [o.name, versionText(o)])
    ),
    overlays: Object.fromEntries(
      [...manifestOf]
        .filter(([, f]) => texts.get(f))
        .map(([port, f]) => [port, versionText(json(f))])
    ),
  };
}

/** Git with a limit on its time, and without a question for a password that nobody answers */
function boundedGit(args) {
  return spawnSync(
    'git',
    ['-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=60', ...args],
    {
      encoding: 'utf8',
      maxBuffer: 64 << 20,
      timeout: 180_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    }
  );
}

/**
 * The versions of the baseline `pins` names, by port: from the clone at `clone` when it has that
 * commit, else fetched from the registry's repository, the commit and the one file that's read
 */
export function baselineVersions({ baseline, repository }, clone) {
  const show = dir => boundedGit(['-C', dir, 'show', `${baseline}:versions/baseline.json`]);
  if (clone) {
    const here = show(clone);
    if (here.status === 0) return JSON.parse(here.stdout).default;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-vcpkg-'));
  try {
    for (const run of [
      () => boundedGit(['init', '--quiet', '--bare', dir]),
      () => boundedGit(['-C', dir, 'remote', 'add', 'origin', repository]),
      () =>
        boundedGit([
          '-C',
          dir,
          'fetch',
          '--quiet',
          '--depth',
          '1',
          '--filter=tree:0',
          'origin',
          baseline,
        ]),
      () => show(dir),
    ]) {
      const r = run();
      if (r.status !== 0)
        throw new Error(
          `vcpkg's baseline ${baseline} isn't in ${clone ? `the clone ${clone}` : 'a clone (--vcpkg or VCPKG_ROOT)'}, and fetching it from ${repository} failed: ${(r.error?.message ?? r.stderr).trim()}`
        );
      if (r.stdout) return JSON.parse(r.stdout).default;
    }
    throw new Error(`vcpkg's baseline ${baseline} has no versions/baseline.json`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

/**
 * A reader of a port's change between two pins: [its version before, its version now], or null when
 * it's the same. A baseline is read once, and only when a port needs it
 */
export function portChanges(clone) {
  const baselines = new Map();
  const versionOf = (pins, port) => {
    const own = pins.overlays[port] ?? pins.overrides[port];
    if (own) return own;
    if (!baselines.has(pins.baseline)) baselines.set(pins.baseline, baselineVersions(pins, clone));
    const at = baselines.get(pins.baseline)[port];
    return at ? `${at.baseline}#${at['port-version'] ?? 0}` : 'none';
  };
  return (before, now, port) => {
    const fromBaseline = pins => !pins.overlays[port] && !pins.overrides[port];
    if (before.baseline === now.baseline && fromBaseline(before) && fromBaseline(now)) return null;
    const versions = [versionOf(before, port), versionOf(now, port)];
    return versions[0] === versions[1] ? null : versions;
  };
}
