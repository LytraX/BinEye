/**
 * Settings, Secrets: those kept on this device, by name, and how they are protected. No value is
 * shown here. Desktop only, as only its host keeps them (register-secrets.ts)
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuEllipsis, LuPlus } from 'react-icons/lu';
import Alert from '@mui/joy/Alert';
import Box from '@mui/joy/Box';
import Button, { type ButtonProps } from '@mui/joy/Button';
import IconButton from '@mui/joy/IconButton';
import Typography from '@mui/joy/Typography';
import {
  isRefused,
  type DeviceSecret,
  type DeviceSecretsBy,
  type DeviceSecretsRequest,
} from '@shared/tools/bitsmixer/device-secrets';
import { showSnack } from '@shared/ui/snack';
import {
  askNewPassword,
  askSecret,
  askToDelete,
  askToStartEmpty,
  deviceErrorText,
  noSystemText,
  openDevice,
  unlockDevice,
} from '@features/secrets/device-dialogs';
import {
  changeDevice,
  readDeviceList,
  stopWaiting,
  useDeviceSecrets,
} from '@features/secrets/device-store';
import { ContextMenu } from '@ui/menu';
import { QuietLine, SectionTitle, SettingGroup, SettingOptions } from '@ui/settings-page';

const K = 'ui.secrets';

async function change(request: DeviceSecretsRequest): Promise<void> {
  const reply = await changeDevice(request);
  if (isRefused(reply)) void showSnack(deviceErrorText(reply.error), { variant: 'error' });
}

const add = async () => {
  if (await openDevice()) await askSecret();
};
const changeValue = async (secret: DeviceSecret) => {
  if (await openDevice()) await askSecret(secret);
};
const remove = async (secret: DeviceSecret) => {
  if ((await askToDelete(secret)) && (await openDevice()))
    await change({ op: 'delete', id: secret.id });
};
const protect = async (by: DeviceSecretsBy) => {
  if (!(await openDevice())) return;
  if (by === 'system') return change({ op: 'protect', by });
  // With no file and no keyring it was set just now
  if (useDeviceSecrets.getState().list?.by !== 'password') await askNewPassword();
};
const changePassword = async () => {
  if (await openDevice()) await askNewPassword();
};
const startEmpty = async () => {
  if (await askToStartEmpty()) await change({ op: 'startEmpty' });
};

/** The section's small button */
const Act = (props: ButtonProps) => (
  <Button
    size="sm"
    variant="outlined"
    color="neutral"
    {...props}
    sx={{ whiteSpace: 'nowrap', ...props.sx }}
  />
);

function SecretRow({ secret, isOpen }: { secret: DeviceSecret; isOpen: boolean }) {
  const { t, i18n } = useTranslation();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const date = new Date(secret.changed).toLocaleDateString(i18n.language, { dateStyle: 'medium' });
  const item = (label: string, onAction: () => Promise<void>) => (
    <ContextMenu.Item
      label={label}
      onAction={() => {
        setMenu(null);
        void onAction();
      }}
    />
  );
  return (
    <Box
      component="li"
      data-secret={secret.name}
      sx={{ display: 'flex', alignItems: 'center', gap: 1.5, minWidth: 0, minHeight: 32 }}
    >
      <Typography level="body-sm" sx={{ flex: '1 1 0', minWidth: 0, overflowWrap: 'anywhere' }}>
        {secret.name}
      </Typography>
      <Typography level="body-xs" textColor="text.tertiary" sx={{ whiteSpace: 'nowrap' }}>
        {t(`${K}.changedOn`, { date })}
      </Typography>
      {isOpen && (
        <IconButton
          size="sm"
          variant="plain"
          color="neutral"
          aria-label={t(`${K}.options`, { name: secret.name })}
          aria-haspopup="menu"
          onClick={e => setMenu(menu ? null : e.currentTarget)}
        >
          <LuEllipsis />
        </IconButton>
      )}
      <ContextMenu
        open={menu !== null}
        anchorEl={menu}
        placement="bottom-end"
        onClose={() => setMenu(null)}
      >
        {item(t(`${K}.changeValue`), () => changeValue(secret))}
        {item(t(`${K}.deleteIt`), () => remove(secret))}
      </ContextMenu>
    </Box>
  );
}

