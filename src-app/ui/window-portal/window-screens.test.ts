import { askScreens, forgetScreens, knownScreens, readScreensIfAllowed } from './window-screens';

const SCREEN = { availLeft: -1280, availTop: 0, availWidth: 1280, availHeight: 984 };
const WORK = { x: -1280, y: 0, width: 1280, height: 984 };

/** A browser's window as far as the screens go */
function browser(getScreenDetails: (() => Promise<unknown>) | undefined, state = 'prompt') {
  return {
    ...(getScreenDetails ? { getScreenDetails } : {}),
    navigator: { permissions: { query: () => Promise.resolve({ state }) } },
  } as unknown as Window;
}

beforeEach(forgetScreens);

it('asks once, and knows every screen from then on', async () => {
  const ask = jest.fn(() => Promise.resolve({ screens: [SCREEN] }));
  const win = browser(ask);
  expect(knownScreens()).toBeNull();
  expect(await askScreens(win)).toEqual([WORK]);
  expect(knownScreens()).toEqual([WORK]);
  await askScreens(win);
  expect(ask).toHaveBeenCalledTimes(1);
});

it('never asks again in a session once it was refused', async () => {
  const ask = jest.fn(() => Promise.reject(new Error('NotAllowedError')));
  const win = browser(ask);
  expect(await askScreens(win)).toBeNull();
  expect(await askScreens(win)).toBeNull();
  expect(ask).toHaveBeenCalledTimes(1);
});

it('knows no other screen in a browser without the question', async () => {
  expect(await askScreens(browser(undefined))).toBeNull();
});

it('reads the screens ahead only when they were allowed before', async () => {
  const ask = jest.fn(() => Promise.resolve({ screens: [SCREEN] }));
  await readScreensIfAllowed(browser(ask, 'prompt'));
  expect(ask).not.toHaveBeenCalled();
  await readScreensIfAllowed(browser(ask, 'granted'));
  expect(knownScreens()).toEqual([WORK]);
});
