/**
 * @jest-environment node
 */
import Ajv from 'ajv';
import { installHost } from '../headless/test-host';
import { MCP_TOOLS } from './tools';

// An agent's client compiles these before its first call: one a strict client refuses takes the
// tool, or the whole server, away from it
describe('every tool’s schemas', () => {
  beforeAll(() => void installHost({}));
  // A keyword misspelled, or a format there isn't, is an error too
  const ajv = new Ajv({ strictKeywords: true, strictDefaults: true, unknownFormats: [] });

  it.each(MCP_TOOLS.map(tool => [tool.name, tool] as const))('%s', (_, tool) => {
    for (const schema of [tool.inputSchema(), tool.outputSchema?.()]) {
      if (!schema) continue;
      expect(ajv.validateSchema(schema) || ajv.errorsText(ajv.errors)).toBe(true);
      expect(() => ajv.compile(schema)).not.toThrow();
    }
  });
});
