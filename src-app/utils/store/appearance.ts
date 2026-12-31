/**
 * *Appearance*, light or dark (docs/en/architecture/SETTINGS.md, "Appearance"): what the user chose,
 * kept as a plain string by the settings layer, under the key that the theme's library reads at its
 * start. In VS Code it's VS Code's own theme and nothing is kept. `ui/first-paint.js` reads the same
 * before the app runs, and on the desktop the host does, before there's a page: a change of what is
 * stored or of its meaning goes into all three (`first-paint.test.ts`, `StoredAppearance.h`).
 */
import { isVSCode } from '@utils/system';
import { settingsHost, type SettingsHost } from './settings';
import { useSnapshot } from './shown-value';

export const APPEARANCE_KEY = 'joy-mode';
export const APPEARANCES = ['system', 'light', 'dark'] as const;
export type Appearance = (typeof APPEARANCES)[number];

const isAppearance = (text: string | null): text is Appearance =>
  APPEARANCES.some(one => one === text);

/** The mode of VS Code's theme, which it writes as the body's class and keeps in step */
function vscodeMode(): Appearance {
  const { classList } = document.body;
  const light = ['vscode-light', 'vscode-high-contrast-light'];
  return light.some(name => classList.contains(name)) ? 'light' : 'dark';
}

/**
 * What is stored. Nothing yet is a first start, which follows the system; but a storage file that has
 * other values is of a BinEye that had only the dark look, which stays. (On the web that one has
 * written `dark` itself.)
 */
function stored(host: Pick<SettingsHost, 'readText'>): Appearance {
  const text = host.readText(APPEARANCE_KEY);
  if (isAppearance(text)) return text;
  const kept = Object.keys(window.bineye?.storage ?? {});
  return text === null && kept.length > 0 ? 'dark' : 'system';
}

const listeners = new Set<() => void>();
let current: Appearance | null = null;

function show(next: Appearance) {
  if (next === current) return;
  current = next;
  for (const changed of [...listeners]) changed();
}

function start(): Appearance {
  if (isVSCode) {
    new MutationObserver(() => show(vscodeMode())).observe(document.body, {
      attributeFilter: ['class'],
    });
    return vscodeMode();
  }
  try {
    settingsHost.watch(APPEARANCE_KEY, () => show(stored(settingsHost)));
    return stored(settingsHost);
  } catch {
    // The storage can't be read: a visit that keeps nothing
    return 'system';
  }
}

/** What is chosen now */
export function appearance(): Appearance {
  return (current ??= start());
}

function keep(next: Appearance) {
  if (isVSCode) return;
  try {
    settingsHost.writeText(APPEARANCE_KEY, next);
  } catch {
    // A preference: a full storage loses it at the next start
  }
}

export function setAppearance(next: Appearance) {
  keep(next);
  show(next);
}

/**
 * Before the first render. A first start's choice is written at once, as the next start would take
 * the other values for an older BinEye's. The theme's library reads `localStorage`, which on the
 * desktop starts empty each time
 */
export function startAppearance() {
  const now = appearance();
  keep(now);
  try {
    localStorage.setItem(APPEARANCE_KEY, now);
  } catch {
    // The library has its default then, and is told the choice as it mounts
  }
}

function onAppearance(changed: () => void): () => void {
  listeners.add(changed);
  return () => listeners.delete(changed);
}

export function useAppearance(): Appearance {
  return useSnapshot(onAppearance, appearance, () => 'dark');
}
