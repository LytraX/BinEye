/**
 * The HTML of the BinEye webview, without VS Code: the bundled app (`dist/`, from the Vite
 * manifest) or, in development, the Vite dev server, each with its Content Security Policy.
 * `view.ts` gives it the webview's URIs. See docs/en/architecture/HOST.md#loading-the-app.
 */
import { DOCS_ADDRESS_META, DOCS_PAGE, type WebviewPage } from '@shared/docs/vscode-panel';
import { startLoaderHtml } from '@shared/ui/start-loader-html';
import { SETTINGS_META, type SettingsSnapshot } from '@shared/settings/vscode-settings';

/** The app's entry in the Vite manifest (`dist/.vite/manifest.json`), paths relative to `dist/` */
export interface AppEntry {
  file: string;
  css: string[];
}

/** The Vite dev server the webview loads in development (`BINEYE_DEV_SERVER_URL`) */
export interface DevServer {
  /** e.g. `http://localhost:5173` */
  origin: string;
  /** The HMR socket's origin, e.g. `ws://localhost:5173` */
  socketOrigin: string;
}

/** The `index.html` entry of a parsed Vite manifest; null when it has none */
export function manifestEntry(manifest: unknown): AppEntry | null {
  if (typeof manifest !== 'object' || manifest === null) return null;
  const entry = (manifest as Record<string, unknown>)['index.html'];
  if (typeof entry !== 'object' || entry === null) return null;

  const { file, css = [] } = entry as { file?: unknown; css?: unknown };
  if (typeof file !== 'string' || !Array.isArray(css)) return null;
  if (!css.every((item): item is string => typeof item === 'string')) return null;
  return { file, css };
}

/** The dev server of a URL like `http://localhost:5173`; null when it isn't an http(s) URL */
export function devServerOf(url: string): DevServer | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const socketProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  return { origin: parsed.origin, socketOrigin: `${socketProtocol}//${parsed.host}` };
}

