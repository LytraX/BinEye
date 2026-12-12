/**
 * BinEye's tools: their identifiers, as a document, the last tool kept and VS Code's webview name
 * them, and each one's route in the app.
 */
export const TOOLS = ['words', 'bitsmixer'] as const;
export type Tool = (typeof TOOLS)[number];

export const TOOL_ROUTES: Record<Tool, string> = {
  words: '/tools/words',
  bitsmixer: '/tools/bitsmixer',
};

export function isTool(value: unknown): value is Tool {
  return (TOOLS as readonly unknown[]).includes(value);
}

/** The tool a route shows, or null (the index, Settings, Help) */
export function toolOfPath(pathname: string): Tool | null {
  return (
    TOOLS.find(tool => {
      const route = TOOL_ROUTES[tool];
      return pathname === route || pathname.startsWith(route + '/');
    }) ?? null
  );
}
