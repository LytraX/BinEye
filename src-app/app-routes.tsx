import { Routes, Route } from 'react-router';
import { AppLayout } from '@ui/app-layout';
import { AnimationLayout } from '@ui/animation-layout';
import { Words } from '@features/tools';
import { Settings } from '@features/settings';
import { Welcome } from '@features/welcome';

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<AppLayout />}>
        <Route
          index
          element={
            <AnimationLayout>
              <Welcome />
            </AnimationLayout>
          }
        />
        <Route
          path="/tools/words"
          element={
            <AnimationLayout>
              <Words />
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
  );
}
