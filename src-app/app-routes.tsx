import type { ComponentType, ReactNode } from 'react';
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

const toolPage = (Page: ComponentType) => (
  <AnimationLayout>
    <Page />
  </AnimationLayout>
);
const TOOL_PAGES: Record<Tool, ReactNode> = {
  words: toolPage(Words),
  bitsmixer: toolPage(BitsMixerRoute),
};

export function AppRoutes() {
  // The tool shown is the one a launch without a file reopens
  useRememberLastTool();
  return (
    <Routes>
      <Route path="/" element={<AppLayout pages={TOOL_PAGES} />}>
        <Route
          index
          element={
            <AnimationLayout>
              <IndexController />
            </AnimationLayout>
          }
        />
        {TOOLS.map(tool => (
          <Route key={tool} path={TOOL_ROUTES[tool]} element={TOOL_PAGES[tool]} />
        ))}
        {/* `/settings` is General; `/settings/<section>` a section (features/settings/registry.ts) */}
        <Route
          path="/settings/:section?"
          element={
            <AnimationLayout>
              <Settings />
            </AnimationLayout>
          }
        />
        {/* The documentation and the app's own pages (features/help/help.tsx reads the rest) */}
        <Route
          path="/help/*"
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
