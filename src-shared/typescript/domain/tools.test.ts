import { isTool, TOOL_ROUTES, toolOfPath, TOOLS } from './tools';

it('keeps the identifiers documents and settings are written with, and their routes', () => {
  expect(TOOLS).toEqual(['words', 'bitsmixer']);
  expect(TOOL_ROUTES).toEqual({ words: '/tools/words', bitsmixer: '/tools/bitsmixer' });
});

it('takes a tool’s identifier and nothing else', () => {
  expect(TOOLS.every(isTool)).toBe(true);
  for (const value of ['', 'Words', 'index', 'unknown', 'toString', null, undefined, 0])
    expect(isTool(value)).toBe(false);
});

it('finds the tool of a path in it, and none for the app’s other pages', () => {
  for (const tool of TOOLS) {
    expect(toolOfPath(TOOL_ROUTES[tool])).toBe(tool);
    expect(toolOfPath(TOOL_ROUTES[tool] + '/more')).toBe(tool);
    expect(toolOfPath(TOOL_ROUTES[tool] + 'more')).toBeNull();
  }
  for (const path of ['/', '/tools', '/settings', '/settings/words', '/help/linux-install'])
    expect(toolOfPath(path)).toBeNull();
});
