/**
 * BitsMixer (docs/en/architecture/bitsmixer/UI.md): mounts the surface (features/surface/), the
 * document's toolbar over the picker and the sheet. The route loads this module on its own (a
 * chunk Words never loads); its first mount starts the runtime, which starts the engine at the
 * first thing it needs from it, and the document (DOCUMENT.md), which opens the session's sheet
 * again. The chain library is read once the document holds a chain, and again at each of its
 * changes (stores/library-store.ts), so every instance's mark follows it.
 */
import { useEffect, useState } from 'react';
import { NodeCanvasEngineProvider } from '@features/node-canvas/engine/engine-context';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { runtime } from '@/bitsmixer/engine/runtime';
import { prefetchEngine } from '@/bitsmixer/engine/engine-client';
import { documents } from '@/bitsmixer/features/document/document';
import { useHistoryControls } from '@/bitsmixer/features/document/history-controls';
import { listenForOpenRequests } from '@/bitsmixer/features/document/open';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { newDocumentWaits } from './open-request';
import { Surface } from '@/bitsmixer/features/surface/surface';
import { markLoad } from '@utils/load-marks';
import { useTranslation } from 'react-i18next';
import { StartLoader } from '@ui/start-loader/start-loader';
import { useStartStore } from '@ui/start-loader/start-status';
import { getLibrary } from '@/bitsmixer/features/library';
import { watchLibrary } from '@/bitsmixer/stores/library-store';
import { installE2eHandle } from './e2e-handle';

markLoad('bm-chunk');
// The engine's .wasm comes while React renders the tool
prefetchEngine();
registerOpTexts();
markLoad('bm-ops');
installE2eHandle();

/** Nothing shows for a moment this short */
const LOADER_DELAY_MS = 300;

export function BitsMixer() {
  const { t } = useTranslation();
  // The app's own loader says it, in the same place
  const failed = useStartStore(s => s.failure !== null);
  useHistoryControls();
  const [waits, setWaits] = useState(newDocumentWaits);
  // Back here before a closed document has gone: it isn't shown again
  const closing = useDocStore(s => s.closing);
  useEffect(() => {
    runtime.start();
    documents.start();
    // The picker lists the library's chains: it's read as the tool starts, and at each change
    const stopLibrary = watchLibrary(getLibrary());
    void listenForOpenRequests().then(() => setWaits(false));
    return stopLibrary;
  }, []);
  return (
    <NodeCanvasEngineProvider>
      {/* Laid out, so its sheet is ready when it shows */}
      <div style={{ display: 'contents', visibility: waits || closing ? 'hidden' : undefined }}>
        <Surface />
      </div>
      {(waits || closing) && !failed && (
        <StartLoader
          text={t(waits ? 'ui.start.engine' : 'ui.start.loading')}
          progress={null}
          delayMs={LOADER_DELAY_MS}
        />
      )}
    </NodeCanvasEngineProvider>
  );
}

export default BitsMixer;
