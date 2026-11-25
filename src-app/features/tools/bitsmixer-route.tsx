/**
 * BitsMixer's route (task 148): its chunk of its own, as before (Words never loads it, nor its
 * engine: task 111), loaded early when the start goes there (main.tsx), and shown as soon as it's
 * there. Not React.lazy: a lazy component suspends once even when its module is loaded, and React
 * 19 holds a Suspense boundary's content until its fallback has been shown 300 ms, which put 300
 * ms into every BitsMixer start whose chunk came early (docs/en/architecture/LOADING.md).
 */
import { useEffect, useState, type ComponentType } from 'react';

type BitsMixerComponent = ComponentType;

let loaded: BitsMixerComponent | null = null;
let loading: Promise<BitsMixerComponent> | null = null;

/** Loads BitsMixer's chunk once; the same promise for every caller */
export function loadBitsMixer(): Promise<BitsMixerComponent> {
  loading ??= import('@features/tools/bitsmixer/bitsmixer').then(
    m => (loaded = m.default),
    error => {
      // The next visit tries again
      loading = null;
      throw error;
    }
  );
  return loading;
}

export function BitsMixerRoute() {
  const [Tool, setTool] = useState<BitsMixerComponent | null>(() => loaded);
  useEffect(() => {
    if (Tool) return;
    let live = true;
    loadBitsMixer().then(
      c => live && setTool(() => c),
      (error: unknown) =>
        // The error boundary shows a chunk that didn't load, as it did for the lazy route
        live &&
        setTool(() => {
          throw error;
        })
    );
    return () => {
      live = false;
    };
  }, [Tool]);
  return Tool ? <Tool /> : null;
}
