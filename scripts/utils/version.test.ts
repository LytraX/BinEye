import {
  changelogHasVersion,
  compareVersions,
  derivedValues,
  formatVersion,
  mismatches,
  parseVersion,
  tagFor,
  versionCopies,
  withVersion,
} from './version';

describe('parseVersion', () => {
  it.each([
    ['1.5.4', { major: 1, minor: 5, patch: 4, rc: null }],
    ['2.0.0', { major: 2, minor: 0, patch: 0, rc: null }],
    ['2.0.0-rc.1', { major: 2, minor: 0, patch: 0, rc: 1 }],
    ['10.20.30-rc.12', { major: 10, minor: 20, patch: 30, rc: 12 }],
    ['65535.0.0', { major: 65535, minor: 0, patch: 0, rc: null }],
  ])('reads %s', (text, expected) => {
    expect(parseVersion(text)).toEqual(expected);
    expect(formatVersion(parseVersion(text))).toBe(text);
  });

  it.each([
    '',
    '2',
    '2.0',
    'v2.0.0',
    '2.0.0.0',
    '02.0.0',
    '2.00.0',
    '2.0.0-rc',
    '2.0.0-rc.0',
    '2.0.0-rc.01',
    '2.0.0-beta.1',
    '2.0.0-alpha',
    '2.0.0-RC.1',
    '2.0.0+build.5',
    ' 2.0.0',
    '2.0.0\n',
  ])('refuses %j', text => {
    expect(() => parseVersion(text)).toThrow('expected X.Y.Z or X.Y.Z-rc.N');
  });

  it('refuses parts that MSIX and VERSIONINFO cannot hold', () => {
    expect(() => parseVersion('2.65536.0')).toThrow('at most 65535');
  });
});

describe('compareVersions', () => {
  const sorted = [
    '1.5.4',
    '2.0.0-rc.1',
    '2.0.0-rc.2',
    '2.0.0-rc.10',
    '2.0.0',
    '2.0.1',
    '2.1.0',
    '10.0.0',
  ];

  it('orders releases after their release candidates, numerically', () => {
    const shuffled = [...sorted].reverse().map(parseVersion);
    expect(shuffled.sort(compareVersions).map(formatVersion)).toEqual(sorted);
  });

  it('is 0 for equal versions', () => {
    expect(compareVersions(parseVersion('2.0.0-rc.1'), parseVersion('2.0.0-rc.1'))).toBe(0);
    expect(compareVersions(parseVersion('2.0.0'), parseVersion('2.0.0'))).toBe(0);
  });
});

describe('derivedValues', () => {
  it('a release', () => {
    const derived = derivedValues(parseVersion('2.0.0'));
    expect(derived).toMatchObject({
      full: '2.0.0',
      numeric: '2.0.0',
      tag: 'v2.0.0',
      msix: '2.0.0.0',
      infoPlist: '2.0.0',
      versionInfo: '2,0,0,0',
      publishesToMarketplace: true,
    });
    expect(derived.fileNames).toContain('BinEye-2.0.0-win64-installer.exe');
    expect(derived.fileNames).toContain('bineye-2.0.0.vsix');
  });

  it('a release candidate: numeric values drop the pre-release part, names keep it', () => {
    const derived = derivedValues(parseVersion('2.0.0-rc.1'));
    expect(derived).toMatchObject({
      full: '2.0.0-rc.1',
      numeric: '2.0.0',
      tag: 'v2.0.0-rc.1',
      msix: '2.0.0.0',
      infoPlist: '2.0.0',
      versionInfo: '2,0,0,0',
      publishesToMarketplace: false,
    });
    // MSIX: four numeric parts, the last one 0 (the Store's rule)
    expect(derived.msix).toMatch(/^\d+\.\d+\.\d+\.0$/);
    expect(derived.fileNames.every(name => name.includes('-2.0.0-rc.1'))).toBe(true);
  });

  it('tagFor', () => {
    expect(tagFor(parseVersion('2.0.1'))).toBe('v2.0.1');
  });
});

describe('versionCopies and withVersion', () => {
  const lock = {
    name: 'bineye',
    version: '1.5.4',
    lockfileVersion: 3,
    packages: { '': { name: 'bineye', version: '1.5.4' }, 'node_modules/a': { version: '9.9.9' } },
  };

  it('reads both fields of a lock file, and the one of a package.json', () => {
    expect(versionCopies('package-lock.json', lock).map(copy => copy.field)).toEqual([
      'version',
      'packages[""].version',
    ]);
    expect(versionCopies('package.json', { name: 'bineye', version: '1.5.4' })).toEqual([
      { file: 'package.json', field: 'version', value: '1.5.4' },
    ]);
  });

  it('writes both fields and nothing else, keeping the key order', () => {
    const written = withVersion(lock, '2.0.0-rc.1');
    expect(written).toEqual({
      ...lock,
      version: '2.0.0-rc.1',
      packages: { ...lock.packages, '': { name: 'bineye', version: '2.0.0-rc.1' } },
    });
    expect(Object.keys(written)).toEqual(Object.keys(lock));
    expect(lock.version).toBe('1.5.4');
    expect(mismatches(versionCopies('package-lock.json', written), '2.0.0-rc.1')).toEqual([]);
  });

  it('mismatches lists the copies that differ', () => {
    const copies = versionCopies('package-lock.json', { ...lock, version: '2.0.0' });
    expect(mismatches(copies, '2.0.0')).toEqual([
      { file: 'package-lock.json', field: 'packages[""].version', value: '1.5.4' },
    ]);
  });
});

describe('changelogHasVersion', () => {
  const changelog = '# Changelog\n\n## [2.0.0] – 2026-11-30\n\n- a\n\n## 1.0.0 – 1.0.4\n';

  it('finds a heading with or without brackets and a date', () => {
    expect(changelogHasVersion(changelog, '2.0.0')).toBe(true);
    expect(changelogHasVersion('## 2.0.1\n', '2.0.1')).toBe(true);
  });

  it('needs the whole version', () => {
    expect(changelogHasVersion(changelog, '1.0.0')).toBe(true);
    expect(changelogHasVersion(changelog, '1.0.4')).toBe(false);
    expect(changelogHasVersion(changelog, '2.0')).toBe(false);
    expect(changelogHasVersion('## 2.0.0-rc.1\n', '2.0.0')).toBe(false);
  });
});
