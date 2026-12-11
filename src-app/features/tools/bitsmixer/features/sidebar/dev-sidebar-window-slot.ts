/**
 * The proofs' sidebar in a test window (dev-sidebar-window.tsx): loaded in the dev server only, so
 * no build holds it. Jest maps this module to a stub (jest.config.ts), as it can't read Vite's
 * `import.meta.env`.
 */
import { lazy } from 'react';

export const DevSidebarWindow = import.meta.env.DEV
  ? lazy(() => import('./dev-sidebar-window'))
  : null;
