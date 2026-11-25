import '@fontsource/inter';
import ReactDOM from 'react-dom/client';
import { isVSCode } from '@utils/system';
import { AppErrorBoundary } from '@ui/app-error-boundary';
import { startEmptyAfterCrash } from '@/words/stores/persistence';
import { startVscodeHost } from '@services/vscode/host';
import { registerServiceWorker } from '@services/service-worker';
import { installDialogFolders } from '@utils/dialog-folders';
import { App } from './app';

// The open and save dialogs start where the last file was opened and saved (task 141 fix 1)
installDialogFolders();

// In VS Code: listen for the extension's messages and say ready (after the stores have loaded)
startVscodeHost();

// eslint-disable-next-line @typescript-eslint/no-non-null-assertion
ReactDOM.createRoot(document.getElementById('root')!).render(
  // In VS Code the file is the source, not the session: Reload only
  <AppErrorBoundary onStartEmpty={isVSCode ? undefined : startEmptyAfterCrash}>
    <App />
  </AppErrorBoundary>
);

// On the web host: the offline worker, and the "new version" notice after a deploy
registerServiceWorker();
