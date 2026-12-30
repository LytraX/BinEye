/** What a user pastes into an agent, to start BinEye's own server there */
import type { AgentsSetup } from '@shared/host/bindings';

/** How the agent's client starts it */
type ServerStart = Pick<AgentsSetup, 'program' | 'args' | 'env'>;

/** The name the agent knows the server by */
const SERVER = 'bineye';

/**
 * Claude Code's command; it passes on the variables of its session. `--` is quoted: PowerShell keeps
 * a bare one for itself where the client is one of its scripts, and every shell takes the quotes off
 */
export function claudeCodeCommand(
  { program, args }: Omit<ServerStart, 'env'>,
  windows: boolean
): string {
  const quoted = windows ? `"${program}"` : `'${program.replace(/'/g, String.raw`'\''`)}'`;
  return `claude mcp add --scope user ${SERVER} "--" ${[quoted, ...args].join(' ')}`;
}

/** Takes Claude Code's server of that name away: it refuses to add one it has, and keeps the old */
export const CLAUDE_CODE_REMOVE = `claude mcp remove --scope user ${SERVER}`;

/** The JSON that other clients take in their settings */
export function clientJson({ program, args, env }: ServerStart): string {
  const pairs = Object.entries(env).map(pair => pair.map(text => JSON.stringify(text)).join(': '));
  const variables = pairs.length ? `,\n      "env": { ${pairs.join(', ')} }` : '';
  return `{
  "mcpServers": {
    "${SERVER}": {
      "command": ${JSON.stringify(program)},
      "args": [${args.map(arg => JSON.stringify(arg)).join(', ')}]${variables}
    }
  }
}`;
}
