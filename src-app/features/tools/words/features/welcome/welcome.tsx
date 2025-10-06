import { Box, Link, Typography } from '@mui/joy';
import { useSheetsStore } from '@/words/stores/sheets-store';

export function Welcome() {
  const addSheet = useSheetsStore(state => state.addSheet);

  const handleAddSheet = () => {
    addSheet();
  };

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
        Welcome to Words tool!
      </Typography>
      <Typography level="body-md" color="neutral">
        Select or add a sheet to get started.
      </Typography>
      <Box sx={{ mt: 1 }}>
        <Link onClick={handleAddSheet} sx={{ ml: 1 }}>
          Create new sheet
        </Link>
      </Box>
    </Box>
  );
}
