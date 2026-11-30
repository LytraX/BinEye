/**
 * A chain version's checks (bitsmixer-chains.md 5.4), run when asked and never stored: while
 * they run, their result, or why they couldn't run. Asked again for another version; a version
 * that isn't shown stops its run.
 */
import { useEffect, useState } from 'react';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { checksWords, runChecks, type ChecksResult } from './chain-checks';

export type ChecksState =
  | { state: 'idle' }
  | { state: 'running' }
  | { state: 'done'; result: ChecksResult }
  | { state: 'failed'; reason: string };

/**
 * The checks of `version` (its nested versions found in `pool`), run while `run` is true and the
 * version stays the same: a new version, or `run` back to false, stops the one running
 */
export function useChainChecks(
  version: ChainDoc | null,
  pool: () => readonly ChainDoc[],
  run: boolean
): ChecksState {
  const [state, setState] = useState<ChecksState>({ state: 'idle' });
  const key = version ? `${version.id}@${version.hash}` : '';
  useEffect(() => {
    if (!run || !version) {
      setState({ state: 'idle' });
      return;
    }
    const controller = new AbortController();
    setState({ state: 'running' });
    runChecks(version, pool(), controller.signal).then(
      result => {
        if (!controller.signal.aborted) setState({ state: 'done', result });
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setState({
            state: 'failed',
            reason: error instanceof Error ? error.message : String(error),
          });
      }
    );
    return () => controller.abort();
    // The version by its key: the same version read again is the same run
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, run]);
  return state;
}

/** The checks' words: running, the count, or why they couldn't run */
export function checksLine(
  t: (key: string, values?: Record<string, unknown>) => string,
  s: ChecksState
): string {
  if (s.state === 'running') return t('tools.bitsmixer.library.update.checksRunning');
  if (s.state === 'failed')
    return t('tools.bitsmixer.library.update.checksFailedToRun', { error: s.reason });
  if (s.state === 'done') return checksWords(s.result);
  return '';
}
