/**
 * `bineye-cli mcp`: the MCP server over the program's stdin and stdout. The program reads stdin on
 * a thread of its own, so a message that comes while the engine works on a call is heard at once.
 * stdout carries the protocol's messages and nothing else; anything else goes to stderr
 */
import { forgetDocuments, releaseDocuments } from '../mcp/documents';
import { McpServer } from '../mcp/server';
import { MCP_TOOLS } from '../mcp/tools';
import { nameAsArguments } from './names';
import { EXIT } from './commands/exit-codes';
import { VERSION } from './version';

let server: McpServer | undefined;

async function serving(running: McpServer): Promise<number> {
  for (
    let message = bineyeHost.nextMessage();
    message !== null;
    message = bineyeHost.nextMessage()
  ) {
    await running.receive(message);
    releaseDocuments();
  }
  return EXIT.done;
}

/** Serves until stdin ends */
export function serve(): Promise<number> {
  nameAsArguments();
  const running = new McpServer(
    { send: message => bineyeHost.write('stdout', `${message}\n`) },
    { limit: seconds => bineyeHost.setDeadline(seconds) },
    MCP_TOOLS,
    { name: 'bineye', version: VERSION }
  );
  server = running;
  forgetDocuments();
  bineyeHost.listen(message => running.heard(message));
  return serving(running);
}

/**
 * The program calls it when a call's deadline stopped the script while it computed: the call is
 * answered, what it opened let go, and the server goes on. Null when no server runs
 */
export function stoppedServer(): Promise<number> | null {
  if (!server) return null;
  // What the stopped call held may be half given: every document is opened again when asked
  forgetDocuments();
  server.stopped();
  return serving(server);
}
