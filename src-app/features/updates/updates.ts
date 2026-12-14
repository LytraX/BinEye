/**
 * The update check of this copy of BinEye (docs/en/architecture/UPDATES.md), or null where BinEye
 * has another way to be updated: the host gives the binding only to the copies that check.
 */
import pkg from '@root/package.json';
import { desktop, flushHostStorage } from '@utils/store/host-storage';
import { settingsHost } from '@utils/store/settings';
import { createUpdateChecker, type UpdateChecker } from './update-checker';

const request = window.checkForUpdate;

export const updates: UpdateChecker | null =
  request && desktop
    ? createUpdateChecker({
        settings: settingsHost,
        request: () => request(),
        refresh: () => void desktop?.refresh(),
        flush: flushHostStorage,
      })
    : null;

export const CURRENT_VERSION = pkg.version;
