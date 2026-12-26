/** @jest-environment node */
// The lint rule that keeps the sidebar's code off the global window (eslint.config.mjs, "The
// sidebar can be drawn into another window"). ESLint and its flat config are ES modules that Jest
// doesn't load: the cases run in a Node child, through ESLint's API, over text given as the named
// files.
import path from 'node:path';
import { spawnNode } from '../../../scripts/jest/child-node';

const REPO = path.resolve(__dirname, '..', '..', '..');
const RULES = ['no-restricted-properties', 'no-restricted-globals', 'no-restricted-syntax'];

/** Lines as the sidebar's code had them before it followed its owner window */
const OLD_LINES = [
  "window.addEventListener('mousemove', move);",
  "window.removeEventListener('mouseup', up, true);",
  "document.addEventListener('mousemove', handleMouseMove);",
  "document.removeEventListener('mouseup', handleMouseUp);",
  'const now = document.activeElement;',
  'const body = document.body;',
  'const style = getComputedStyle(el);',
  'const style2 = window.getComputedStyle(el);',
  "const narrow = matchMedia('(max-width: 600px)');",
  'const ro = new ResizeObserver(() => undefined);',
  'const io = new IntersectionObserver(() => undefined);',
  'const mo = new MutationObserver(() => undefined);',
  'const html = el instanceof HTMLElement;',
  'const anyElement = target instanceof Element;',
  'const anyNode = target instanceof Node;',
  'const anyFile = given instanceof File;',
];
const OLD_CODE = [
  'export function old(el: HTMLElement, target: EventTarget, given: unknown, move: () => void, up: () => void,',
  '  handleMouseMove: () => void, handleMouseUp: () => void) {',
  ...OLD_LINES.map(line => `  ${line}`),
  '  return [now, body, style, style2, narrow, ro, io, mo, html, anyElement, anyNode, anyFile];',
  '}',
  '',
].join('\n');
const FIRST_OLD_LINE = 3;

const MEANT = [
  'export function meant() {',
  "  // eslint-disable-next-line no-restricted-properties -- the canvas's, on the main page",
  "  window.addEventListener('resize', () => undefined);",
  '}',
  '',
].join('\n');

interface Finding {
  ruleId: string | null;
  line: number;
}

/** Lints each text as the file named, in one child; gives each file's findings of the rule */
function lint(cases: { file: string; text: string }[]): Finding[][] {
  const script = `
    const { ESLint } = require('eslint');
    (async () => {
      const eslint = new ESLint({ cwd: process.cwd() });
      const cases = JSON.parse(process.argv[1]);
      const out = [];
      for (const c of cases) {
        const [r] = await eslint.lintText(c.text, { filePath: c.file });
        out.push(r ? r.messages.map(m => ({ ruleId: m.ruleId, line: m.line })) : []);
      }
      process.stdout.write(JSON.stringify(out));
    })().catch(e => { console.error(e); process.exit(1); });
  `;
  const r = spawnNode(['-e', script, JSON.stringify(cases)], {
    cwd: REPO,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`eslint child failed: ${r.stderr || r.error?.message}`);
  const all = JSON.parse(r.stdout) as Finding[][];
  return all.map(found => found.filter(f => f.ruleId !== null && RULES.includes(f.ruleId)));
}

it('fails on the old code, in the files the sidebar reaches, and lets a use that is meant pass', () => {
  const [menu, view, outside, test, meant, ...more] = lint([
    { file: 'src-app/ui/menu/use-menu-trigger.ts', text: OLD_CODE },
    { file: 'src-app/features/tools/bitsmixer/features/hex/hex-view.tsx', text: OLD_CODE },
    { file: 'src-app/ui/app-layout.tsx', text: OLD_CODE },
    { file: 'src-app/ui/menu/context-menu.test.tsx', text: OLD_CODE },
    { file: 'src-app/ui/flexy-scrollbar/flexy-scrollbar.tsx', text: MEANT },
    ...[
      'src-app/ui/controls/edge-frame/edge-frame.tsx',
      'src-app/features/tools/bitsmixer/stores/history.ts',
      'src-app/features/tools/bitsmixer/features/document/history-controls.ts',
      'src-app/features/tools/bitsmixer/features/sheets/bitsmixer-sheet/sheet-keys.ts',
      'src-app/features/tools/bitsmixer/features/sidebar/sidebar-window-view.tsx',
      'src-app/features/node-canvas/monitor-sidebar/sidebar-window.ts',
      'src-app/features/history/history-controls.ts',
      'src-app/features/tools/words/features/calculator/monitor-sidebar/monitor-view.tsx',
      'src-app/features/tools/words/ui/monitors/led-monitor/led-monitor.tsx',
      'src-app/features/tools/words/ui/num-converter-picker/converter-picker.tsx',
      'src-app/ui/controls/bits-mapper/bits-mapper.tsx',
      'src-app/features/tools/bitsmixer/features/input-editor/hex-editor.tsx',
      'src-app/features/tools/bitsmixer/features/sheets/bitsmixer-sheet/drop-files.ts',
    ].map(file => ({ file, text: OLD_CODE })),
  ]);
  const oldLines = OLD_LINES.map((_, i) => FIRST_OLD_LINE + i);
  // Every old line is refused, in the sidebar's ui and in its views
  expect([...new Set(menu?.map(f => f.line))].sort((a, b) => a - b)).toEqual(oldLines);
  expect([...new Set(view?.map(f => f.line))].sort((a, b) => a - b)).toEqual(oldLines);
  // The keys and the history its fields share with the sheet, and its window's own code
  expect(more).toHaveLength(13);
  for (const found of more)
    expect([...new Set(found.map(f => f.line))].sort((a, b) => a - b)).toEqual(oldLines);
  // Outside the sidebar's reach, and in tests, the rule says nothing
  expect(outside).toEqual([]);
  expect(test).toEqual([]);
  expect(meant).toEqual([]);
}, 180000);
