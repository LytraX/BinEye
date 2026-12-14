import { useEffect } from 'react';
import { BrowserRouter, MemoryRouter } from 'react-router';
import { SnackbarProvider } from 'notistack';
import CssBaseline from '@mui/joy/CssBaseline';
import { CssVarsProvider, extendTheme } from '@mui/joy/styles';
import { DialogSystem } from '@shared/ui/dialog-system';
import { useAppKeyboardShortcuts } from '@ui/use-menu-shortcuts';
import { EditPopper } from '@ui/edit-popper';
import { AppWindows } from '@ui/window-portal/app-windows';
import { MenuTheme } from '@ui/menu';
import { showSessionRestoreNotice } from '@/words/stores/session-storage';
import { VscodeNavigation } from '@services/vscode/vscode-navigation';
import { HostOpenFile } from '@services/host-open-file';
import { isVSCode } from '@utils/system';
import { markLoad } from '@utils/load-marks';
import { StartLoaderHost } from '@ui/start-loader/start-loader-host';
import { layers } from '@ui/layers';
import { valuePopoverListbox } from '@ui/popover/value-popover-select';
import { StartQuestions } from '@features/start-questions/start-questions';
import { updates } from '@features/updates';
import { AppRoutes } from './app-routes';
import '@i18n';
import '@styles/snackbar.scss';

// A VS Code webview's URL is its own index.html (with a query), which no route matches: the app
// keeps its location in memory there
const Router = isVSCode ? MemoryRouter : BrowserRouter;
const theme = extendTheme({
  zIndex: { modal: layers.modal, snackbar: layers.snackbar, tooltip: layers.tooltip },
  components: {
    JoySelect: { defaultProps: { slotProps: { listbox: { modifiers: [valuePopoverListbox] } } } },
  },
});

export function App() {
  useAppKeyboardShortcuts();

  // The session is read when the stores load, before the snackbar exists
  useEffect(showSessionRestoreNotice, []);
  useEffect(() => markLoad('react-commit'), []);
  useEffect(() => updates?.start(), []);

  return (
    <CssVarsProvider defaultMode="dark" theme={theme}>
      <CssBaseline />
      <MenuTheme />
      <SnackbarProvider
        dense
        classes={{ containerRoot: 'app-snackbar-layer' }}
        maxSnack={3}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        autoHideDuration={5000}
      />
      <Router basename="/">
        <AppRoutes />
        {isVSCode ? <VscodeNavigation /> : <HostOpenFile />}
        {/* The start's loader: index.html's first stage, taken over in the same place */}
        <StartLoaderHost />
        <AppWindows />
      </Router>
      <EditPopper />
      <DialogSystem />
      <StartQuestions />
    </CssVarsProvider>
  );
}
