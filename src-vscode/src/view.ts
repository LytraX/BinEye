import * as vscode from 'vscode';
import {
  bundledAppHtml,
  devServerAppHtml,
  devServerOf,
  errorHtml,
  manifestEntry,
  newNonce,
} from './app-html';
import type { Tool } from '@shared/domain/tools';
import type { SettingsSnapshot } from '@shared/settings/vscode-settings';
import { logger } from './utils/logger';

/** The environment variable that points the webview at the Vite dev server, in development only */
export const DEV_SERVER_ENV = 'BINEYE_DEV_SERVER_URL';

/** The folder of the bundled app (`npm run build:vscode`), the webview's only resource root */
export function appRoot(extensionUri: vscode.Uri): vscode.Uri {
  return vscode.Uri.joinPath(extensionUri, 'dist');
}

/**
 * The webview HTML that loads the app: the Vite dev server when the extension runs in development
 * mode and `BINEYE_DEV_SERVER_URL` is set, otherwise the bundled `dist/`; with the settings'
 * current values (`settings`)
 */
export async function getBinEyeContent(
  webview: vscode.Webview,
  context: vscode.ExtensionContext,
  tool: Tool = 'words',
  settings?: SettingsSnapshot
): Promise<string> {
  const devServerUrl = devServerSetting(context);
  if (devServerUrl !== undefined) {
    const devServer = devServerOf(devServerUrl);
    if (devServer) {
      logger.info('Loading the app from the dev server', devServer.origin);
      return devServerAppHtml(devServer, newNonce(), tool, settings);
    }
    logger.warn(`${DEV_SERVER_ENV} isn't an http(s) URL, loading dist/:`, devServerUrl);
  }
  return bundledContent(webview, appRoot(context.extensionUri), tool, settings);
}

/** `BINEYE_DEV_SERVER_URL`, only in development mode */
function devServerSetting(context: vscode.ExtensionContext): string | undefined {
  if (context.extensionMode !== vscode.ExtensionMode.Development) return undefined;
  // `process` is the Node extension host's; a web extension host has none
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
    ?.env;
  return env?.[DEV_SERVER_ENV] || undefined;
}

/** The bundled app, from the Vite manifest (read with `workspace.fs`, so vscode.dev can too) */
async function bundledContent(
  webview: vscode.Webview,
  root: vscode.Uri,
  tool: Tool,
  settings?: SettingsSnapshot
): Promise<string> {
  const manifestUri = vscode.Uri.joinPath(root, '.vite', 'manifest.json');

  let manifest: unknown;
  try {
    manifest = JSON.parse(
      new TextDecoder().decode(await vscode.workspace.fs.readFile(manifestUri))
    );
  } catch (error) {
    logger.error('Reading the Vite manifest failed:', error);
    return errorHtml('The app is missing from the extension (dist/.vite/manifest.json).');
  }

  const entry = manifestEntry(manifest);
  if (!entry) {
    return errorHtml("The app's Vite manifest has no index.html entry.");
  }

  const uri = (file: string) => webview.asWebviewUri(vscode.Uri.joinPath(root, file)).toString();
  return bundledAppHtml(
    webview.cspSource,
    newNonce(),
    uri(entry.file),
    entry.css.map(uri),
    tool,
    settings
  );
}
