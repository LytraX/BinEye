/**
 * BitsMixer (docs/en/architecture/bitsmixer/UI.md): the document's toolbar over the picker and the
 * sheet. The route loads this module on its own (a chunk Words never loads); its first mount
 * starts the runtime, which starts the engine at the first thing it needs from it, and the
 * document (DOCUMENT.md), which opens the session's sheet again.
 */
import { useEffect } from 'react';
import { NodeCanvasEngineProvider } from '@features/node-canvas/engine/engine-context';
import { registerOpTexts } from './engine/ops';
import { runtime } from './engine/runtime';
import { documents } from './document/document';
import { DocBar } from './document/doc-bar';
import { listenForOpenRequests } from './document/open';
import { Picker } from './picker/picker';
import { BitsMixerSheet } from './sheet/bitsmixer-sheet';
import { installE2eHandle } from './e2e-handle';
import styles from './bitsmixer.module.scss';

registerOpTexts();
installE2eHandle();

export function BitsMixer() {
  useEffect(() => {
    runtime.start();
    documents.start();
    return listenForOpenRequests();
  }, []);
  return (
    <NodeCanvasEngineProvider>
      <div className={styles.column}>
        <DocBar />
        <div className={styles.root}>
          <Picker />
          <BitsMixerSheet />
        </div>
      </div>
    </NodeCanvasEngineProvider>
  );
}

export default BitsMixer;
