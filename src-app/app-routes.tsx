import { Routes, Route } from 'react-router';
import { AnimationLayout } from '@ui/animation-layout';
import { AppLayout } from '@ui/app-layout';
import { Help } from '@features/help';
import { IndexController } from '@features/index-controller';
import { useRememberLastTool } from '@features/index-controller/last-tool';
import { Settings } from '@features/settings';
import { Words } from '@features/tools';
// BitsMixer is a chunk of its own: Words never loads it, nor its engine (task 111)
import { BitsMixerRoute } from '@features/tools/bitsmixer-route';

export function AppRoutes() {
  // The tool shown is the one a launch without a file reopens (129 fix 1)
  useRememberLastTool();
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
          path="/tools/bitsmixer"
          element={
            <AnimationLayout>
              <BitsMixerRoute />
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
        {/* The install notes (docs/en/setup/*-install.md) rendered in the app; `:page?` so a bare
            /help shows the same page with its not-found, not a blank screen */}
        <Route
          path="/help/:page?"
          element={
            <AnimationLayout>
              <Help />
            </AnimationLayout>
          }
        />
      </Route>
    </Routes>
  );
}
