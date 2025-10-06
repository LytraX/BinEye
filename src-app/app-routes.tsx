import { Routes, Route, Navigate } from 'react-router';
import { AppLayout } from '@ui/app-layout';
import { AnimationLayout } from '@ui/animation-layout';
import { Bits } from '@features/tools';
import { Settings } from '@features/settings';
import { About } from '@features/about';

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<AppLayout />}>
        <Route index element={<Navigate to="/tools/words" replace />} />
        <Route
          path="/tools/words"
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
        <Route
          path="/about"
          element={
            <AnimationLayout>
              <About />
            </AnimationLayout>
          }
        />
      </Route>
    </Routes>
  );
}
