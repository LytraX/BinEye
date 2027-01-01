/**
 * The secrets on this device in VS Code, which the extension keeps (VSCODE.md, "Secrets"): it
 * answers the same requests as the desktop's host, so the page asks both in one way.
 */
import type {
  DeviceSecretsHost,
  DeviceSecretsRefusal,
  DeviceSecretsValues,
} from '@shared/tools/bitsmixer/device-secrets';
import * as vs from '@/bitsmixer/features/document/vscode-host';

interface Answered extends Record<string, unknown> {
  reply: DeviceSecretsValues | DeviceSecretsRefusal;
}

export function askExtensionForDevice(): void {
  const host: DeviceSecretsHost = {
    bmDeviceSecrets: async request => {
      const { reply } = await vs.request<Answered>({ op: 'deviceSecrets', call: { ...request } });
      return reply;
    },
  };
  Object.assign(globalThis, host);
}
