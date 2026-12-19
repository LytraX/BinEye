/**
 * Where a launch at `/` lands: the index (null), or straight to the document of the restored
 * session (`docs/en/architecture/STATE_MANAGEMENT.md`, CHANGELOG "BinEye reopens where you left
 * it"): the session is restored into the stores when `persistence.ts` loads, and a desktop or
 * installed-web launch without a file goes directly to the last tool shown (`last-tool.ts`,
 * Words or BitsMixer) when it has a document, else to the other one when that has
 * one, once per launch (later visits to `/` show the index: `use-index-controller-handler.ts`).
 * BitsMixer then restores its own working copy as its route opens (bitsmixer/DOCUMENT.md, "The
 * working copy"). The plain web
 * keeps its index, VS Code opens one document per editor (`services/vscode/host.ts` moves there
 * itself), and a launch that brings a file belongs to `loadFromArgs` in
 * `use-index-controller-handler.ts`, which opens that file and shows its errors on the index.
 * `AppRoutes` mounts the index at `/`; this decides whether the index stays.
 */
import { TOOL_ROUTES, toolOfPath, TOOLS, type Tool } from '@shared/domain/tools';
import { isCppBackend, isFreshStart, isPWA, isVSCode, vscodeTool } from '@utils/system';
import { useDocumentStore } from '@/words/stores/document-store';
import { isUntouched, useViewStateStore } from '@/words/stores/view-state-store';
import {
  bmSessionHasDocument,
  readBmSession,
} from '@features/tools/bitsmixer/features/document/session-record';
import { readLastTool } from './last-tool';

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
  /** an agent's server started it (`--fresh`) */
  isFresh?: boolean;
  /** the restored session has a document to come back to: not a new one nobody touched */
  hasOpenDocument: boolean;
  /** BitsMixer's session record names such a document: its file, or a working copy */
  hasBitsMixerDocument?: boolean;
  /** the last tool shown; null before any was kept (Words first) */
  lastTool?: Tool | null;
}

/**
 * The route a launch reopens to, or null for the index:
 * - VS Code and the plain web stay on the index;
 * - a launch that brings a file (argv, the Finder) belongs to that file, not to the session, and
 *   one for an agent (`--fresh`) leaves the session alone;
 * - a desktop or installed-web launch without a file reopens the last tool shown when it has a
 *   document, else the other tool when that has one, else the index. With no last
 *   tool kept yet, Words comes first.
 */
export function reopenRouteOnLaunch(state: LaunchState): string | null {
  if (state.isVSCode) return null;
  if (!state.isDesktop && !state.isInstalledWeb) return null;
  // filePath: the index controller opens it (and it replaces the session); error: the index
  // shows it. Neither is "a launch without a file".
  if (state.args && (state.args.filePath || state.args.error)) return null;
  if (state.isFresh) return null;
  const has: Record<Tool, boolean> = {
    words: state.hasOpenDocument,
    bitsmixer: state.hasBitsMixerDocument === true,
  };
  const last = state.lastTool;
  const tool = last && has[last] ? last : TOOLS.find(t => has[t]);
  return tool ? TOOL_ROUTES[tool] : null;
}

/**
 * The rehydrated stores: does the restored session have a document to come back to? A new one, or
 * an example, that nobody changed isn't
 */
export function restoredDocumentIsOpen(): boolean {
  const view = useViewStateStore.getState();
  if (isUntouched(view)) return false;
  return useDocumentStore.getState().sheetOrder.length > 0 || view.file !== null;
}

/** The decision's inputs from the app's globals and the rehydrated stores */
export function launchState(): LaunchState {
  return {
    isDesktop: isCppBackend,
    isInstalledWeb: isPWA === true,
    isVSCode,
    args: window.bineye?.args ?? null,
    isFresh: isFreshStart,
    hasOpenDocument: restoredDocumentIsOpen(),
    hasBitsMixerDocument: bmSessionHasDocument(readBmSession()),
    lastTool: readLastTool(),
  };
}

/**
 * The tool this launch shows first, known before React's first render: its code can
 * load meanwhile. The URL's own tool, else what a launch at `/` reopens; null for the index, a
 * launch that brings a file (its first bytes decide), or another route
 */
export function startToolNow(
  pathname: string = location.pathname,
  state: () => LaunchState = launchState
): Tool | null {
  if (isVSCode) return vscodeTool;
  const own = toolOfPath(pathname);
  if (own) return own;
  if (pathname !== '/') return null;
  const route = reopenRouteOnLaunch(state());
  return route ? toolOfPath(route) : null;
}
