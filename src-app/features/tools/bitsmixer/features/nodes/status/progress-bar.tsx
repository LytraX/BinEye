/**
 * The progress bar along a node's header (bitsmixer-nodes.md 4.5). As the status icon, it reads only its
 * own node's entries in the engine store.
 */
import { memo } from 'react';
import { inRun, useEngineStore } from '@/bitsmixer/stores/engine-store';
import { drawnFraction } from './drawn-fraction';
import styles from './status.module.scss';
import { RUNNING_DELAY_MS, useRunClock } from './use-run-clock';

/**
 * The 2 px bar along the header's bottom edge while the node runs (4.5), after 300 ms:
 * determinate when the engine reports bytes done of a known total
 */
function ProgressBarComponent({ nodeId }: { nodeId: string }) {
  const status = useEngineStore(s => s.status[nodeId]);
  const since = useEngineStore(s => s.runningSince[nodeId]);
  const now = useRunClock(since);
  const running = since !== undefined && inRun(useEngineStore.getState(), nodeId, now);
  if (!running || !status || since === undefined || now - since < RUNNING_DELAY_MS) return null;
  const fraction = drawnFraction(status.done ?? 0, status.total ?? 0);
  return (
    <span className={styles.bar} data-export="skip" aria-hidden>
      {fraction === null ? (
        <span className={styles.barIndeterminate} />
      ) : (
        <span className={styles.barFill} style={{ width: `${fraction * 100}%` }} />
      )}
    </span>
  );
}

export const ProgressBar = memo(ProgressBarComponent);
