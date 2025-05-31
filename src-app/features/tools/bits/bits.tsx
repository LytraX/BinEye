import { useBitsHandler } from './use-bits-handler';
import { BitNumGroup } from './bitnnum-group';
import { ToolSurface } from '@ui/tool-surface';
import styles from './bits.module.css';

export function Bits() {
  const {
    blocksCount128,
    blocksCount64,
    blocksCount32,
    blocksCount16,
    blocksCount8,
  } = useBitsHandler();

  return (
    <ToolSurface className={styles.bitsVars}>
      {/* <BitNumGroup bits={128} blocksCount={blocksCount128} /> */}
      <BitNumGroup bits={64} blocksCount={blocksCount64} />
      <BitNumGroup bits={32} blocksCount={blocksCount32} />
      <BitNumGroup bits={16} blocksCount={blocksCount16} />
      <BitNumGroup bits={8} blocksCount={blocksCount8} />
    </ToolSurface>
  );
}
