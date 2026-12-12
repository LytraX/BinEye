import type { ComponentType } from 'react';
import { Routes, Route } from 'react-router';
import { TOOL_ROUTES, TOOLS, type Tool } from '@shared/domain/tools';
import { AnimationLayout } from '@ui/animation-layout';
import { AppLayout } from '@ui/app-layout';
import { Help } from '@features/help';
import { IndexController } from '@features/index-controller';
import { useRememberLastTool } from '@features/index-controller/use-remember-last-tool';
import { Settings } from '@features/settings';
import { Words } from '@features/tools';
// BitsMixer is a chunk of its own: Words never loads it, nor its engine
import { BitsMixerRoute } from '@features/tools/bitsmixer-route';
// Each tool's section of the settings screen, registered from the tool's own folder
import '@features/tools/settings-sections';

const TOOL_PAGES: Record<Tool, ComponentType> = { words: Words, bitsmixer: BitsMixerRoute };

export function AppRoutes() {
  // The tool shown is the one a launch without a file reopens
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
        {TOOLS.map(tool => {
          const Page = TOOL_PAGES[tool];
          return (
            <Route
              key={tool}
              path={TOOL_ROUTES[tool]}
              element={
                <AnimationLayout>
                  <Page />
                </AnimationLayout>
              }
            />
          );
        })}
        {/* `/settings` is General; `/settings/<section>` a section (features/settings/registry.ts) */}
        <Route
          path="/settings/:section?"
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
