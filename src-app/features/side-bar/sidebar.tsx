import { Link, useLocation } from 'react-router';
import { Box, IconButton } from '@mui/joy';
import AppIcon from '@assets/appicon.svg?react';
import WordsIcon from '@assets/wordsicon.svg?react';
import BitsMixerIcon from '@assets/bitsmixericon.svg?react';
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
          '&.home': {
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
          borderTopRightRadius: 16,
          borderTopLeftRadius: 2,
          borderBottomLeftRadius: 16,
          borderBottomRightRadius: 2,
        },
        '& .active:hover': {
          backgroundColor: 'midnightblue',
          opacity: 0.8,
        },
      }}
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <IconButton className="home" component={Link} to="/">
          <AppIcon width={24} height={24} aria-label="About the app" />
        </IconButton>
        <IconButton
          className={cc({ active: location.pathname.endsWith('tools/words') })}
          component={Link}
          to="/tools/words"
        >
          <WordsIcon width={24} height={24} aria-label="Words" />
        </IconButton>
        <IconButton
          className={cc({ active: location.pathname.endsWith('tools/bitsmixer') })}
          component={Link}
          to="/tools/bitsmixer"
        >
          <BitsMixerIcon width={24} height={24} aria-label="BitsMixer" />
        </IconButton>
      </Box>
    </Box>
  );
}
