import '@i18n';
import '@fontsource/inter';
import ReactDOM from 'react-dom/client';
import { isCppBackend, isLinux, isPWA, isVSCode } from '@utils/system';
import { AppErrorBoundary } from '@ui/app-error-boundary';
import { forgetLeftFocus } from '@ui/forget-left-focus';
import { startEmpty } from '@features/index-controller/start-empty';
import { startVscodeHost } from '@services/vscode/host';
import { registerServiceWorker } from '@services/service-worker';
import { keepWasmAfterStart } from '@/bitsmixer/engine/wasm-background';
import { installDialogFolders } from '@utils/dialog-folders';
import { askPersistentStorage } from '@utils/store/persistent-storage';
import { localStorageStorage } from '@utils/store/host-storage';
import { markLoad } from '@utils/load-marks';
import { trackStartBytes } from '@ui/start-loader/start-bytes';
import { staticPageIn, takeOverStaticPage } from '@features/help/static-start';
import { startToolNow } from '@features/index-controller/start-route';
import { loadBitsMixer } from '@features/tools/bitsmixer-route';
import { startColours } from '@ui/app-colours';
import { App } from './app';

// The main bundle is evaluated (LOADING.md)
markLoad('main');
// The web: the start's loader counts BitsMixer's files against their sizes from the build
if (!isCppBackend) trackStartBytes();
// A start that goes to BitsMixer: its chunk loads while React renders the shell, and
// evaluated it fetches its engine's .wasm. The route's lazy import is the same module
if (startToolNow() === 'bitsmixer') {
  // A failure is the route's to show, when it loads it
  loadBitsMixer().catch(() => undefined);
}

startColours();

// The open and save dialogs start where the last file was opened and saved
installDialogFolders();

// The installed app: the browser asked, once ever, to keep the settings and documents under
// storage pressure; a browser tab never asks. What it keeps shows only in Settings.
if (!isCppBackend && !isVSCode) {
  void askPersistentStorage({ installed: isPWA === true, record: localStorageStorage });
}

if (isVSCode) forgetLeftFocus(window);

// For the styles that are only for WebKitGTK (styles/mixins/_webkitgtk.scss)
if (isLinux) document.documentElement.setAttribute('data-webkitgtk', '');

// In VS Code: listen for the extension's messages and say ready (after the stores have loaded)
startVscodeHost();

const render = () =>
  ReactDOM.createRoot(root).render(
    // In VS Code the file is the source, not the session: Reload only
    <AppErrorBoundary onStartEmpty={isVSCode ? undefined : startEmpty}>
      <App />
    </AppErrorBoundary>
  );

// eslint-disable-next-line @typescript-eslint/no-non-null-assertion
const root = document.getElementById('root')!;
const page = staticPageIn(root);
if (page === null) render();
else {
  takeOverStaticPage(root, page).then(render, (error: unknown) => {
    // The page stays as the server sent it: its text and its links work without the app
    console.error('the documentation', error);
  });
}

// On the web host: the offline worker, and the "new version" notice after a deploy
registerServiceWorker();
// The web: BitsMixer's engine kept in the background once the start is over, so every tool works
// offline once BinEye has been opened online (never the desktop or VS Code)
keepWasmAfterStart();
