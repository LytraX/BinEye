/**
 * VS Code's side of the documentation's panel (`docs-panel.ts`): the webview panel with the app in
 * it, its commands, and VS Code's serializer, which brings the panel back after a reload of the
 * window. The page keeps its own place in the webview's state.
 */
import * as vscode from 'vscode';
import type { Tool } from '@shared/domain/tools';
import { DOCS_PAGE } from '@shared/docs/vscode-panel';
import { SETTINGS_COMMAND } from '../settings/settings-vscode';
import type { SettingsSync } from '../settings/settings-sync';
import { logger } from '../utils/logger';
import { appRoot, getBinEyeContent } from '../view';
import { DocsPanel, type DocsView } from './docs-panel';

/** The panel's type: the keys' and the buttons' `activeWebviewPanelId`, and its activation event */
export const DOCS_VIEW_TYPE = 'bineye.documentation';
export const DOCS_COMMAND = 'bineye.openDocumentation';
export const DOCS_BACK_COMMAND = 'bineye.documentation.back';
export const DOCS_FORWARD_COMMAND = 'bineye.documentation.forward';
/** The `when` keys of going back and forward */
export const CAN_GO_BACK = 'bineye.documentation.canGoBack';
export const CAN_GO_FORWARD = 'bineye.documentation.canGoForward';

const TITLE = 'BinEye Documentation';

const webviewOptions = (context: vscode.ExtensionContext): vscode.WebviewOptions => ({
  enableScripts: true,
  localResourceRoots: [appRoot(context.extensionUri)],
});

/** The tab of a panel from before a reload that nobody has looked at yet: VS Code made no panel of it */
const staleTabs = () =>
  vscode.window.tabGroups.all
    .flatMap(group => group.tabs)
    .filter(
      ({ input }) =>
        input instanceof vscode.TabInputWebview && input.viewType.endsWith(DOCS_VIEW_TYPE)
    );

/** `newDocument`: an untitled document of a tool with a text, in its editor */
export function registerDocumentation(
  context: vscode.ExtensionContext,
  settings: SettingsSync,
  newDocument: Record<Tool, (text: string) => Promise<void>>
): DocsPanel {
  const setContext = (key: string, value: boolean) =>
    void vscode.commands.executeCommand('setContext', key, value);

  const viewOf = (panel: vscode.WebviewPanel): DocsView => {
    const { webview } = panel;
    let open = true;
    const view: DocsView = {
      load: address => {
        void getBinEyeContent(webview, context, DOCS_PAGE, settings.snapshot(), address).then(
          html => {
            // Closed while the manifest was read
            if (open) webview.html = html;
          }
        );
      },
      reveal: () => panel.reveal(),
      post: command => void webview.postMessage(command),
    };
    panel.iconPath = vscode.Uri.joinPath(context.extensionUri, 'assets', 'appicon.png');
    const page = settings.attach(message => void webview.postMessage(message));
    webview.onDidReceiveMessage((message: unknown) => {
      if (!page.receive(message)) docs.receive(message);
    });
    panel.onDidDispose(() => {
      open = false;
      page.dispose();
      docs.closed(view);
    });
    return view;
  };

  const docs = new DocsPanel({
    create: () => {
      void vscode.window.tabGroups.close(staleTabs(), true);
      return viewOf(
        vscode.window.createWebviewPanel(DOCS_VIEW_TYPE, TITLE, vscode.ViewColumn.Active, {
          ...webviewOptions(context),
          retainContextWhenHidden: true,
          enableFindWidget: true,
        })
      );
    },
    setPlace: ({ back, forward }) => {
      setContext(CAN_GO_BACK, back);
      setContext(CAN_GO_FORWARD, forward);
    },
    openExample: (tool, text) => {
      newDocument[tool](text).catch((error: unknown) => {
        logger.error('Opening an example failed:', error);
        void vscode.window.showErrorMessage(
          `Failed to open the example: ${error instanceof Error ? error.message : String(error)}`
        );
      });
    },
    openSettings: () => void vscode.commands.executeCommand(SETTINGS_COMMAND),
  });

  context.subscriptions.push(
    vscode.commands.registerCommand(DOCS_COMMAND, () => docs.open()),
    vscode.commands.registerCommand(DOCS_BACK_COMMAND, () => docs.go(-1)),
    vscode.commands.registerCommand(DOCS_FORWARD_COMMAND, () => docs.go(1)),
    vscode.window.registerWebviewPanelSerializer(DOCS_VIEW_TYPE, {
      deserializeWebviewPanel: panel => {
        panel.webview.options = webviewOptions(context);
        docs.restore(viewOf(panel));
        return Promise.resolve();
      },
    })
  );
  return docs;
}
