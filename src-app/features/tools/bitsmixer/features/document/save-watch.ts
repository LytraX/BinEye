/** A document's save that takes long: how far it is, in the toolbar, with its Cancel. */
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { SaveStopped } from './document-errors';
import { SHOW_PROGRESS_MS } from './document-limits';

export interface DocSaveWatch {
  signal: AbortSignal;
  progress: (done: number, total: number) => void;
  cancel: () => void;
}

/** `begun`: its time counts from now on, else from `begin` */
export function watchSave(begun = true): DocSaveWatch & { begin: () => void } {
  const stop = new AbortController();
  const cancel = () => stop.abort(new SaveStopped());
  let start = begun ? performance.now() : Infinity;
  return {
    begin: () => void (start = performance.now()),
    signal: stop.signal,
    cancel,
    progress(done, total) {
      if (performance.now() - start < SHOW_PROGRESS_MS) return;
      useDocStore.getState().set({ progress: { done, total, cancel } });
    },
  };
}

/** The part of a save's progress that its step `n` of `of` is, each as long as the others */
export const stepOf = (watch: DocSaveWatch, n: number, of: number): DocSaveWatch => ({
  ...watch,
  progress: (done, total) => watch.progress(Math.round((total * n + done) / of), total),
});
