import { Link, useLocation } from 'react-router';
import { Box, IconButton } from '@mui/joy';
import { LuBinary, LuSettings } from 'react-icons/lu';
import cc from 'classcat';

export function SideBar() {
  const location = useLocation();

  return (
    <Box
      sx={{
        backgroundColor: 'background.surface',
        p: 0.5,
        flexDirection: 'column',
        display: 'flex',
        justifyContent: 'space-between',
        '& button': {
          color: 'text.secondary',
        },
        '& .active': {
          borderWidth: '1px',
          borderColor: '#284497bd',
          borderStyle: 'solid',
          color: '#ffca00',
          backgroundColor: 'midnightblue',
        },
        '& .active:hover': {
          backgroundColor: 'midnightblue',
          opacity: 0.8,
        },
      }}
    >
      <Box>
        <IconButton
          className={cc({ active: location.pathname.endsWith('tools/bits') })}
          component={Link}
          to="/tools/bits"
        >
          <LuBinary />
        </IconButton>
      </Box>
      <Box>
        <IconButton
          className={cc({ active: location.pathname.endsWith('settings') })}
          component={Link}
          to="/settings"
        >
          <LuSettings />
        </IconButton>
      </Box>
    </Box>
  );
}
