import { Routes, Route } from 'react-router';
import { AnimationLayout } from '@ui/animation-layout';
import { AppLayout } from '@ui/app-layout';
import { IndexController } from '@features/index-controller';
import { Settings } from '@features/settings';
import { Words } from '@features/tools';

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<AppLayout />}>
        <Route
          index
          element={
            <AnimationLayout>
              <IndexController />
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
