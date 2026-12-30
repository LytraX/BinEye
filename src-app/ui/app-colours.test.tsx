/**
 * The mode that's shown follows *Appearance*, the system while that's chosen, another tab, and VS
 * Code's theme; the desktop's host and the installed app's title bar are told.
 */
import React from 'react';
import { act, render } from '@testing-library/react';

const page = window as {
  matchMedia?: unknown;
  showAppearance?: jest.Mock;
  acquireVsCodeApi?: unknown;
};
let systemChanged: (event: { matches: boolean }) => void = () => undefined;

function system(dark: boolean) {
  const media = {
    matches: dark,
    addListener: (listener: typeof systemChanged) => (systemChanged = listener),
    removeListener: () => undefined,
  };
  page.matchMedia = () => media;
}

const shown = () => document.documentElement.getAttribute('data-joy-color-scheme');

/** The app's colours as at a start, with the modules of its choice */
function start() {
  jest.resetModules();
  // The one that draws
  jest.doMock('react', () => React);
  const colours: typeof import('./app-colours') = jest.requireActual('./app-colours');
  const choice: typeof import('@utils/store/appearance') =
    jest.requireActual('@utils/store/appearance');
  colours.startColours();
  render(<colours.AppColours>{null}</colours.AppColours>);
  return choice;
}

beforeEach(() => {
  document.head.innerHTML = '<meta name="theme-color" media="not all" content="#fff">';
});
afterEach(() => {
  localStorage.clear();
  document.body.className = '';
  document.documentElement.removeAttribute('data-joy-color-scheme');
  delete page.matchMedia;
  delete page.showAppearance;
  delete page.acquireVsCodeApi;
});

/** The change, and what the observers of the page's attributes do after it */
const after = (change: () => void) =>
  act(async () => {
    change();
    await Promise.resolve();
  });

const titleBar = () => document.querySelector('meta[name="theme-color"]')?.getAttribute('media');

it('follows the system at a first start, and keeps that this is chosen', async () => {
  system(false);
  const { appearance } = start();
  expect([shown(), appearance(), localStorage.getItem('joy-mode')]).toEqual([
    'light',
    'system',
    'system',
  ]);
  await after(() => systemChanged({ matches: true }));
  expect(shown()).toBe('dark');
});

it('stays dark where BinEye had only that, whatever the system is', () => {
  system(false);
  localStorage.setItem('joy-mode', 'dark');
  start();
  expect(shown()).toBe('dark');
});

it('changes at once, tells the host, and lights the installed app’s title bar', async () => {
  system(true);
  page.showAppearance = jest.fn(() => Promise.resolve({ success: true }));
  const { setAppearance } = start();
  expect([shown(), titleBar()]).toEqual(['dark', 'not all']);
  await after(() => setAppearance('light'));
  expect([shown(), titleBar(), localStorage.getItem('joy-mode')]).toEqual([
    'light',
    'all',
    'light',
  ]);
  expect(page.showAppearance.mock.lastCall).toEqual(['light', 'light']);
});

it('takes in what another tab chose', async () => {
  system(true);
  start();
  localStorage.setItem('joy-mode', 'light');
  const change = { key: 'joy-mode', newValue: 'light', storageArea: localStorage };
  await after(() => window.dispatchEvent(new StorageEvent('storage', change)));
  expect(shown()).toBe('light');
});

it('is VS Code’s in VS Code, and follows a change of its theme', async () => {
  system(true);
  localStorage.setItem('joy-mode', 'dark');
  page.acquireVsCodeApi = () => ({
    getState: () => ({}),
    setState: () => ({}),
    postMessage: () => undefined,
  });
  document.body.className = 'vscode-light';
  start();
  expect(shown()).toBe('light');
  await after(() => (document.body.className = 'vscode-dark'));
  expect(shown()).toBe('dark');
  await after(() => (document.body.className = 'vscode-high-contrast-light vscode-high-contrast'));
  expect(shown()).toBe('light');
});
