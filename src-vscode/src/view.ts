/* eslint-disable @typescript-eslint/restrict-template-expressions */
/* eslint-disable @typescript-eslint/no-unsafe-argument */

import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { logger } from './utils/logger';

export function getBinEyeContent(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  // Check if we're in Extension Development Host
  const isExtensionDevelopment =
    vscode.env.sessionId.includes('exthost') ||
    vscode.env.appName.includes('Extension Development Host');

  const isDevelopment =
    process.env.NODE_ENV === 'development' ||
    process.env.VSCODE_DEBUG_MODE === 'true' ||
    isExtensionDevelopment;

  if (isDevelopment) {
    // Point to Vite dev server
    logger.info('Using development server content');
    return getDevServerContent();
  } else {
    // Use production build from dist
    logger.info('Using production build content');
    return getProductionContent(webview, extensionUri);
  }
}

function getDevServerContent(): string {
  const viteDevServerUrl = 'http://localhost:5173'; // Default Vite port

  return `<!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <style>
          html, body {
            margin: 0;
            padding: 0;
            overflow: hidden;
            width: 100%;
            height: 100%;
          }
          #root {
            width: 100%;
            height: 100%;
            overflow: hidden;
          }
          .debug {
            position: fixed;
            top: 10px;
            left: 10px;
            background: #333;
            color: white;
            padding: 10px;
            z-index: 1000;
            font-family: monospace;
          }
        </style>
        <title>BinEye</title>
        <script>
          console.log('BinEye webview initializing...');

          if (window.location.search || window.location.pathname.includes('index.html')) {
            window.history.replaceState({}, '', '/');
          }

          // Just listen for messages from extension - React will handle VSCode API
          window.addEventListener('message', event => {
            console.log('Received message from extension:', event.data);
            const message = event.data;
            if (message.type === 'loadSession' || message.type === 'reloadSession') {
              console.log('Loading session data:', message.data);
              // Pass the session data to your React app
              window.sessionData = message.data;
              window.filePath = message.filePath;
              // Dispatch custom event for React to listen to
              window.dispatchEvent(new CustomEvent('vscode-session-data', { detail: message }));
            }
          });
        </script>
        <script type="module">
          document.addEventListener('DOMContentLoaded', async () => {
            try {
              const RefreshRuntime = await import('${viteDevServerUrl}/@react-refresh');
              RefreshRuntime.default.injectIntoGlobalHook(window);
              window.$RefreshReg$ = () => {};
              window.$RefreshSig$ = () => (type) => type;
              window.__vite_plugin_react_preamble_installed__ = true;

              // Load main app
              await import('${viteDevServerUrl}/main.tsx');
              console.log('React app loaded successfully');
            } catch (error) {
              console.error('Error loading React app:', error);
            }
          });
        </script>
        <script type="module" src="${viteDevServerUrl}/@vite/client"></script>
    </head>
    <body>
        <div id="root"></div>
    </body>
    </html>`;
}

function getProductionContent(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const distPath = vscode.Uri.joinPath(extensionUri, 'dist');
  const manifestPath = path.join(distPath.fsPath, '.vite', 'manifest.json');

  logger.info(`Looking for manifest at: ${manifestPath}`);

  if (!fs.existsSync(manifestPath)) {
    console.error('Manifest file does not exist');
    return getErrorContent('Build not found. Please rebuild your app with Vite.');
  }

  try {
    const manifestContent = fs.readFileSync(manifestPath, 'utf-8');
    logger.info(`Manifest content length: ${manifestContent.length}`);

    const manifest = JSON.parse(manifestContent);
    const mainEntry = manifest['index.html'];

    logger.info(`Main entry:`, mainEntry);

    if (!mainEntry || !mainEntry.file) {
      console.error('Invalid manifest structure');
      return getErrorContent(
        'Invalid manifest structure. Missing index.html entry or file property.'
      );
    }

    const scriptPath = mainEntry.file;
    const scriptFullPath = path.join(distPath.fsPath, scriptPath);
    logger.info(
      `Script path: ${scriptPath}, full path: ${scriptFullPath}, exists: ${fs.existsSync(scriptFullPath)}`
    );

    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(distPath, mainEntry.file));
    const styleUri =
      mainEntry.css && mainEntry.css[0]
        ? webview.asWebviewUri(vscode.Uri.joinPath(distPath, mainEntry.css[0]))
        : null;

    logger.info(`Script URI: ${scriptUri.toString()}`);
    logger.info(`Style URI: ${styleUri?.toString() ?? 'none'}`);

    const nonce = getNonce();

    return `<!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <style>
          html, body {
            margin: 0;
            padding: 0;
            overflow: hidden;
            width: 100%;
            height: 100%;
          }
          #root {
            width: 100%;
            height: 100%;
            overflow: hidden;
          }
          .debug {
            position: fixed;
            top: 10px;
            left: 10px;
            background: #333;
            color: white;
            padding: 10px;
            z-index: 1000;
            font-family: monospace;
          }
        </style>
        ${styleUri ? `<link href="${styleUri}" rel="stylesheet">` : ''}
        <title>BinEye</title>
        <script nonce="${nonce}">
          // console.log('BinEye production webview initializing...');

          if (window.location.search || window.location.pathname.includes('index.html')) {
            window.history.replaceState({}, '', '/');
          }

          // Listen for messages from extension
          window.addEventListener('message', event => {
            // console.log('Received message from extension:', event.data);
            const message = event.data;
            if (message.type === 'loadSession' || message.type === 'reloadSession') {
              // console.log('Loading session data:', message.data);
              // Pass the session data to your React app
              window.sessionData = message.data;
              window.filePath = message.filePath;
              // Dispatch custom event for React to listen to
              window.dispatchEvent(new CustomEvent('vscode-session-data', { detail: message }));
            }
          });
        </script>
    </head>
    <body>
        <div id="root"></div>
        <script type="module" nonce="${nonce}" src="${scriptUri}" onerror="console.error('Failed to load script: ${scriptUri}')"></script>
    </body>
    </html>`;
  } catch (error) {
    console.error('Failed to parse manifest:', error);
    return getErrorContent(
      `Failed to parse manifest.json: ${error instanceof Error ? error.message : 'Unknown error'}`
    );
  }
}

function getErrorContent(message: string): string {
  return `<!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Error</title>
        <style>
            body {
                padding: 20px;
                font-family: var(--vscode-font-family);
                color: var(--vscode-errorForeground);
            }
        </style>
    </head>
    <body>
        <h2>Error</h2>
        <p>${message}</p>
    </body>
    </html>`;
}

function getNonce() {
  let text = '';
  const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}
