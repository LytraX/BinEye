/**
 * The tools kept alive (app-layout.tsx): the app's own routes and layout, with stand-ins
 * for the tools. A tool visited stays mounted, hidden while another page shows; a tool never
 * visited isn't mounted and BitsMixer's chunk isn't asked for; a hidden tool's effects are off
 * (its listeners gone) and come back when it shows; the canvas's viewport survives a switch; a
 * move between settings sections keeps the page mounted, a move from a tool mounts it anew.
 */
import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createElement, useEffect, useState } from 'react';
import { MemoryRouter, useNavigate } from 'react-router';
import {
  NodeCanvasEngineProvider,
  useNodeCanvasEngine,
} from '@features/node-canvas/engine/engine-context';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import { AppRoutes } from '../app-routes';
import { pageOfPath } from './app-layout';
import { useDrawnTool } from './drawn-tool';

/** What the stand-ins did: mounts, effects on and off, keys they heard */
const mockLog: string[] = [];
const mockChunk = { loads: 0 };
const mockEngines: Record<string, NodeCanvasEngine> = {};

function MockCanvas({ name }: { name: string }) {
  const engine = useNodeCanvasEngine();
  mockEngines[name] = engine;
  return null;
}

/** A tool: its own state, a window listener in an effect, a canvas engine */
function MockTool({ name }: { name: string }) {
  const [clicks, setClicks] = useState(0);
  useState(() => mockLog.push(`${name} mounted`));
  useEffect(() => {
    mockLog.push(`${name} on`);
    const onKey = (e: KeyboardEvent) => mockLog.push(`${name} key ${e.key}`);
    window.addEventListener('keydown', onKey);
    return () => {
      mockLog.push(`${name} off`);
      window.removeEventListener('keydown', onKey);
    };
  }, [name]);
  return (
    <NodeCanvasEngineProvider>
      <MockCanvas name={name} />
      <button onClick={() => setClicks(c => c + 1)}>
        {name} {clicks}
      </button>
    </NodeCanvasEngineProvider>
  );
}

jest.mock('@features/tools', () => ({
  Words: () => createElement(MockTool, { name: 'words' }),
}));
// BitsMixer's chunk: counted when the route asks for it
jest.mock('@features/tools/bitsmixer/bitsmixer', () => {
  mockChunk.loads++;
  return { __esModule: true, default: () => createElement(MockTool, { name: 'bitsmixer' }) };
});
jest.mock('@features/settings', () => ({ Settings: () => <p>the settings</p> }));
// The sidebar's icons are Vite's `?react` SVG components, which Jest has no transform for
jest.mock('@assets/appicon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/wordsicon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/bitsmixericon.svg?react', () => () => null, { virtual: true });

let go: (path: string) => void = () => undefined;
function Navigator() {
  const navigate = useNavigate();
  go = path => void navigate(path);
  return null;
}

async function show(path: string) {
  await act(async () => {
    go(path);
    await Promise.resolve();
  });
  // BitsMixer's route loads its chunk in an effect, then shows it
  await act(async () => {
    await new Promise(r => setTimeout(r, 0));
  });
}

function renderApp(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Navigator />
      <AppRoutes />
    </MemoryRouter>
  );
}

beforeEach(() => {
  mockLog.length = 0;
  localStorage.clear();
});

// First: BitsMixer's chunk is loaded once per test file (the route keeps it)
it('a tool never visited is not mounted, and BitsMixer’s chunk is not asked for', async () => {
  renderApp('/tools/words');
  await show('/settings');
  await show('/tools/words');
  expect(screen.getByText('words 0')).toBeVisible();
  expect(screen.queryByText(/^bitsmixer/)).not.toBeInTheDocument();
  expect(mockChunk.loads).toBe(0);
  expect(mockLog.filter(l => l.startsWith('bitsmixer'))).toEqual([]);
});

