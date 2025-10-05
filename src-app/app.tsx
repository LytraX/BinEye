import { BrowserRouter, Routes, Route, Navigate } from 'react-router';
import { SnackbarProvider } from 'notistack';
import CssBaseline from '@mui/joy/CssBaseline';
import { CssVarsProvider } from '@mui/joy/styles';
import { AppLayout } from '@ui/app-layout';
import { AnimationLayout } from '@ui/animation-layout';
import { EditPopper } from '@ui/edit-popper';
import { Bits } from '@features/tools';
import { Settings } from '@features/settings';
import '@styles/snackbar.scss';

export function App() {
  return (
    <CssVarsProvider defaultMode="dark">
      <CssBaseline />
      <SnackbarProvider
        dense
        maxSnack={3}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        autoHideDuration={5000}
      />
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<AppLayout />}>
            <Route index element={<Navigate to="/tools/bits" replace />} />
            <Route
              path="/tools/bits"
              element={
                <AnimationLayout>
                  <Bits />
                </AnimationLayout>
              }
            />
            <Route
              path="/settings"
              element={
                <AnimationLayout>
                  <Settings />
                </AnimationLayout>
              }
            />
          </Route>
        </Routes>
      </BrowserRouter>
      <EditPopper />
    </CssVarsProvider>
  );
}
