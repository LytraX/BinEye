/**
 * `bineye-cli mcp` and `BinEye --mcp`: the MCP server over the program's stdin and stdout. The
 * program reads stdin on a thread of its own, so a message that comes while the engine works on a
 * call is heard at once. stdout carries the protocol's messages and nothing else; anything else goes
 * to stderr
 */
import { AppSession } from '../mcp/app/session';
import { appServerTools } from '../mcp/app/tools';
import { forgetDocuments, releaseDocuments } from '../mcp/documents';
import { McpServer } from '../mcp/server';
import { MCP_TOOLS } from '../mcp/tools';
import { EXIT } from './commands/exit-codes';
import { say, speakToAgents, type McpServerKind } from './texts';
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

/** What a server of each kind is for, what its tools do, and which files they may use */
const INSTRUCTIONS = {
  app: ['about', 'app', 'tools', 'edits', 'appFolders'],
  files: ['about', 'files', 'tools', 'edits', 'filesFolders'],
} as const;

/** Serves until stdin ends */
export function serve(kind: McpServerKind): Promise<number> {
  speakToAgents(kind);
  const session = kind === 'app' ? new AppSession() : undefined;
  const running = new McpServer(
    { send: message => bineyeHost.write('stdout', `${message}\n`) },
    { limit: seconds => bineyeHost.setDeadline(seconds) },
    session ? appServerTools(session) : MCP_TOOLS,
    { name: 'bineye', version: VERSION },
    () =>
      INSTRUCTIONS[kind]
        .map(part => say(`mcp.instructions.${part}`, { version: VERSION }))
        .join('\n\n'),
    session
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
