// The pure parts of scripts/set-version.mjs: parsing a version and the values derived from it.
// Plain TypeScript without enums or other non-erasable syntax, so Node runs it directly (type
// stripping) and jest tests it.

/** A release (`2.0.0`) or a release candidate (`2.0.0-rc.1`). No other pre-release forms */
export interface Version {
  major: number;
  minor: number;
  patch: number;
  /** The N of `-rc.N`; null for a release */
  rc: number | null;
}

// No leading zeros (semver). rc.N starts at 1
const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-rc\.([1-9]\d*))?$/;

/** MSIX and VERSIONINFO store each part in 16 bits */
const MAX_PART = 65535;

export function parseVersion(text: string): Version {
  const match = VERSION_PATTERN.exec(text);
  if (!match) {
    throw new Error(`"${text}" is not a version: expected X.Y.Z or X.Y.Z-rc.N`);
  }
  const [major, minor, patch] = [match[1], match[2], match[3]].map(Number);
  if ([major, minor, patch].some(part => part > MAX_PART)) {
    throw new Error(`"${text}": each of X, Y and Z must be at most ${MAX_PART}`);
  }
  return { major, minor, patch, rc: match[4] === undefined ? null : Number(match[4]) };
}

export function formatVersion(version: Version): string {
  const numeric = numericVersion(version);
  return version.rc === null ? numeric : `${numeric}-rc.${version.rc}`;
}

/** `X.Y.Z` without the pre-release part */
export function numericVersion({ major, minor, patch }: Version): string {
  return `${major}.${minor}.${patch}`;
}

/** Semver precedence: negative when a < b, 0 when equal, positive when a > b */
export function compareVersions(a: Version, b: Version): number {
  return (
    a.major - b.major ||
    a.minor - b.minor ||
    a.patch - b.patch ||
    // A release comes after its release candidates
    (a.rc ?? Infinity) - (b.rc ?? Infinity) ||
    0
  );
}

/** The git tag that releases a version (one tag for every channel) */
export function tagFor(version: Version): string {
  return `v${formatVersion(version)}`;
}

/** What the build derives from the version: CMake, the workflows and vsce compute these themselves */
export function derivedValues(version: Version) {
  const full = formatVersion(version);
  const numeric = numericVersion(version);
  return {
    full,
    numeric,
    tag: tagFor(version),
    msix: `${numeric}.0`,
    infoPlist: numeric,
    versionInfo: `${version.major},${version.minor},${version.patch},0`,
    fileNames: [
      `BinEye-${full}-win64-installer.exe`,
      `BinEye-${full}-win64-portable.exe`,
      `BinEye-${full}-win64.msix`,
      `BinEye-${full}-macos-arm64.zip`,
      `BinEye-${full}-macos-x64.zip`,
      `BinEye-${full}-linux-x64.AppImage`,
      `bineye-${full}.vsix`,
    ],
    /** The Marketplace and Open VSX refuse semver pre-release versions: an RC isn't published */
    publishesToMarketplace: version.rc === null,
  };
}

/** One place that holds a literal copy of the version */
export interface VersionCopy {
  file: string;
  field: string;
  value: unknown;
}

/**
 * The copies of the version in a package.json or package-lock.json (lockfileVersion 2 or 3: the
 * top-level `version` and `packages[""].version`)
 */
export function versionCopies(file: string, json: Record<string, unknown>): VersionCopy[] {
  const copies: VersionCopy[] = [{ file, field: 'version', value: json.version }];
  const packages = json.packages as Record<string, { version?: unknown }> | undefined;
  if (packages?.['']) {
    copies.push({ file, field: 'packages[""].version', value: packages[''].version });
  }
  return copies;
}

/** Writes `version` into the same fields versionCopies reads; returns a new object */
export function withVersion<T extends Record<string, unknown>>(json: T, version: string): T {
  const result: Record<string, unknown> = { ...json, version };
  const packages = json.packages as Record<string, Record<string, unknown>> | undefined;
  if (packages?.['']) {
    result.packages = { ...packages, '': { ...packages[''], version } };
  }
  return result as T;
}

/** The copies that differ from `expected` */
export function mismatches(copies: VersionCopy[], expected: string): VersionCopy[] {
  return copies.filter(copy => copy.value !== expected);
}

/** Whether a changelog has a `## <version>` heading (optionally followed by a date) */
export function changelogHasVersion(changelog: string, version: string): boolean {
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^## \\[?${escaped}\\]?(?:\\s|$)`, 'm').test(changelog);
}
