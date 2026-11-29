/** @jest-environment node */
import { isLibraryProbe, isVscodeMode } from './probe-mode';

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

  test('an environment variable decides nothing', () => {
    process.env.VITE_BM_LIBRARY_PROBE = '1';
    try {
      expect(isLibraryProbe('production')).toBe(false);
    } finally {
      delete process.env.VITE_BM_LIBRARY_PROBE;
    }
  });
});
