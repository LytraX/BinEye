/**
 * Settings, General, in the AppImage only: BinEye in the desktop's applications menu. The host says
 * what is there and decides what may be written (docs/en/architecture/HOST.md, "The applications
 * menu"); nothing is written before a press.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Box from '@mui/joy/Box';
import Button from '@mui/joy/Button';
import {
  HostErrorCodes,
  MenuEntryStates,
  type MenuEntryResult,
  type MenuEntryState,
} from '@shared/host/bindings';
import { ask } from '@shared/ui/dialog-system/ask';
import { OptionDivider, SettingRow } from '@ui/settings-page';

/** Each state's line and buttons; `null`: nothing to offer, and nothing to say */
const ROWS: Record<MenuEntryState, { hint: string; add?: string; removes?: boolean } | null> = {
  [MenuEntryStates.Unavailable]: null,
  [MenuEntryStates.None]: { hint: 'offer', add: 'add' },
  [MenuEntryStates.Foreign]: { hint: 'offer', add: 'add' },
  [MenuEntryStates.Added]: { hint: 'added', removes: true },
  [MenuEntryStates.OtherVersion]: { hint: 'otherVersion', add: 'useThis', removes: true },
  [MenuEntryStates.Elsewhere]: { hint: 'elsewhere' },
};

export function MenuEntryRow() {
  const { t } = useTranslation();
  const [entry, setEntry] = useState<MenuEntryResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [isBusy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void window.menuEntry?.().then(found => live && setEntry(found));
    return () => {
      live = false;
    };
  }, []);

  const row = entry && ROWS[entry.state];
  if (!row) return null;

  const run = async (work: () => Promise<MenuEntryResult | undefined>, failed: string) => {
    setBusy(true);
    setFailure(null);
    const result = await work();
    setBusy(false);
    if (!result) return;
    setEntry(result);
    if (result.error === HostErrorCodes.FileWriteFailed) setFailure(failed);
  };

  const add = async () => {
    const result = await window.addToMenu?.(false);
    if (result?.error !== HostErrorCodes.WouldReplace) return result;
    const yes = await ask({
      title: t('ui.settings.menuEntry.replaceTitle'),
      content: t('ui.settings.menuEntry.replaceText'),
      icon: 'warning',
      buttons: [{ label: t('ui.settings.menuEntry.replace'), value: true }],
      cancel: t('ui.settings.menuEntry.cancel'),
    });
    return yes ? window.addToMenu?.(true) : result;
  };

  const button = (label: string, onClick: () => void) => (
    <Button
      size="sm"
      variant="outlined"
      color="neutral"
      disabled={isBusy}
      sx={{ whiteSpace: 'nowrap' }}
      onClick={onClick}
    >
      {t(`ui.settings.menuEntry.${label}`)}
    </Button>
  );

  return (
    <>
      <SettingRow
        id="menuEntry"
        label={t('ui.settings.menuEntry.title')}
        hint={t(`ui.settings.menuEntry.${row.hint}`)}
        control={
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
            {row.add && button(row.add, () => void run(add, 'addFailed'))}
            {row.removes &&
              button(
                'remove',
                () => void run(async () => window.removeFromMenu?.(), 'removeFailed')
              )}
          </Box>
        }
        note={
          (entry.path || failure) && (
            <>
              {entry.path && (
                <Box component="span" sx={{ display: 'block', overflowWrap: 'anywhere' }}>
                  {entry.path}
                </Box>
              )}
              {failure && <span role="alert">{t(`ui.settings.menuEntry.${failure}`)}</span>}
            </>
          )
        }
      />
      <OptionDivider />
    </>
  );
}
