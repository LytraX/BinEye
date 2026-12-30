import { useEffect, type ReactNode } from 'react';
import { BrowserRouter, MemoryRouter } from 'react-router';
import { SnackbarProvider } from 'notistack';
import CssBaseline from '@mui/joy/CssBaseline';
import { HintHost } from '@ui/controls/hint-tooltip';
import { CssVarsProvider } from '@mui/joy/styles';
import { DialogSystem } from '@shared/ui/dialog-system';
import { useAppKeyboardShortcuts } from '@ui/use-menu-shortcuts';
import { noDragSelect } from '@ui/no-drag-select';
import { noStrayDrops } from '@ui/no-stray-drops';
import { noSystemMenu } from '@ui/no-system-menu';
import { noTextSelectAll } from '@ui/no-text-select-all';
import { EditPopper } from '@ui/edit-popper';
import { AppWindows } from '@ui/window-portal/app-windows';
import { MenuTheme } from '@ui/menu';
import { showSessionRestoreNotice } from '@/words/stores/session-storage';
import { DocsPanel, docsPanelStart } from '@services/vscode/docs-panel';
import { VscodeNavigation } from '@services/vscode/vscode-navigation';
import { HostOpenFile } from '@services/host-open-file';
import { isCppBackend, isVSCode, isVSCodeDocs } from '@utils/system';
import { markLoad } from '@utils/load-marks';
import { StartLoaderHost } from '@ui/start-loader/start-loader-host';
import { appTheme } from '@ui/app-theme';
import { StartQuestions } from '@features/start-questions/start-questions';
import { SettingsMenu } from '@features/settings/settings-menu';
import { AgentNavigation } from '@features/agents/agent-navigation';
import { startAgentConnection } from '@features/agents/agent-connection';
import { askBeforeLeaving } from '@features/agents/leave-window';
import { updates } from '@features/updates';
import '@features/tools/words/open-document-source';
import '@features/tools/words/open-values';
import { AppRoutes } from './app-routes';
import '@i18n';
import '@styles/snackbar.scss';

// A VS Code webview's URL is its own index.html (with a query), which no route matches: the app
// keeps its location in memory there
function Router({ children }: { children: ReactNode }) {
  if (!isVSCode) return <BrowserRouter basename="/">{children}</BrowserRouter>;
  return (
    <MemoryRouter basename="/" initialEntries={isVSCodeDocs ? [docsPanelStart()] : undefined}>
      {children}
    </MemoryRouter>
  );
}

export function App() {
  useAppKeyboardShortcuts();
  useEffect(noTextSelectAll, []);
  useEffect(noDragSelect, []);
  useEffect(noStrayDrops, []);
  useEffect(() => (isCppBackend ? noSystemMenu() : undefined), []);

  // The session is read when the stores load, before the snackbar exists
  useEffect(showSessionRestoreNotice, []);
  useEffect(() => markLoad('react-commit'), []);
  useEffect(() => updates?.start(), []);
  useEffect(startAgentConnection, []);
  useEffect(askBeforeLeaving, []);

  return (
    <CssVarsProvider defaultMode="dark" theme={appTheme}>
      <HintHost />
      <CssBaseline />
      <MenuTheme />
      <SnackbarProvider
        dense
        classes={{ containerRoot: 'app-snackbar-layer' }}
        maxSnack={3}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        autoHideDuration={5000}
      />
      <Router>
        <AppRoutes />
        {isVSCodeDocs ? <DocsPanel /> : isVSCode ? <VscodeNavigation /> : <HostOpenFile />}
        {/* The start's loader: index.html's first stage, taken over in the same place */}
        <StartLoaderHost />
        <AppWindows />
        <AgentNavigation />
        {isCppBackend && <SettingsMenu />}
      </Router>
      <EditPopper />
      <DialogSystem />
      <StartQuestions />
    </CssVarsProvider>
  );
}
