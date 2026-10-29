/**
 * Test-only helpers for the format golden tests. Not imported by the app.
 */
import fs from 'node:fs';
import path from 'node:path';

export const FIXTURES_DIR = path.join(__dirname, '__fixtures__');

/** A fixture's text, by path relative to `__fixtures__/` */
export function readFixture(name: string): string {
  return fs.readFileSync(path.join(FIXTURES_DIR, name), 'utf8');
}

export function readFixtureJson<T = unknown>(name: string): T {
  return JSON.parse(readFixture(name)) as T;
}

/** Fixture file names in a `__fixtures__/` subfolder */
export function listFixtures(folder: string): string[] {
  return fs.readdirSync(path.join(FIXTURES_DIR, folder)).filter(f => !f.endsWith('.md'));
}

/**
 * The VS Code view state expected from the 1.5.4 webview state: the `activeSheetId` and `sheets`
 * of its session v2 fixture, so the view state has no fixture of its own to keep up to date.
 */
export function expectedVscodeView154() {
  const { view } = readFixtureJson<{ view: { activeSheetId: string; sheets: object } }>(
    'session-v2/1.5.4/vscode-state.session.json'
  );
  return {
    format: 'bineye.vscode.view',
    version: 1,
    view: { activeSheetId: view.activeSheetId, sheets: view.sheets },
  };
}
