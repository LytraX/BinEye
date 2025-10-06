import { Link, useLocation } from 'react-router';
import { Box, IconButton } from '@mui/joy';
import { LuBinary, LuSettings } from 'react-icons/lu';
import AppIcon from '@assets/appicon.svg';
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
        '& a': {
          color: 'text.secondary',
          '&.about': {
            opacity: 0.8,
            '&:hover': {
              opacity: 1,
            },
          },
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
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <IconButton className="about" component={Link} to="/about">
          <img src={AppIcon} alt="About the app" width={24} height={24} />
        </IconButton>
        <IconButton
          className={cc({ active: location.pathname.endsWith('tools/words') })}
          component={Link}
          to="/tools/words"
        >
          <LuBinary />
        </IconButton>
      </Box>
      {/* <Box>
        <IconButton
          className={cc({ active: location.pathname.endsWith('settings') })}
          component={Link}
          to="/settings"
        >
          <LuSettings />
        </IconButton>
      </Box> */}
    </Box>
  );
}
