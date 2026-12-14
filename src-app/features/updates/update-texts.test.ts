/** The line Settings shows (update-status.ts) and each copy's download (update-links.ts) */
import { i18n } from '@i18n';
import type { UpdateCheckResult } from '@shared/host/bindings';
import { downloadUrl } from './update-links';
import { updateStatusText } from './update-status';

const now = new Date(2026, 11, 14, 18, 0).getTime();
const text = (
  state: { latest?: string; latestAt?: number },
  failure: UpdateCheckResult | null = null,
  current = '4.3.0'
) =>
  updateStatusText(i18n.t, {
    state: { latest: '', latestAt: 0, ...state },
    asked: { running: false, failure },
    current,
    now,
    locale: 'en',
  });

it('says the newest version and when it was read', () => {
  const latest = '4.3.0';
  const at = (...date: [number, number, number, number]) =>
    text({ latest, latestAt: new Date(2026, ...date).getTime() });
  expect(at(11, 14, 14, 5)).toBe('BinEye 4.3.0 is the newest version. Checked today at 14:05.');
  expect(at(11, 13, 23, 59)).toBe(
    'BinEye 4.3.0 is the newest version. Checked yesterday at 23:59.'
  );
  expect(at(11, 1, 0, 5)).toBe(
    'BinEye 4.3.0 is the newest version. Checked on Dec 1, 2026 at 00:05.'
  );
  // The clock was set back since
  expect(at(11, 15, 9, 0)).toBe('BinEye 4.3.0 is the newest version.');
  expect(text({})).toBe('Not checked yet.');
});

it('says a newer version, and a copy that is ahead of the released one', () => {
  expect(text({ latest: '4.4.0', latestAt: now })).toBe('BinEye 4.4.0 is available');
  expect(text({ latest: '4.2.0' })).toBe(
    'You have BinEye 4.3.0. The newest released version is 4.2.0.'
  );
});

it('says why the user’s check failed', () => {
  const failed = (failure: Omit<UpdateCheckResult, 'success'>) =>
    text({ latest: '4.3.0' }, { success: false, ...failure });
  expect(failed({ error: 'offline' })).toContain('couldn’t be reached');
  expect(failed({ error: 'timeout' })).toContain('didn’t answer in time');
  expect(failed({ error: 'http', status: 503 })).toContain('(503)');
  expect(failed({ error: 'invalid' })).toContain('couldn’t be read');
});

it.each([
  ['windows-installer', 'x64', '/downloads/win64-installer'],
  ['windows-installer', 'arm64', '/downloads/win-arm64-installer'],
  ['windows-portable', 'x64', '/downloads/win64-portable'],
  ['windows-portable', 'arm64', '/downloads/win-arm64-portable'],
  ['macos', 'arm64', '/downloads/macos-arm64'],
  ['macos', 'x64', '/downloads/macos-x64'],
  ['appimage', 'x64', '/downloads/linux-x64-appimage'],
  ['snap', 'x64', ''],
] as const)('%s on %s downloads %s', (kind, arch, path) => {
  expect(downloadUrl(kind, arch)).toBe(`https://bineye.lytrax.io${path}`);
});
