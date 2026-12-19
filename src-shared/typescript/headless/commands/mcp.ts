/**
 * `mcp`: the MCP server, for an agent's client to start. It reads and writes files only in the
 * folders the user allowed: those of the app's settings, and those given here
 */
import { serve } from '../mcp-stdio';
import type { Command, Given } from './command';

function run(given: Given): Promise<number> {
  const absolute = (folders: readonly string[]) =>
    folders.map(folder => bineyeHost.absolutePath(folder));
  bineyeHost.guardFolders(
    absolute(given.values('allow-read')),
    absolute(given.values('allow-write'))
  );
  return serve('files');
}

export const mcp: Command = {
  name: 'mcp',
  summary: 'cli.commands.mcp.summary',
  arguments: [],
  options: [
    {
      name: 'allow-read',
      value: 'cli.commands.mcp.options.allow-read.value',
      help: 'cli.commands.mcp.options.allow-read.help',
      repeats: true,
    },
    {
      name: 'allow-write',
      value: 'cli.commands.mcp.options.allow-write.value',
      help: 'cli.commands.mcp.options.allow-write.help',
      repeats: true,
    },
  ],
  examples: [
    { line: 'mcp', help: 'cli.commands.mcp.examples.plain' },
    {
      line: 'mcp --allow-read D:\\Captures --allow-write D:\\Results',
      help: 'cli.commands.mcp.examples.folders',
    },
  ],
  notes: [
    'cli.commands.mcp.notes.client',
    'cli.commands.mcp.notes.folders',
    'cli.commands.mcp.notes.stdout',
  ],
  exitCodes: ['done', 'usage'],
  run,
};
