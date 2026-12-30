import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { themeColor } from '@shared/theme/theme';
import { appTheme } from './app-theme';

const root = resolve(__dirname, '../..');
const script = readFileSync(resolve(__dirname, 'first-paint.js'), 'utf8');
const hostWindow = window as { bineye?: unknown; writeStorage?: unknown; matchMedia?: unknown };

const system = (dark: boolean) => {
  hostWindow.matchMedia = () => ({ matches: dark });
};

/** The mode of the page's first frame */
function painted(): string | null {
  document.documentElement.removeAttribute('data-joy-color-scheme');
  // As index.html runs it
  window.eval(script);
  return document.documentElement.getAttribute('data-joy-color-scheme');
}

/** What the app chooses from the same storage, loaded anew */
function chosen(): string {
  let found = '';
  jest.isolateModules(() => {
    const loaded: typeof import('@utils/store/appearance') =
      jest.requireActual('@utils/store/appearance');
    found = loaded.appearance();
  });
  return found;
}

afterEach(() => {
  localStorage.clear();
  delete hostWindow.bineye;
  delete hostWindow.writeStorage;
  delete hostWindow.matchMedia;
});

const cases = [
  ['nothing', null, 'system'],
  ['light', 'light', 'light'],
  ['dark', 'dark', 'dark'],
  ['the system', 'system', 'system'],
  ['a word that isn’t one', 'sepia', 'system'],
] as const;

describe.each([true, false])('on a system whose dark mode is %s', dark => {
  const mode = (choice: string) => (choice === 'system' ? (dark ? 'dark' : 'light') : choice);
  beforeEach(() => system(dark));

  it.each(cases)('paints what the app then chooses: a browser with %s', (_, text, choice) => {
    if (text) localStorage.setItem('joy-mode', text);
    expect(painted()).toBe(mode(choice));
    expect(chosen()).toBe(choice);
  });

  it.each([
    ...cases.map(([name, text, choice]) => [name, text ? { 'joy-mode': text } : {}, choice]),
    ['only an older BinEye’s values', { 'bineye.lastTool': 'words' }, 'dark'],
  ] as [string, Record<string, string>, string][])(
    'and the desktop with %s in its storage file, whatever its browser storage has',
    (_, storage, choice) => {
      localStorage.setItem('joy-mode', choice === 'light' ? 'dark' : 'light');
      hostWindow.bineye = { backend: { implementation: 'cpp' }, storage };
      hostWindow.writeStorage = () => Promise.resolve({ success: true });
      expect(painted()).toBe(mode(choice));
      expect(chosen()).toBe(choice);
    }
  );
});

it('has the ground of the app’s tools in the light mode, before the app and in both windows', () => {
  const colours = readFileSync(resolve(root, 'app.yaml'), 'utf8');
  const [, dark] = /bgcolor: '(#\w+)'/.exec(colours) ?? [];
  const [, light] = /bgcolorLight: '(#\w+)'/.exec(colours) ?? [];
  expect(light).toBe(themeColor('app.toolGround', 'light'));
  const { css } = appTheme.generateCssVars('light');
  expect(css['--joy-palette-background-body']).toBe(light);
  const sidebar = readFileSync(resolve(root, 'src-app/public/sidebar-window.html'), 'utf8');
  expect(sidebar).toContain(`body { background: ${dark}; }`);
  expect(sidebar).toContain(`body { background: ${light}; }`);
});
