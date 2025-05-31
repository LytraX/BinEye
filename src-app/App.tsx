import { BrowserRouter, Routes, Route, Navigate } from 'react-router';
import CssBaseline from '@mui/joy/CssBaseline';
import { CssVarsProvider } from '@mui/joy/styles';
import { AppLayout } from '@ui';
import { AnimationLayout } from '@ui/animation-layout';
import { Bits } from '@features/tools';
import { Settings } from '@features/settings';

export function App() {
  return (
    <CssVarsProvider defaultMode="dark">
      <CssBaseline />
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
    </CssVarsProvider>
  );
}
