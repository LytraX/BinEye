/** What a user pastes into an agent, to start BinEye's own server there */

/** The name the agent knows the server by */
const SERVER = 'bineye';

/**
 * Claude Code's command. `--` is quoted: PowerShell keeps a bare one for itself where the client is
 * one of its scripts, and every shell takes the quotes off
 */
export function claudeCodeCommand(program: string, windows: boolean): string {
  const quoted = windows ? `"${program}"` : `'${program.replace(/'/g, String.raw`'\''`)}'`;
  return `claude mcp add --scope user ${SERVER} "--" ${quoted} --mcp`;
}

/** Takes Claude Code's server of that name away: it refuses to add one it has, and keeps the old */
export const CLAUDE_CODE_REMOVE = `claude mcp remove --scope user ${SERVER}`;

/** The JSON that other clients take in their settings */
export const clientJson = (program: string): string =>
  `{
  "mcpServers": {
    "${SERVER}": {
      "command": ${JSON.stringify(program)},
      "args": ["--mcp"]
    }
  }
}`;
