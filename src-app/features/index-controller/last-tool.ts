/**
 * The last tool shown (STATE_MANAGEMENT.md, "The last tool"): Words or BitsMixer, app state kept
 * by the settings layer as a plain string (`@utils/store/settings`: the desktop's storage file,
 * `localStorage` on the web; VS Code never keeps it). A launch without a file reopens it
 * (`start-route.ts`). Settings, Help and the index aren't tools: showing them leaves the last tool
 * as it was.
 */
import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { isTool, toolOfPath, type Tool } from '@shared/domain/tools';
import { isVSCode } from '@utils/system';
import { settingsHost, type SettingsHost } from '@utils/store/settings';

export const LAST_TOOL_KEY = 'bineye.lastTool';

export function readLastTool(host: Pick<SettingsHost, 'readText'> = settingsHost): Tool | null {
  try {
    const v = host.readText(LAST_TOOL_KEY);
    return isTool(v) ? v : null;
  } catch {
    return null;
  }
}

export function writeLastTool(
  tool: Tool,
  host: Pick<SettingsHost, 'writeText'> = settingsHost
): void {
  try {
    host.writeText(LAST_TOOL_KEY, tool);
  } catch {
    // A preference: a launch without it reopens Words first
  }
}

/**
 * Keeps the tool each route shows as the last one. Not in VS Code: an editor there is one
 * document of one tool, and its launches never read it
 */
export function useRememberLastTool(): void {
  const { pathname } = useLocation();
  useEffect(() => {
    if (isVSCode) return;
    const tool = toolOfPath(pathname);
    if (tool) writeLastTool(tool);
  }, [pathname]);
}
