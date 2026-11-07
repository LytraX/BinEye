/**
 * Where a launch at `/` lands: the index (null), or straight to the document of the restored
 * session (`docs/en/architecture/STATE_MANAGEMENT.md`, CHANGELOG "BinEye reopens where you left
 * it"): the session is restored into the stores when `persistence.ts` loads, and a desktop or
 * installed-web launch without a file goes directly to the Words tool showing it, once per launch
 * (later visits to `/` show the index: `use-index-controller-handler.ts`). The plain web
 * keeps its index, VS Code opens one document per editor (`services/vscode/host.ts` moves there
 * itself), and a launch that brings a file belongs to `loadFromArgs` in
 * `use-index-controller-handler.ts`, which opens that file and shows its errors on the index.
 * `AppRoutes` mounts the index at `/`; this decides whether the index stays.
 */
import { isCppBackend, isPWA, isVSCode } from '@utils/system';
import { useDocumentStore } from '@/words/stores/document-store';
import { useViewStateStore } from '@/words/stores/view-state-store';

/** The Words tool's route (the document loader's `navigationRoute`) */
export const WORDS_ROUTE = '/tools/words';

/** The inputs of the start-route decision, read from the running app by {@link launchState} */
export interface LaunchState {
  /** the C++ desktop host (`window.bineye.backend`) */
  isDesktop: boolean;
  /** the web app running installed (PWA, standalone display mode) */
  isInstalledWeb: boolean;
  /** VS Code: the host module opens each editor's document and navigates there itself */
  isVSCode: boolean;
  /** the desktop host's command line (`InitializeFrontend.h`); absent on the web and VS Code */
  args: { error: string | null; filePath: string | null } | null;
  /** the restored session has an open document: sheets, or a file it was opened from */
  hasOpenDocument: boolean;
}

/**
 * The route a launch reopens to, or null for the index:
 * - VS Code and the plain web stay on the index;
 * - a launch that brings a file (argv, the Finder) belongs to that file, not to the session;
 * - a desktop or installed-web launch without a file reopens the restored document.
 */
export function reopenRouteOnLaunch(state: LaunchState): string | null {
  if (state.isVSCode) return null;
  if (!state.isDesktop && !state.isInstalledWeb) return null;
  // filePath: the index controller opens it (and it replaces the session); error: the index
  // shows it. Neither is "a launch without a file".
  if (state.args && (state.args.filePath || state.args.error)) return null;
  return state.hasOpenDocument ? WORDS_ROUTE : null;
}

/** The rehydrated stores: does the restored session have an open document? */
export function restoredDocumentIsOpen(): boolean {
  return (
    useDocumentStore.getState().sheetOrder.length > 0 || useViewStateStore.getState().file !== null
  );
}

/** The decision's inputs from the app's globals and the rehydrated stores */
export function launchState(): LaunchState {
  return {
    isDesktop: isCppBackend,
    isInstalledWeb: isPWA === true,
    isVSCode,
    args: window.bineye?.args ?? null,
    hasOpenDocument: restoredDocumentIsOpen(),
  };
}
