/**
 * The persistent storage request (persistent-storage.ts): only the installed app asks, only when
 * the storage isn't persistent yet, and only once ever.
 */
import type { KeyValueStorage } from './host-storage';
import { askPersistentStorage, PERSIST_ASKED_KEY } from './persistent-storage';

function memory(): KeyValueStorage {
  const m = new Map<string, string>();
  return {
    getItem: k => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: k => void m.delete(k),
    keys: () => [...m.keys()],
  };
}

function manager(persisted: boolean) {
  return {
    persisted: jest.fn(() => Promise.resolve(persisted)),
    persist: jest.fn(() => Promise.resolve(true)),
  };
}

describe('the persistent storage request', () => {
  it('never asks in a browser tab', async () => {
    const storage = manager(false);
    const record = memory();
    await expect(askPersistentStorage({ installed: false, record, storage })).resolves.toBe(false);
    expect(storage.persist).not.toHaveBeenCalled();
    expect(record.getItem(PERSIST_ASKED_KEY)).toBeNull();
  });

  it('asks the installed app once, and records it', async () => {
    const storage = manager(false);
    const record = memory();
    await expect(askPersistentStorage({ installed: true, record, storage })).resolves.toBe(true);
    expect(storage.persist).toHaveBeenCalledTimes(1);
    expect(record.getItem(PERSIST_ASKED_KEY)).not.toBeNull();
    // The next start: asked before, whatever the answer was
    await expect(askPersistentStorage({ installed: true, record, storage })).resolves.toBe(false);
    expect(storage.persist).toHaveBeenCalledTimes(1);
  });

  it('does not ask when the storage is persistent already', async () => {
    const storage = manager(true);
    const record = memory();
    await expect(askPersistentStorage({ installed: true, record, storage })).resolves.toBe(false);
    expect(storage.persist).not.toHaveBeenCalled();
  });
});