/** A script nonce: 128 random bits from Web Crypto, as hex */
export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * The webview's policy. Bundled (`cspSource`: the webview's resource origin):
 * - scripts: only the entry module, by nonce (the bundle is one file and imports nothing);
 * - styles: the app's CSS file, and `'unsafe-inline'` for the styles emotion (MUI Joy) injects;
 * - fonts: Inter, from the CSS;
 * - images: `data:` only, for the PNG export's SVG (`rasterize.ts`);
 * - connect: the export's font fetch (`fonts.ts`), the same woff2 the CSS loaded.
 * The dev server gets the same, from its origin instead, plus its HMR socket.
 *
 * A webview shows Words' editor by default. BitsMixer's adds what its engine needs (WEB.md, "VS
 * Code"), and only there: its tool's chunk from the resource origin, `blob:` for the engine's
 * worker and its glue (a webview's worker can't come from the resource origin),
 * `'wasm-unsafe-eval'` to compile the `.wasm`, and `blob:` images for the Image view (an SVG is
 * shown as an image from a `blob:` URL, never put in the page). The documentation's panel has its
 * chunks and the guides' pictures from the resource origin, and nothing else more.
 */
export function contentSecurityPolicy(
  nonce: string,
  source: { cspSource: string } | { devServer: DevServer },
  shown: WebviewPage = 'words'
): string {
  const bm = shown === 'bitsmixer';
  const docs = shown === DOCS_PAGE;
  if ('cspSource' in source) {
    const { cspSource } = source;
    return [
      "default-src 'none'",
      bm
        ? `script-src 'nonce-${nonce}' ${cspSource} blob: 'wasm-unsafe-eval'`
        : `script-src 'nonce-${nonce}'${docs ? ` ${cspSource}` : ''}`,
      ...(bm ? ['worker-src blob:'] : []),
      `style-src ${cspSource} 'unsafe-inline'`,
      `font-src ${cspSource}`,
      `img-src ${docs ? `${cspSource} ` : ''}data:${bm ? ' blob:' : ''}`,
      `connect-src ${cspSource}`,
      "base-uri 'none'",
      "form-action 'none'",
    ].join('; ');
  }

  // The dev server's modules are many files, and Vite's client injects the CSS as <style>
  const { origin, socketOrigin } = source.devServer;
  return [
    "default-src 'none'",
    bm
      ? `script-src 'nonce-${nonce}' ${origin} blob: 'wasm-unsafe-eval'`
      : `script-src 'nonce-${nonce}' ${origin}`,
    ...(bm ? ['worker-src blob:'] : []),
    `style-src ${origin} 'unsafe-inline'`,
    `font-src ${origin}`,
    bm ? `img-src ${origin} data: blob:` : `img-src ${origin} data:`,
    `connect-src ${origin} ${socketOrigin}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

const pageStyle = `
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
      }`;

function page(
  csp: string,
  head: string,
  body = '',
  shown: WebviewPage = 'words',
  settings?: SettingsSnapshot,
  docsAddress?: string
): string {
  const meta = (name: string, content: string) =>
    `\n    <meta name="${name}" content="${escapeHtml(content)}">`;
  // The app reads the tool from this tag at its start (`vscodeTool` in src-app/utils/system.ts)
  const toolTag = shown === 'words' ? '' : meta('bineye-tool', shown);
  // And the settings, synchronously as its stores load (src-app/utils/store/settings)
  const settingsTag = settings ? meta(SETTINGS_META, JSON.stringify(settings)) : '';
  const addressTag = docsAddress ? meta(DOCS_ADDRESS_META, docsAddress) : '';
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8">
    <meta http-equiv="Content-Security-Policy" content="${escapeHtml(csp)}">${toolTag}${settingsTag}${addressTag}
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <style>${pageStyle}
    </style>
    <title>BinEye</title>
${head}
  </head>
  <body>
    <div id="root">${startLoaderHtml()}</div>
${body}
  </body>
</html>`;
}

/** The bundled app: the entry's CSS and module script, as webview URIs */
export function bundledAppHtml(
  cspSource: string,
  nonce: string,
  scriptUri: string,
  styleUris: readonly string[],
  shown: WebviewPage = 'words',
  settings?: SettingsSnapshot,
  docsAddress?: string
): string {
  const csp = contentSecurityPolicy(nonce, { cspSource }, shown);
  const styles = styleUris
    .map(uri => `    <link rel="stylesheet" href="${escapeHtml(uri)}">`)
    .join('\n');
  const script = `    <script type="module" nonce="${nonce}" src="${escapeHtml(scriptUri)}"></script>`;
  return page(csp, styles, script, shown, settings, docsAddress);
}

/** The app from the Vite dev server, with React Fast Refresh's preamble and the HMR client */
export function devServerAppHtml(
  devServer: DevServer,
  nonce: string,
  shown: WebviewPage = 'words',
  settings?: SettingsSnapshot,
  docsAddress?: string
): string {
  const csp = contentSecurityPolicy(nonce, { devServer }, shown);
  const { origin } = devServer;
  const scripts = `    <script type="module" nonce="${nonce}">
      import RefreshRuntime from '${origin}/@react-refresh';
      RefreshRuntime.injectIntoGlobalHook(window);
      window.$RefreshReg$ = () => {};
      window.$RefreshSig$ = () => type => type;
      window.__vite_plugin_react_preamble_installed__ = true;
    </script>
    <script type="module" nonce="${nonce}" src="${origin}/@vite/client"></script>
    <script type="module" nonce="${nonce}" src="${origin}/main.tsx"></script>`;
  return page(csp, scripts, '', shown, settings, docsAddress);
}

/** A page that shows why the app can't load (no scripts) */
export function errorHtml(message: string): string {
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>BinEye</title>
    <style>
      body {
        padding: 20px;
        font-family: var(--vscode-font-family);
        color: var(--vscode-errorForeground);
      }
    </style>
  </head>
  <body>
    <h2>BinEye can't load</h2>
    <p>${escapeHtml(message)}</p>
  </body>
</html>`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
