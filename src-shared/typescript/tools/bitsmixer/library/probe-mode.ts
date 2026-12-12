/**
 * The chain library's debug handle (`window.__bmLibrary`, the app's e2e-handle.ts) is compiled in
 * only for its proofs: a Vite mode of its own, never an environment variable, so a production
 * build (`vite build`, `--mode vscode`) can't carry it whatever a `.env` file says.
 *
 * - `library-probe`: the web app with the handle;
 * - `vscode-library-probe`: the VS Code extension's app with the handle (a VS Code build otherwise).
 *
 * Vite's config defines `__BM_LIBRARY_PROBE__` from `isLibraryProbe(mode)`; the dev server has the
 * handle anyway (`import.meta.env.DEV`).
 */
export const LIBRARY_PROBE_MODES = ['library-probe', 'vscode-library-probe'] as const;

export function isLibraryProbe(mode: string): boolean {
  return (LIBRARY_PROBE_MODES as readonly string[]).includes(mode);
}

/**
 * The built-in chains' test fixtures (`src-shared/ops-fixtures/chains`) are bundled only in their
 * own mode, never by an environment variable: Vite's config defines `__BM_BUILTIN_FIXTURES__` from
 * `isBuiltInFixtures(mode)`
 */
export const BUILTIN_FIXTURES_MODE = 'builtin-fixtures';

export function isBuiltInFixtures(mode: string): boolean {
  return mode === BUILTIN_FIXTURES_MODE;
}

/** A VS Code build: the extension's own mode, or its probe */
export function isVscodeMode(mode: string): boolean {
  return mode === 'vscode' || mode === 'vscode-library-probe';
}
