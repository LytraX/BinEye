/**
 * The last tool shown (STATE_MANAGEMENT.md, "The last tool"): Words or BitsMixer, app state kept
 * by the settings layer as a plain string (`@utils/store/settings`: the desktop's storage file,
 * `localStorage` on the web; VS Code never keeps it). A launch without a file reopens it
 * (`start-route.ts`). Settings, Help and the index aren't tools: showing them leaves the last tool
 * as it was.
 */
import { isTool, type Tool } from '@shared/domain/tools';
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
