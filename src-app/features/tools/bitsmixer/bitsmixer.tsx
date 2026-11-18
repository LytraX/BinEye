/**
 * BitsMixer (docs/en/architecture/bitsmixer/UI.md): the picker beside one sheet, in memory. The
 * route loads this module on its own (a chunk Words never loads); its first mount starts the
 * runtime, which starts the engine at the first thing it needs from it.
 */
import { useEffect } from 'react';
import { NodeCanvasEngineProvider } from '@features/node-canvas/engine/engine-context';
import { registerOpTexts } from './engine/ops';
import { runtime } from './engine/runtime';
import { Picker } from './picker/picker';
import { BitsMixerSheet } from './sheet/bitsmixer-sheet';
import { installE2eHandle } from './e2e-handle';
import styles from './bitsmixer.module.scss';

registerOpTexts();
installE2eHandle();

export function BitsMixer() {
  useEffect(() => runtime.start(), []);
  return (
    <NodeCanvasEngineProvider>
      <div className={styles.root}>
        <Picker />
        <BitsMixerSheet />
      </div>
    </NodeCanvasEngineProvider>
  );
}

export default BitsMixer;
