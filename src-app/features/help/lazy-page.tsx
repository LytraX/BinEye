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

export function lazyPage(load: () => Promise<{ default: ComponentType }>): ComponentType {
  const View = lazy(() =>
    load().catch((error: unknown) => {
      console.error('a help page', error);
      throw new LoadError('a help page did not load');
    })
  );
  return function LazyPage() {
    return (
      <LoadBoundary>
        <View />
      </LoadBoundary>
    );
  };
}
