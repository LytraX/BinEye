/**
 * A settings-style page (docs/en/architecture/SETTINGS.md, "The screen"): the title and the section
 * list on the left, on the darker body colour, the list held at the column's right edge; the chosen
 * section's page on the right, on the lighter page colour, scrolling on its own while the list
 * stays put. The chosen section's tab has the page's colour and rounded corners on its left only,
 * so it opens into the page. The close button (×, "ESC" under it) is fixed near the top right,
 * further in as the window widens. Any page with sections can use it; the app's settings screen is
 * the first.
 */
import { useRef, type ReactNode } from 'react';
import Box from '@mui/joy/Box';
import Divider from '@mui/joy/Divider';
import IconButton from '@mui/joy/IconButton';
import ListItemDecorator from '@mui/joy/ListItemDecorator';
import Tab, { tabClasses } from '@mui/joy/Tab';
import TabList from '@mui/joy/TabList';
import TabPanel from '@mui/joy/TabPanel';
import Tabs from '@mui/joy/Tabs';
import Typography from '@mui/joy/Typography';
import { MdClose, MdSettings } from 'react-icons/md';
import { themeCssColor } from '@shared/theme/theme';
import { FlexyScrollbar } from '@ui/flexy-scrollbar/flexy-scrollbar';

export interface NavItem {
  id: string;
  label: string;
  icon?: ReactNode;
}

export interface NavGroup {
  /** The group's header (App, Tools); none for a single group */
  label?: string;
  items: readonly NavItem[];
}

export interface SettingsLayoutProps {
  /** The page's title, at the top of the list */
  title: string;
  groups: readonly NavGroup[];
  /** The id of the section shown */
  selected: string;
  onSelect: (id: string) => void;
  onClose: () => void;
  /** The close button's accessible label */
  closeLabel: string;
  /** The chosen section's page */
  children: ReactNode;
}

export function SettingsLayout({
  title,
  groups,
  selected,
  onSelect,
  onClose,
  closeLabel,
  children,
}: SettingsLayoutProps) {
  const pane = useRef<HTMLDivElement | null>(null);
  return (
    <Box sx={{ display: 'flex', flex: 1, height: '100%', minWidth: 0, overflow: 'hidden' }}>
      <Tabs
        orientation="vertical"
        value={selected}
        onChange={(_, value) => {
          if (typeof value === 'string' && value !== selected) onSelect(value);
        }}
        sx={{ flex: 1, minWidth: 0, bgcolor: 'background.body' }}
      >
        <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
          <Box
            sx={theme => ({
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-start',
              pl: 2,
              opacity: 0.6,
              fontSize: 'xl2',
              // As dim as it can still be read on the light ground
              [theme.getColorSchemeSelector('light')]: { opacity: 0.8 },
            })}
          >
            <MdSettings aria-hidden />
            <Typography
              level="title-lg"
              component="h1"
              sx={{ color: 'text.secondary', textAlign: 'left', lineHeight: 1, my: 2, ml: 1 }}
            >
              {title}
            </Typography>
          </Box>
          <Divider sx={{ mx: 2, mb: 1 }} />
          <Box
            sx={{
              display: 'flex',
              flex: 1,
              justifyContent: 'flex-end',
              mt: 2,
              minHeight: 0,
              overflowY: 'auto',
              scrollbarWidth: 'none',
            }}
          >
            <TabList
              disableUnderline
              aria-label={title}
              sx={{
                flexGrow: 0,
                flexShrink: 0,
                flexBasis: 180,
                alignSelf: 'flex-start',
                display: 'flex',
                gap: 0.5,
                [`& .${tabClasses.root}`]: {
                  fontSize: 'sm',
                  [`&[aria-selected="true"]`]: {
                    bgcolor: themeCssColor('app.settings.page'),
                    fontWeight: 'lg',
                  },
                  [`&.${tabClasses.focusVisible}`]: {
                    outlineOffset: '-4px',
                  },
                  borderTopLeftRadius: 6,
                  borderBottomLeftRadius: 6,
                  '& svg': { width: 18, height: 18 },
                },
              }}
            >
              {/* One flat list: the tab list marks its children (first, last), a fragment
                  can't take that */}
              {groups.flatMap((group, g) => [
                ...(group.label
                  ? [
                      <Typography
                        key={`group-${group.label}`}
                        level="body-sm"
                        textColor="text.tertiary"
                        role="presentation"
                        sx={{ px: 1.5, pt: g > 0 ? 2 : 0, pb: 0.5 }}
                      >
                        {group.label}
                      </Typography>,
                    ]
                  : []),
                ...group.items.map(item => (
                  <Tab
                    key={item.id}
                    value={item.id}
                    disableIndicator
                    data-settings-section={item.id}
                  >
                    {item.icon && <ListItemDecorator>{item.icon}</ListItemDecorator>}
                    {item.label}
                  </Tab>
                )),
              ])}
            </TabList>
          </Box>
        </Box>
        <Box
          sx={{
            position: 'relative',
            flex: { xs: 1, sm: 2 },
            minWidth: 0,
            bgcolor: themeCssColor('app.settings.page'),
          }}
        >
          <Box
            ref={pane}
            data-settings-pane
            sx={{
              height: '100%',
              pt: 7,
              pb: 4,
              px: 2,
              overflowY: 'auto',
              overflowX: 'hidden',
              scrollbarWidth: 'none',
              '&::-webkit-scrollbar': { display: 'none' },
            }}
          >
            <Box sx={{ pr: { xs: 2, sm: 4, md: 8, lg: 30, xl: 50 } }}>
              <TabPanel value={selected}>{children}</TabPanel>
            </Box>
          </Box>
          <FlexyScrollbar
            contentRef={pane}
            orientation="vertical"
            overlay
            visibleWhileScrolling
            wheelToHorizontal={false}
          />
        </Box>
      </Tabs>

      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          position: 'fixed',
          top: 10,
          right: { xs: 10, sm: 20, md: 30, lg: 120, xl: 250 },
        }}
      >
        <IconButton
          size="lg"
          aria-label={closeLabel}
          onClick={onClose}
          data-settings-close
          sx={{ '& svg': { fontSize: 'var(--Icon-fontSize)' } }}
        >
          <MdClose />
        </IconButton>
        <Typography level="body-xs" textColor="text.tertiary" aria-hidden>
          ESC
        </Typography>
      </Box>
    </Box>
  );
}
