/**
 * The VS Code view state codec (vscode-view/): reading and writing `bineye.vscode.view`, and the
 * view part of a 1.5.4 webview state (expected: the view of its session v2 fixture).
 * Spec: docs/en/architecture/formats/VSCODE_VIEW.md.
 */
import { parseLegacySession } from './session';
import {
  parseVscodeView,
  serializeVscodeView,
  VscodeViewV1,
  vscodeViewFromSession,
} from './vscode-view';
import { expectedVscodeView154, readFixtureJson } from './test-utils';

const view: VscodeViewV1 = {
  activeSheetId: 'b',
  sheets: {
    a: {
      focusedBlock: { type: 'integer', bits: 8, index: 3 },
      scroll: { blocks: { 'integer:8': 12, 'integer:16': null }, vertical: 0 },
      flags: ['scroll-lock-horizontal'],
    },
  },
};

const stored = (value: unknown) => JSON.stringify(value);

describe('VS Code view state', () => {
  it('the view part of the 1.5.4 webview state is the view of its session v2', () => {
    const legacy = parseLegacySession(
      readFixtureJson<Record<string, string>>('1.5.4/vscode-state.json')['bits-sheets-storage']
    );
    if (!legacy.success) throw new Error('legacy fixture did not load');

    expect(JSON.parse(serializeVscodeView(vscodeViewFromSession(legacy.session)))).toEqual(
      expectedVscodeView154()
    );
  });

  it('reads the 1.5.4 view and writes it back', () => {
    const expected = expectedVscodeView154();
    const result = parseVscodeView(stored(expected));
    if (!result.success) throw new Error('view did not load');
    expect(JSON.parse(serializeVscodeView(result.view))).toEqual(expected);
  });

  it('round trips, as plain JSON without indentation', () => {
    const text = serializeVscodeView(view);
    expect(text).not.toContain('\n');
    expect(parseVscodeView(text)).toEqual({ success: true, view });
  });

  it('refuses what is not a view value', () => {
    const value = JSON.parse(serializeVscodeView(view)) as Record<string, unknown>;
    expect(parseVscodeView('{')).toEqual({ success: false, error: { code: 'invalidJson' } });
    for (const broken of [
      null,
      { ...value, format: 'bineye.session' },
      { ...value, version: '1' },
      { ...value, version: 0 },
      { ...value, view: { sheets: {} } },
      { ...value, view: { activeSheetId: null, sheets: { a: { focusedBlock: null } } } },
    ]) {
      expect(parseVscodeView(stored(broken))).toEqual({
        success: false,
        error: { code: 'invalidStructure' },
      });
    }
  });

  it('a newer version is refused as newer', () => {
    const value = JSON.parse(serializeVscodeView(view)) as Record<string, unknown>;
    expect(parseVscodeView(stored({ ...value, version: 2 }))).toEqual({
      success: false,
      error: { code: 'newerVersion', version: 2 },
    });
  });
});
