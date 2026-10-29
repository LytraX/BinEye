import type { BinEyeHostGlobals, DesktopBindings } from '@shared/host/bindings';

declare global {
  // The desktop bindings (src-shared/typescript/host/bindings.ts): only in the desktop app
  interface Window extends Partial<DesktopBindings> {
    bineye: BinEyeHostGlobals;
  }
}
