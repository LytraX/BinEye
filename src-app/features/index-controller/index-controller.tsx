import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, IconButton } from '@mui/joy';
import { CgCloseR } from 'react-icons/cg';
import { Welcome } from '@features/welcome';
import { markToolPainted } from '@utils/load-marks';
import { useIndexControllerHandler } from './use-index-controller-handler';

export function IndexController() {
  const { t } = useTranslation();
  const { isReady, loadingError } = useIndexControllerHandler();
  // The index is the start's end when it stays (a first start, the plain web; LOADING.md), its
  // launch error too
  useEffect(() => {
    if (isReady || loadingError) markToolPainted();
  }, [isReady, loadingError]);

  const { message, color, onClose } = loadingError ?? {};
  const alert = loadingError && (
    <Alert
      data-start-error
      variant="outlined"
      color={color ?? 'danger'}
      // Over the start screen it has the page's own room
      sx={isReady ? undefined : { m: 2 }}
      endDecorator={
        onClose && (
          <IconButton
            variant="plain"
            size="sm"
            color="neutral"
            aria-label={t('ui.close')}
            onClick={onClose}
          >
            <CgCloseR />
          </IconButton>
        )
      }
    >
      {message}
    </Alert>
  );

  return isReady ? <Welcome notice={alert} /> : alert;
}
