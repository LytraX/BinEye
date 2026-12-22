/** How pages write a shortcut and a setting, and the names they refuse */
import { DOC_COMPONENTS, type DocSource } from './components';
import { keysText } from './keys';
import { settingLink } from './settings-page';
import { shortcutNamed } from './shortcuts-page';

const NAMES = { Escape: 'Esc', Drag: 'drag', Click: 'click', Wheel: 'wheel' };
const screen = {
  ui: { settings: { title: 'Settings' }, sheetExport: { scaleSetting: 'PNG export scale' } },
  tools: { words: { settings: { title: 'Words' } } },
};
const source = {
  keyNames: NAMES,
  shortcut: (id: string) => shortcutNamed(id, NAMES),
  setting: (id: string) => settingLink(id, { screen }),
} as unknown as DocSource;

const keys = (props: Record<string, string>) =>
  keysText(DOC_COMPONENTS.Keys.resolve(props, source));

it.each([
  [{ id: 'chain.collapse' }, 'Ctrl+G (Cmd+G on macOS)'],
  [{ id: 'history.redo' }, 'Ctrl+Shift+Z (Cmd+Shift+Z on macOS)'],
  [{ id: 'selection.clear' }, 'Esc'],
  [{ id: 'canvas.pan' }, 'Space+drag'],
  [{ id: 'canvas.zoom' }, 'Ctrl+wheel (Cmd+wheel on macOS)'],
  [{ keys: 'Ctrl+S' }, 'Ctrl+S (Cmd+S on macOS)'],
  // The key of that name on a Mac too
  [{ keys: 'Control+Click' }, 'Ctrl+click'],
])('%j is %s', (props, text) => {
  expect(keys(props)).toBe(text);
});

it('a setting is its name and its section', () => {
  const { resolve, text } = DOC_COMPONENTS.Setting;
  const data = resolve({ id: 'words.calculator.exportPngScale' }, source);
  expect(data.address).toBe('/settings/words');
  expect(text(data, { width: 80, run: () => '' }, [])).toEqual([
    'PNG export scale (Settings › Words)',
  ]);
});

it('an unknown name is refused', () => {
  expect(() => keys({ id: 'chain.fold' })).toThrow('there is no shortcut "chain.fold"');
  expect(() => DOC_COMPONENTS.Setting.resolve({ id: 'words.theme' }, source)).toThrow(
    'there is no setting "words.theme"'
  );
});
