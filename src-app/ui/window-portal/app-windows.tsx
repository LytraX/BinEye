/**
 * The app's other windows, drawn above its routes: a tool hands the content of a window it opened to
 * `showAppWindow`, and it stays drawn while the page shows something else (the settings, another
 * tool). `AppWindows` draws them inside the app's theme and router, with no element of the page
 * around them, so their events have nothing to reach there.
 */
import { Fragment, type ReactNode } from 'react';
import { create } from 'zustand';

const useWindows = create<Record<string, ReactNode>>(() => ({}));

/** Draws `content` (a `WindowPortal`) under `key` until it's replaced, or taken away by null */
export function showAppWindow(key: string, content: ReactNode): void {
  useWindows.setState({ [key]: content });
}

export function AppWindows() {
  const windows = useWindows(state => state);
  return Object.entries(windows).map(([key, content]) => <Fragment key={key}>{content}</Fragment>);
}
