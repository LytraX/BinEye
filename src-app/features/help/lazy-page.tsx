/**
 * React's `lazy` for the help's chunks: one that doesn't load shows `LoadFailed` in its place. An
 * error of the component itself goes on to the app's own error page.
 */
import { Component, lazy, type ComponentType, type ReactNode } from 'react';
import { LoadFailed } from './load-failed';

class LoadError extends Error {}

class LoadBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (!(error instanceof LoadError)) throw error;
    return <LoadFailed />;
  }
}

/** A page that loads when it's first shown, or before that by `ready`: then it's there at once */
export type LazyPage = ComponentType & { ready: () => Promise<void> };

export function lazyPage(load: () => Promise<{ default: ComponentType }>): LazyPage {
  let loaded: ComponentType | null = null;
  const View = lazy(() =>
    load().catch((error: unknown) => {
      console.error('a help page', error);
      throw new LoadError('a help page did not load');
    })
  );
  function Page() {
    const Shown = loaded ?? View;
    return (
      <LoadBoundary>
        <Shown />
      </LoadBoundary>
    );
  }
  // Before the page is first shown: another component in its place would begin it anew
  const ready = async () => {
    loaded = (await load()).default;
  };
  return Object.assign(Page, { ready });
}
