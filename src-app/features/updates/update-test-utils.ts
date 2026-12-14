/** Windows of the desktop app over one storage file, each with the real storage and settings host */
import type { UpdateCheckResult } from '@shared/host/bindings';
import { createDesktopStorage } from '@utils/store/desktop-storage';
import { desktopSettingsHost } from '@utils/store/settings/desktop-host';
import { createUpdateChecker, type UpdateChecker } from './update-checker';

export class SharedFile {
  content: Record<string, string> = {};
  private stamp = 1;

  /** A window opened now: what it wrote before another read is in the file after `writeMs` */
  open(request: () => Promise<UpdateCheckResult>, writeMs = 0): UpdateChecker {
    const storage = createDesktopStorage(
      { ...this.content },
      async json => {
        if (writeMs) await new Promise(resolve => setTimeout(resolve, writeMs));
        this.content = JSON.parse(json) as Record<string, string>;
        return { success: true, data: String(++this.stamp) };
      },
      {
        stamp: String(this.stamp),
        read: since =>
          since === String(this.stamp)
            ? { status: 'unchanged' }
            : { status: 'changed', storage: { ...this.content }, stamp: String(this.stamp) },
      }
    );
    return createUpdateChecker({
      settings: desktopSettingsHost(storage, () => undefined),
      request,
      refresh: () => void storage.refresh(),
      flush: () => storage.flush(),
    });
  }

  value(key: string): Record<string, unknown> | null {
    const raw = this.content[key];
    return raw === undefined ? null : (JSON.parse(raw) as Record<string, unknown>);
  }
}

/**
 * The fake clock moved on by `ms`, timer by timer, what each one starts done before the next.
 * `jest.advanceTimersByTimeAsync` waits a real tick per timer, seconds for a few fake days
 */
export async function pass(ms: number): Promise<void> {
  const settle = async () => {
    for (let i = 0; i < 25; i++) await Promise.resolve();
  };
  const end = performance.now() + ms;
  await settle();
  for (let left = ms; left > 0; left = end - performance.now()) {
    const stop = setTimeout(() => undefined, left);
    jest.advanceTimersToNextTimer();
    clearTimeout(stop);
    await settle();
  }
}
