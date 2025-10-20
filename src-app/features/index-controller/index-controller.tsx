import { Alert } from '@mui/joy';
import { Welcome } from '@features/welcome';
import { useIndexControllerHandler } from './use-index-controller-handler';

export function IndexController() {
  const { isReady, loadingError } = useIndexControllerHandler();

  if (loadingError) {
    return (
      <Alert variant="outlined" color="danger" sx={{ m: 2 }}>
        {loadingError}
      </Alert>
    );
  }

  if (isReady) {
    return <Welcome />;
  }
}
