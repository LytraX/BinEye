/**
 * The settings' VS Code side (docs/en/architecture/SETTINGS.md, "VS Code"): `SettingsSync` on the
 * real configuration and `globalState`, the configuration's change event, and the
 * **BinEye: Settings** command. Stable API only, available at `engines.vscode` (^1.90):
 * `workspace.getConfiguration`, `WorkspaceConfiguration.inspect`/`update` with
 * `ConfigurationTarget.Global`, `workspace.onDidChangeConfiguration` with `affectsConfiguration`,
 * `ExtensionContext.globalState`, and `commands.executeCommand('workbench.action.openSettings')`.
 */
import * as vscode from 'vscode';
import { SETTINGS_SECTION, type VsCodeSettingName } from '@shared/settings/vscode-settings';
import { SettingsSync } from './settings-sync';

export const SETTINGS_COMMAND = 'bineye.settings';

let channel: vscode.LogOutputChannel | null = null;

/** The settings' log ("BinEye Settings", Output view): migrations, refusals, the command's way */
function settingsLog(): vscode.LogOutputChannel {
  channel ??= vscode.window.createOutputChannel('BinEye Settings', { log: true });
  return channel;
}

const configuration = () => vscode.workspace.getConfiguration(SETTINGS_SECTION);

/** The sync for this activation; the configuration's changes go to every webview */
export function createSettingsSync(context: vscode.ExtensionContext): SettingsSync {
  const sync = new SettingsSync(
    {
      get: name => configuration().get(name),
      userValue: name => configuration().inspect(name)?.globalValue,
      update: (name: VsCodeSettingName, value) =>
        configuration().update(name, value, vscode.ConfigurationTarget.Global),
    },
    {
      get: key => context.globalState.get(key),
      update: (key, value) => context.globalState.update(key, value),
    },
    message => settingsLog().info(message)
  );
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration(SETTINGS_SECTION)) sync.configurationChanged();
    })
  );
  return sync;
}

/**
 * VS Code's Settings editor, on BinEye's settings: filtered to the extension (`@ext:`), or, where
 * that query isn't taken, searching for `bineye`. Never fails: a refusal of both is logged.
 */
export async function openBinEyeSettings(
  extensionId: string,
  execute: (command: string, ...args: unknown[]) => PromiseLike<unknown> = (command, ...args) =>
    vscode.commands.executeCommand(command, ...args),
  log: (line: string) => void = line => settingsLog().info(line)
): Promise<'ext' | 'search' | 'failed'> {
  try {
    await execute('workbench.action.openSettings', `@ext:${extensionId}`);
    log(`Settings editor opened on @ext:${extensionId}`);
    return 'ext';
  } catch (error) {
    log(`Settings editor refused @ext:${extensionId} (${String(error)}); searching instead`);
  }
  try {
    await execute('workbench.action.openSettings', SETTINGS_SECTION);
    log(`Settings editor opened searching for ${SETTINGS_SECTION}`);
    return 'search';
  } catch (error) {
    log(`Settings editor could not be opened: ${String(error)}`);
    return 'failed';
  }
}

export function registerSettingsCommand(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(SETTINGS_COMMAND, () =>
      openBinEyeSettings(context.extension.id)
    )
  );
}
