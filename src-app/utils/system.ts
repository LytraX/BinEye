if (typeof globalThis !== 'undefined' && typeof window === 'undefined') {
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-expect-error
  globalThis.window = {};
}

export const vscodeApi = typeof acquireVsCodeApi !== 'undefined' ? acquireVsCodeApi() : null;
export const isVSCode = vscodeApi !== null;
export const isWindows = window.bineye?.os?.platform === 'windows';
export const isMacOS = window.bineye?.os?.platform === 'macos';
export const isLinux = window.bineye?.os?.platform === 'linux';
export const isCppBackend = window.bineye?.backend?.implementation === 'cpp';
export const isPWA = isPWAInstalled();
export const isMsStorePackage = isMsPackage();
export const supportsExternalUrlOpening = typeof window.openExternalUrl === 'function';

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
