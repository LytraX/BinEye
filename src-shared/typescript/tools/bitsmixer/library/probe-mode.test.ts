/** @jest-environment node */
import { isBuiltInFixtures, isLibraryProbe, isVscodeMode } from './probe-mode';

describe("the chain library's debug handle is a probe build's only", () => {
  test.each(['production', 'development', 'vscode', 'test', ''])('mode %p: no handle', mode => {
    expect(isLibraryProbe(mode)).toBe(false);
  });

  test('the probe modes have it; the VS Code one is a VS Code build', () => {
    expect(isLibraryProbe('library-probe')).toBe(true);
    expect(isLibraryProbe('vscode-library-probe')).toBe(true);
    expect(isVscodeMode('vscode-library-probe')).toBe(true);
    expect(isVscodeMode('vscode')).toBe(true);
    expect(isVscodeMode('library-probe')).toBe(false);
  });

  test('the fixtures are only the fixtures mode’s', () => {
    expect(isBuiltInFixtures('builtin-fixtures')).toBe(true);
    for (const mode of ['production', 'development', 'vscode', 'library-probe'])
      expect(isBuiltInFixtures(mode)).toBe(false);
    process.env.VITE_BM_BUILTIN_FIXTURES = '1';
    try {
      expect(isBuiltInFixtures('production')).toBe(false);
    } finally {
      delete process.env.VITE_BM_BUILTIN_FIXTURES;
    }
  });

  test('an environment variable decides nothing', () => {
    process.env.VITE_BM_LIBRARY_PROBE = '1';
    try {
      expect(isLibraryProbe('production')).toBe(false);
    } finally {
      delete process.env.VITE_BM_LIBRARY_PROBE;
    }
  });
});
