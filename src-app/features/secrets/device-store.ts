/**
 * The secrets kept on this device, as the page knows them: their names, and whether they can be
 * opened. The host has the values (@shared/tools/bitsmixer/device-secrets), which only a document
 * that may use one gets. Settings and BitsMixer ask it here, so each hears of the other's change;
 * another window's is seen when this one has the focus again.
 */
import { create } from 'zustand';
import {
  deviceSecrets,
  isRefused,
  type DeviceSecretsList,
  type DeviceSecretsRefusal,
  type DeviceSecretsReply,
  type DeviceSecretsRequest,
} from '@shared/tools/bitsmixer/device-secrets';

interface DeviceState {
  /** Null until it's read, and while it can't be */
  list: DeviceSecretsList | null;
  isFailed: boolean;
  /** The system has been asked for the key, and hasn't answered for a while: its question is open */
  isWaiting: boolean;
}

export const useDeviceSecrets = create<DeviceState>(() => ({
  list: null,
  isFailed: false,
  isWaiting: false,
}));

type Answer<R extends DeviceSecretsRequest> = DeviceSecretsReply<R['op']> | DeviceSecretsRefusal;

const WAITS_AFTER = 800;
let asking = 0;

/** Whether the system may put a question of its own on the screen */
const mayAsk = (request: DeviceSecretsRequest): boolean => {
  if (useDeviceSecrets.getState().list?.by === 'password') return false;
  if (request.op === 'read') return !!request.isAsked;
  return ['unlock', 'keep', 'delete', 'protect'].includes(request.op);
};

/** Asks the host; it answers what it refuses, so nothing is thrown */
export async function askDevice<R extends DeviceSecretsRequest>(request: R): Promise<Answer<R>> {
  const asks = mayAsk(request);
  const timer = asks
    ? setTimeout(() => useDeviceSecrets.setState({ isWaiting: true }), WAITS_AFTER)
    : undefined;
  if (asks) asking++;
  try {
    return (await deviceSecrets(request)) ?? { error: 'failed' };
  } catch {
    return { error: 'failed' };
  } finally {
    clearTimeout(timer);
    if (asks && --asking === 0) useDeviceSecrets.setState({ isWaiting: false });
  }
}

export const stopWaiting = (): void => void askDevice({ op: 'giveUp' });

let reading = 0;

export async function readDeviceList(): Promise<void> {
  const mine = ++reading;
  const reply = await askDevice({ op: 'list' });
  if (mine !== reading) return;
  const isFailed = isRefused(reply);
  useDeviceSecrets.setState({ list: isFailed ? null : reply, isFailed });
}

const listeners = new Set<() => Promise<void>>();

/** Hears of a change that this window made, once the list has it */
export function onDeviceChange(listener: () => Promise<void>): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A request that changes what there is, or opens or locks it. The answer comes when all know it */
export async function changeDevice<R extends DeviceSecretsRequest>(request: R): Promise<Answer<R>> {
  const reply = await askDevice(request);
  await readDeviceList();
  await Promise.all([...listeners].map(listener => listener()));
  return reply;
}
