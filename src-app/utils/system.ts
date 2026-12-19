import { isTool, type Tool } from '@shared/domain/tools';
import { DOCS_PAGE } from '@shared/docs/vscode-panel';
import { OsPlatform, OsPlatforms, PlatformArchitecture, PlatformArchitectures } from './types';

if (typeof globalThis !== 'undefined' && typeof window === 'undefined') {
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-expect-error
  globalThis.window = {};
}

export const vscodeApi = typeof acquireVsCodeApi !== 'undefined' ? acquireVsCodeApi() : null;
export const isVSCode = vscodeApi !== null;
/**
 * What a VS Code webview is for: the extension's HTML names it in a meta tag
 * (src-vscode/src/app-html.ts), but for Words' editor
 */
const webviewPage = isVSCode ? webviewPageName() : null;
/** The documentation's panel in VS Code, which is no editor */
export const isVSCodeDocs = webviewPage === DOCS_PAGE;
/** In VS Code, the tool the webview is the editor of. Null outside VS Code and in the documentation. */
export const vscodeTool: Tool | null =
  !isVSCode || isVSCodeDocs ? null : isTool(webviewPage) ? webviewPage : 'words';
export const isWindows = window.bineye?.os?.platform === 'windows';
export const isMacOS = window.bineye?.os?.platform === 'macos';
export const isLinux = window.bineye?.os?.platform === 'linux';
export const isCppBackend = window.bineye?.backend?.implementation === 'cpp';

/**
 * An agent's server started this window (`--fresh`): it opens without the last session's
 * documents, which may be the user's only copy of something unsaved. A reload is a start like any
 * other: it brings back what this window had
 */
export const isFreshStart =
  window.bineye?.args?.fresh === true &&
  (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)
    ?.type !== 'reload';
export const isPWA = isPWAInstalled();
export const isMsStorePackage = isMsPackage();
export const supportsExternalUrlOpening = typeof window.openExternalUrl === 'function';

function webviewPageName(): string | null {
  if (typeof document === 'undefined') return null;
  return document.querySelector?.('meta[name="bineye-tool"]')?.getAttribute('content') ?? null;
}

function isPWAInstalled() {
  if (!window.matchMedia || !window.navigator) {
    return false;
  }

  const isStandalone = window.matchMedia('(display-mode: standalone)').matches;
  const isIOSStandalone = 'standalone' in window.navigator && window.navigator.standalone;

  // If running in standalone mode = launched from installed PWA
  return isStandalone || isIOSStandalone;
}

function isMsPackage() {
  return (
    window.bineye?.backend?.msPackageName !== null &&
    typeof window.bineye?.backend?.msPackageName === 'string' &&
    window.bineye.backend.msPackageName.length > 0
  );
}

export function detectPlatform(): { os: OsPlatform; arch: PlatformArchitecture } {
  const ua = navigator.userAgent.toLowerCase();

  // --- OS detection ---
  let os: OsPlatform = OsPlatforms.Unknown;
  if (ua.includes('android')) {
    os = OsPlatforms.Android;
  } else if (/\b(iphone|ipad|ipod)\b/.test(ua)) {
    os = OsPlatforms.iOS;
  } else if (ua.includes('win')) {
    os = OsPlatforms.Windows;
  } else if (ua.includes('mac os x') || ua.includes('macintosh')) {
    const isTouchMac = navigator.maxTouchPoints > 1;
    os = isTouchMac ? OsPlatforms.iOS : OsPlatforms.MacOS;
  } else if (ua.includes('linux')) {
    os = OsPlatforms.Linux;
  }

  // --- Architecture detection ---
  let arch: PlatformArchitecture = PlatformArchitectures.Unknown;
  if (/\b(aarch64|arm64)\b/.test(ua)) arch = PlatformArchitectures.Arm64;
  else if (/\b(armv7|arm)\b/.test(ua)) arch = PlatformArchitectures.Arm;
  else if (/\b(x86_64|amd64|wow64|win64|x64)\b/.test(ua)) arch = PlatformArchitectures.X64;
  else if (/\b(i[3-6]86|x86|ia32)\b/.test(ua)) arch = PlatformArchitectures.X86;
  else if (/\briscv64\b/.test(ua)) arch = PlatformArchitectures.Riscv64;
  else if (/\briscv32\b/.test(ua)) arch = PlatformArchitectures.Riscv32;

  return { os, arch };
}
