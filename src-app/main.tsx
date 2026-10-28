import '@fontsource/inter';
import ReactDOM from 'react-dom/client';
import { isVSCode } from '@utils/system';
import { AppErrorBoundary } from '@ui/app-error-boundary';
import { startEmptyAfterCrash } from '@/words/stores/persistence';
import { App } from './app';

// eslint-disable-next-line @typescript-eslint/no-non-null-assertion
ReactDOM.createRoot(document.getElementById('root')!).render(
  // In VS Code the file is the source, not the session: Reload only
  <AppErrorBoundary onStartEmpty={isVSCode ? undefined : startEmptyAfterCrash}>
    <App />
  </AppErrorBoundary>
);
