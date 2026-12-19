/** One call of a tool of the MCP server, for the tests */
import { main } from '../headless/main';
import { installHost } from '../headless/test-host';

const META = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
};

/** The structured reply of one call, and what it wrote */
export async function callTool<Reply = Record<string, unknown>>(
  name: string,
  args: object,
  host: Omit<Parameters<typeof installHost>[0], 'messages'> = {}
): Promise<{
  reply: Reply & { error?: { key: string; text: string } };
  log: ReturnType<typeof installHost>;
}> {
  const params = { _meta: META, name, arguments: args };
  const request = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params });
  const log = installHost({ folders: ['/work', '/out'], ...host, messages: [request] });
  await main(['mcp', '--allow-read', '/work', '--allow-write', '/out']);
  const { result } = JSON.parse(log.stdout.trim().split('\n').pop() ?? '') as {
    result: { structuredContent: Reply & { error?: { key: string; text: string } } };
  };
  return { reply: result.structuredContent, log };
}
