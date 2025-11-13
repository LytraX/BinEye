import { BrowserRouter } from 'react-router';
import { SnackbarProvider } from 'notistack';
import CssBaseline from '@mui/joy/CssBaseline';
import { CssVarsProvider } from '@mui/joy/styles';
import { DialogSystem } from '@shared/ui/dialog-system';
import { useAppKeyboardShortcuts } from '@ui/use-menu-shortcuts';
import { EditPopper } from '@ui/edit-popper';
import { MenuTheme } from '@ui/menu';
import { AppRoutes } from './app-routes';
import '@i18n';
import '@styles/snackbar.scss';

export function App() {
  useAppKeyboardShortcuts();

  return (
    <CssVarsProvider defaultMode="dark">
      <CssBaseline />
      <MenuTheme />
      <SnackbarProvider
        dense
        maxSnack={3}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        autoHideDuration={5000}
      />
      <BrowserRouter basename="/">
        <AppRoutes />
      </BrowserRouter>
      <EditPopper />
      <DialogSystem />
    </CssVarsProvider>
  );
}
