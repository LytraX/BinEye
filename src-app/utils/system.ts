export const isVSCode = typeof acquireVsCodeApi !== 'undefined';
export const vscodeApi = isVSCode ? acquireVsCodeApi() : null;
export const isWindows = window.bineye?.os?.platform === 'windows';
export const isMacOS = window.bineye?.os?.platform === 'macos';
export const isLinux = window.bineye?.os?.platform === 'linux';
export const isCppBackend = window.bineye?.backend?.implementation === 'cpp';
export const isPWA = isPWAInstalled();

function isPWAInstalled() {
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches;
  const isIOSStandalone = 'standalone' in window.navigator && window.navigator.standalone;

  // If running in standalone mode = launched from installed PWA
  return isStandalone || isIOSStandalone;
}
