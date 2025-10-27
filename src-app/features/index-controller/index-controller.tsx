import { Alert, IconButton } from '@mui/joy';
import { CgCloseR } from 'react-icons/cg';
import { Welcome } from '@features/welcome';
import { useIndexControllerHandler } from './use-index-controller-handler';

export function IndexController() {
  const { isReady, loadingError } = useIndexControllerHandler();

  if (loadingError) {
    const { message, color, onClose } = loadingError;
    return (
      <Alert
        variant="outlined"
        color={color ?? 'danger'}
        sx={{ m: 2 }}
        endDecorator={
          onClose ? (
            <IconButton variant="plain" size="sm" color="neutral">
              <CgCloseR />
            </IconButton>
          ) : undefined
        }
      >
        {message}
      </Alert>
    );
  }

  if (isReady) {
    return <Welcome />;
  }
}