it('a tool visited stays mounted, hidden while another page shows, with its state', async () => {
  renderApp('/tools/words');
  fireEvent.click(screen.getByText('words 0'));
  fireEvent.click(screen.getByText('words 1'));

  await show('/tools/bitsmixer');
  expect(mockChunk.loads).toBe(1);
  expect(screen.getByText('bitsmixer 0')).toBeVisible();
  // Words is still there, hidden, as it was
  expect(screen.getByText('words 2')).not.toBeVisible();

  await show('/settings');
  expect(screen.getByText('the settings')).toBeVisible();
  expect(screen.getByText('words 2')).not.toBeVisible();
  expect(screen.getByText('bitsmixer 0')).not.toBeVisible();

  await show('/tools/words');
  expect(screen.getByText('words 2')).toBeVisible();
  expect(screen.queryByText('the settings')).not.toBeInTheDocument();
  // Each tool was mounted once
  expect(mockLog.filter(l => l.endsWith('mounted'))).toEqual([
    'words mounted',
    'bitsmixer mounted',
  ]);
});

it('a hidden tool’s effects are off, and come back when it shows', async () => {
  renderApp('/tools/words');
  await show('/tools/bitsmixer');
  mockLog.length = 0;

  fireEvent.keyDown(window, { key: 'a' });
  expect(mockLog).toEqual(['bitsmixer key a']);

  await show('/tools/words');
  expect(mockLog).toContain('bitsmixer off');
  expect(mockLog).toContain('words on');
  mockLog.length = 0;
  fireEvent.keyDown(window, { key: 'b' });
  expect(mockLog).toEqual(['words key b']);

  await show('/settings');
  mockLog.length = 0;
  fireEvent.keyDown(window, { key: 'c' });
  // Neither tool hears a key while hidden
  expect(mockLog).toEqual([]);
});

it('the canvas’s viewport survives a switch', async () => {
  renderApp('/tools/bitsmixer');
  await show('/tools/bitsmixer');
  const engine = mockEngines.bitsmixer;
  act(() => engine.setViewport({ x: -420, y: 130, zoom: 1.5 }));

  await show('/tools/words');
  await show('/settings');
  await show('/tools/bitsmixer');
  // The same canvas engine, with the pan and zoom it had
  expect(mockEngines.bitsmixer).toBe(engine);
  expect(engine.getViewport()).toEqual({ x: -420, y: 130, zoom: 1.5 });
});

it('keeps the settings mounted from section to section, and mounts them anew from a tool', async () => {
  expect([pageOfPath('/settings/words'), pageOfPath('/settings'), pageOfPath('/')]).toEqual([
    'settings',
    'settings',
    '',
  ]);
  renderApp('/tools/words');
  await show('/settings/words');
  const first = screen.getByText('the settings');
  await show('/settings/bitsmixer');
  // The same element: no remount, so no fade-in
  expect(screen.getByText('the settings')).toBe(first);
  await show('/tools/words');
  await show('/settings');
  // From a tool: a new page, which fades in
  expect(screen.getByText('the settings')).not.toBe(first);
});

it('draws a tool under the page shown while an agent’s picture needs it, then hides it', async () => {
  renderApp('/settings');
  const draw = (tool: 'words' | null) => act(() => useDrawnTool.setState({ tool }));
  draw('words');
  const words = screen.getByText('words 0');
  expect(words).toBeVisible();
  expect(words.closest('[aria-hidden="true"]')).not.toBeNull();
  expect(screen.getByText('the settings')).toBeVisible();
  draw(null);
  expect(words).not.toBeVisible();
  // The user's own visit shows the same one, not a new one
  await show('/tools/words');
  expect(screen.getByText('words 0')).toBe(words);
  expect(words.closest('[aria-hidden="true"]')).toBeNull();
  // Shown already: nothing about it changes
  draw('words');
  expect(words.closest('[aria-hidden="true"]')).toBeNull();
  draw(null);
  expect(mockLog.filter(line => line.endsWith('mounted'))).toEqual(['words mounted']);
});

it('text selected in a page is selected no more in the tool behind it', async () => {
  renderApp('/tools/words');
  await show('/settings');
  const selection = window.getSelection() as Selection;
  selection.selectAllChildren(document.body);
  expect(selection.isCollapsed).toBe(false);
  await show('/tools/words');
  expect(selection.rangeCount).toBe(0);
});
