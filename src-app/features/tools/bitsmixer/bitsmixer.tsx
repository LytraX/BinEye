/**
 * BitsMixer (docs/en/architecture/bitsmixer/UI.md): mounts the surface (features/surface/), the
 * document's toolbar over the picker and the sheet. The route loads this module on its own (a
 * chunk Words never loads); its first mount starts the runtime, which starts the engine at the
 * first thing it needs from it, and the document (DOCUMENT.md), which opens the session's sheet
 * again.
 */
import { useEffect } from 'react';
import { NodeCanvasEngineProvider } from '@features/node-canvas/engine/engine-context';
import { registerOpTexts } from '@/bitsmixer/engine/ops';
import { runtime } from '@/bitsmixer/engine/runtime';
import { documents } from '@/bitsmixer/features/document/document';
import { listenForOpenRequests } from '@/bitsmixer/features/document/open';
import { Surface } from '@/bitsmixer/features/surface';
import { installE2eHandle } from './e2e-handle';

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
      <Surface />
    </NodeCanvasEngineProvider>
  );
}

export default BitsMixer;
