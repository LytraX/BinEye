import { Box, Link, Typography } from '@mui/joy';
import { Trans, useTranslation } from 'react-i18next';
import { useMainToolbarHandler } from '../main-toolbar/use-main-toolbar-handler';

export function Welcome() {
  const { t } = useTranslation();
  const { handleNewPress, handleOpenPress } = useMainToolbarHandler();

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        flexGrow: 1,
        p: 2,
      }}
    >
      <Typography level="title-md" color="neutral">
        {t('tools.words.welcome')}
      </Typography>
      <Typography level="body-md" color="neutral">
        {t('tools.words.getStarted')}
      </Typography>
      <Box sx={{ mt: 1 }}>
        <Trans
          defaults="<create>@(titles.createDocument)</create> @(ui.or) <open>@(titles.openDocument)</open>"
          components={{
            create: <Link onClick={handleNewPress} />,
            open: <Link onClick={handleOpenPress} />,
          }}
        />
      </Box>
    </Box>
  );
}
