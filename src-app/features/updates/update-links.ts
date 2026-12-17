/** The addresses the update check offers, always opened by the user, in the browser */
import { InstallKinds, type InstallKind } from '@shared/host/bindings';
import { BINEYE_URL } from '@shared/utils/export-signature';

/** The web app's own page: the site always runs the newest version, whose changelog it holds */
export const WHATS_NEW_URL = `${BINEYE_URL}/help/whats-new`;

/** The release files by kind, for x64 and arm64 (deploy.yml's `/downloads/<name>` redirects) */
const FILES: Partial<Record<InstallKind, { x64: string; arm64?: string }>> = {
  [InstallKinds.WindowsInstaller]: { x64: 'win64-installer', arm64: 'win-arm64-installer' },
  [InstallKinds.WindowsPortable]: { x64: 'win64-portable', arm64: 'win-arm64-portable' },
  [InstallKinds.MacOS]: { x64: 'macos-x64', arm64: 'macos-arm64' },
  [InstallKinds.AppImage]: { x64: 'linux-x64-appimage' },
};

/** The newest file of this copy's kind; the start page when there's none for it */
export function downloadUrl(
  kind: InstallKind | null | undefined,
  arch: string | undefined
): string {
  const files = kind ? FILES[kind] : undefined;
  const file = arch === 'arm64' ? files?.arm64 : files?.x64;
  return file ? `${BINEYE_URL}/downloads/${file}` : BINEYE_URL;
}

export const thisDownloadUrl = (): string =>
  downloadUrl(window.bineye?.backend?.installKind, window.bineye?.os?.arch);