/** Why they can't be opened, and what can be done about it */
function Trouble({ text, canStartEmpty }: { text: string; canStartEmpty: boolean }) {
  const { t } = useTranslation();
  return (
    <Box sx={{ mb: 3 }} data-secrets-trouble>
      <Alert color="warning" variant="soft">
        {text}
      </Alert>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 1.5 }}>
        <Act onClick={() => void unlockDevice()}>{t(`${K}.tryAgain`)}</Act>
        {canStartEmpty && <Act onClick={() => void startEmpty()}>{t(`${K}.startEmpty.open`)}</Act>}
      </Box>
    </Box>
  );
}

function Waiting() {
  const { t } = useTranslation();
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 2 }} role="status">
      <QuietLine>{t(`${K}.waiting`)}</QuietLine>
      <Act onClick={stopWaiting}>{t(`${K}.stopWaiting`)}</Act>
    </Box>
  );
}

export function SecretsSection() {
  const { t } = useTranslation();
  const list = useDeviceSecrets(s => s.list);
  const isFailed = useDeviceSecrets(s => s.isFailed);
  const isWaiting = useDeviceSecrets(s => s.isWaiting);

  // Another window may have changed them meanwhile
  useEffect(() => {
    const read = () => void readDeviceList();
    read();
    window.addEventListener('focus', read);
    return () => window.removeEventListener('focus', read);
  }, []);

  const title = <SectionTitle>{t(`${K}.title`)}</SectionTitle>;
  if (!list)
    return (
      <>
        {title}
        {isFailed && <Trouble text={deviceErrorText('failed')} canStartEmpty={false} />}
      </>
    );

  const { state, by, secrets, system } = list;
  const isOpen = state === 'none' || state === 'ready' || state === 'locked';
  const chosen = by ?? (system.available ? 'system' : null);
  return (
    <>
      {title}
      {isWaiting && <Waiting />}
      {!isOpen && <Trouble text={deviceErrorText(state)} canStartEmpty={state !== 'newer'} />}
      <SettingGroup title={t(`${K}.kept`)}>
        {secrets.length > 0 ? (
          <Box
            component="ul"
            data-secrets
            sx={{ listStyle: 'none', p: 0, m: 0, display: 'grid', gap: 0.5 }}
          >
            {secrets.map(secret => (
              <SecretRow key={secret.id} secret={secret} isOpen={isOpen} />
            ))}
          </Box>
        ) : (
          isOpen && <QuietLine>{t(`${K}.none`)}</QuietLine>
        )}
        {isOpen && (
          <Act startDecorator={<LuPlus />} sx={{ mt: 2 }} onClick={() => void add()}>
            {t(`${K}.add.open`)}
          </Act>
        )}
      </SettingGroup>
      {isOpen && (
        <SettingGroup title={t(`${K}.protection`)}>
          <SettingOptions<DeviceSecretsBy>
            label={t(`${K}.protection`)}
            value={chosen}
            options={[
              {
                value: 'system',
                text: t(`${K}.by.system`),
                hint: noSystemText() ?? t(`${K}.by.systemHint`),
                disabled: !system.available,
              },
              {
                value: 'password',
                text: t(`${K}.by.password`),
                hint: t(`${K}.by.passwordHint`),
              },
            ]}
            onChange={by => void protect(by)}
          />
          {by === 'password' && (
            <Box
              sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', mt: 2.5 }}
            >
              <Act onClick={() => void changePassword()}>{t(`${K}.changePassword.open`)}</Act>
              {state === 'locked' ? (
                <Act onClick={() => void unlockDevice()}>{t(`${K}.unlock.open`)}</Act>
              ) : (
                <Act onClick={() => void change({ op: 'lock' })}>{t(`${K}.lockNow`)}</Act>
              )}
              <QuietLine>{t(`${K}.${state === 'locked' ? 'lockedHint' : 'lockHint'}`)}</QuietLine>
            </Box>
          )}
          {by === 'system' && state === 'locked' && (
            <Box
              sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', mt: 2.5 }}
            >
              <Act onClick={() => void unlockDevice()}>{t(`${K}.unlock.open`)}</Act>
              <QuietLine>{t(`${K}.keyringLocked`)}</QuietLine>
            </Box>
          )}
        </SettingGroup>
      )}
    </>
  );
}
