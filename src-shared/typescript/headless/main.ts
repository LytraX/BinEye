/**
 * The command-line program's script: our own formats, projection and evaluator, and the commands
 * over them, run by the program (src-shared/cpp/headless) in an engine with no page. It calls `main` with the
 * program's arguments and ends with the number it gives.
 */
import './globals';
import { COMMANDS } from './commands';
import { EXIT } from './commands/exit-codes';
import { commandHelp, programHelp } from './commands/help';
import { parseCommandLine } from './commands/parse';
import { stoppedRun } from './commands/run';
import { stoppedBatch } from './commands/run-batch';
import { serve, stoppedServer } from './mcp-stdio';
import { printJson } from './output';
import { Refusal, UsageError } from './commands/usage-error';
import { print, tell } from './print';
import { say } from './texts';
import { VERSION } from './version';

export async function main(words: string[]): Promise<number> {
  try {
    const parsed = parseCommandLine(COMMANDS, words);
    switch (parsed.kind) {
      case 'help':
        print(parsed.command ? commandHelp(parsed.command) : programHelp(COMMANDS));
        return EXIT.done;
      case 'version':
        print(`${say('cli.version', { version: VERSION })}\n`);
        return EXIT.done;
      case 'nothing':
        bineyeHost.write('stderr', programHelp(COMMANDS));
        return EXIT.usage;
      case 'run':
        return await parsed.command.run(parsed.given);
    }
  } catch (error) {
    if (error instanceof Refusal) {
      tell(say('cli.usage.error', { text: error.message }));
      return EXIT.refused;
    }
    if (!(error instanceof UsageError)) throw error;
    tell(say('cli.usage.error', { text: error.message }), ...error.lines);
    return EXIT.usage;
  }
}

/**
 * `BinEye --mcp`: the MCP server alone, in the folders of the app's settings, with the windows. The app calls this and
 * never `main`, so none of the commands can be reached through it
 */
export function serveApp(): Promise<number> {
  bineyeHost.guardFolders([], []);
  bineyeHost.linkWindows(VERSION);
  return serve('app');
}

/**
 * The program calls it when `--max-time`, or a server call's deadline, stops a computation of the
 * script itself: the exit code, or a server going on
 */
export function outOfTime(): number | Promise<number> {
  const serving = stoppedServer();
  if (serving) return serving;
  const batch = stoppedBatch();
  if (batch) print(batch);
  const stopped = batch ? null : stoppedRun();
  if (stopped) print(`${printJson(stopped)}\n`);
  tell(say('cli.usage.error', { text: say('cli.output.outOfTime') }));
  return EXIT.incomplete;
}
