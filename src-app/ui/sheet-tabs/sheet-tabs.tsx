/**
 * The sheet tabs: Words' strip, shared with BitsMixer, as the file row is
 * (`ui/file-toolbar`). One tab per sheet in the document's order, in the sheet's colour (full when
 * active, faint when not); the close button shows on the active tab and on hover; a double-click
 * renames in the edit popper; the `+` after the tabs adds a sheet. The strip scrolls sideways under
 * a thin scrollbar on hover. What comes after the strip (the sheets) is the children, inside the
 * same Joy `Tabs`.
 */
import React, { useRef } from 'react';
import { Tabs, TabList, Tab, Box, tabClasses, List, ListItemButton, ListItem } from '@mui/joy';
import { LuPlus as AddIcon, LuX as CloseIcon } from 'react-icons/lu';
import Color from 'color';
import { useEditPopper } from '@ui/edit-popper';
import { FlexyScrollbar, FlexyScrollbarHandle } from '@ui/flexy-scrollbar/flexy-scrollbar';

export interface SheetTabItem {
  id: string;
  displayName: string;
  /** The tab's colour: the sheet's accent when active, faint when not */
  color: string;
}

export interface SheetTabsProps {
  tabs: SheetTabItem[];
  activeIndex: number;
  onSelect: (index: number) => void;
  /** The strip shows (Words: only with a document) */
  shown?: boolean;
  /** Tabs have a close button */
  closable: boolean;
  onClose: (id: string, event: React.MouseEvent) => void;
  /** A new name, trimmed, not empty, other than the old one */
  onRename: (id: string, displayName: string) => void;
  onAdd: () => void;
  /** A right-click on a tab: the tool's menu for it (BitsMixer's *Collapse all into a chain*) */
  onTabContextMenu?: (id: string, event: React.MouseEvent) => void;
  tabsRef?: React.RefObject<HTMLDivElement | null>;
  addButtonRef?: React.RefObject<HTMLDivElement | null>;
  scrollbarRef?: React.RefObject<FlexyScrollbarHandle | null>;
  /** `data-*` attributes for the strip (the e2e checks find it) */
  data?: Record<`data-${string}`, string>;
  /** Before the tabs, in the same row (BitsMixer's breadcrumb while a chain's definition is open) */
  lead?: React.ReactNode;
  /** After the `+`, at the row's right end (the breadcrumb's bar) */
  trail?: React.ReactNode;
  children?: React.ReactNode;
}

/** The row's height with a tab in it (a tab is 36 px with its border), with no tab in it too */
const TAB_ROW = 'calc(36px + 2 * 0.6 * var(--joy-spacing, 8px))';

/** A tab's colour from a sheet's accent: the accent when active, at 0.3 when not */
export function tabColor(accent: string, active: boolean): string {
  return active ? accent : Color(accent).alpha(0.3).hexa();
}

export function SheetTabs({
  tabs,
  activeIndex,
  onSelect,
  shown = true,
  closable,
  onClose,
  onRename,
  onAdd,
  onTabContextMenu,
  tabsRef,
  addButtonRef,
  scrollbarRef,
  data,
  lead,
  trail,
  children,
}: SheetTabsProps) {
  const { openEditPopper, closeEditPopper } = useEditPopper();
  const ownTabsRef = useRef<HTMLDivElement>(null);
  const listRef = tabsRef ?? ownTabsRef;

  const handleTabChange = (_event: React.SyntheticEvent | null, value: string | number | null) => {
    if (typeof value === 'number' && tabs[value]) onSelect(value);
  };

  const handleRename = (sheetId: string, currentName: string) => (event: React.MouseEvent) => {
    event.stopPropagation();

    openEditPopper({
      anchorEl: event.currentTarget as HTMLElement,
      defaultValue: currentName,
      onConfirm: value => {
        const newName = value.trim();

        if (!newName) {
          return {
            valid: false,
            error: 'Sheet name cannot be empty.',
          };
        }

        if (newName === currentName) {
          return;
        }

        onRename(sheetId, newName);
      },
      onClose: () => {
        closeEditPopper();
      },
    });
  };

  return (
    <Tabs
      value={activeIndex}
      onChange={handleTabChange}
      sx={{
        flex: 1,
        // A flex child shrinks to its column, so what's under the strip scrolls inside the window
        // instead of growing past it (BitsMixer's picker list)
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: 'transparent',
      }}
    >
      <Box
        sx={{
          position: 'relative',
          backgroundColor: '#21252b',
          paddingBottom: shown ? 0 : '1px',
        }}
        {...data}
      >
        <Box
          sx={{
            display: shown ? 'flex' : 'none',
            px: 0.5,
            py: 0.6,
            // With a breadcrumb, the row keeps a tab's height when no tab is left in it
            ...(lead || trail
              ? { alignItems: 'center', minHeight: TAB_ROW, boxSizing: 'border-box' }
              : {}),
          }}
        >
          {lead}
          <TabList
            ref={listRef}
            disableUnderline
            sx={{
              gap: 0.5,
              overflowX: 'hidden',
              flexWrap: 'nowrap',
              [`& .${tabClasses.root}`]: {
                fontSize: 'sm',
              },
            }}
          >
            {tabs.map((sheet, index) => {
              const sheetId = sheet.id;
              const isActive = index === activeIndex;
              const color = sheet.color;

              return (
                <Tab
                  key={sheetId}
                  disableIndicator
                  value={index}
                  onDoubleClick={handleRename(sheetId, sheet.displayName)}
                  onContextMenu={
                    onTabContextMenu
                      ? (event: React.MouseEvent) => {
                          event.preventDefault();
                          onTabContextMenu(sheetId, event);
                        }
                      : undefined
                  }
                  data-sheet-tab={sheetId}
                  sx={{
                    '--ListItem-paddingLeft': '0.7rem',
                    '--ListItem-paddingRight': '0.5rem',
                    '--variant-plainActiveBg': color,
                    '--variant-plainHoverBg': Color(color).alpha(0.5).hexa(),
                    '--border-color': Color(color).darken(0.2).hexa(),
                    display: 'flex',
                    alignItems: 'center',
                    borderRadius: 6,
                    border: '2px solid var(--border-color)',
                    backgroundColor: color,
                    opacity: isActive ? 0.8 : 0.7,
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                    '&:hover': {
                      opacity: 1,
                    },
                    gap: 1,
                    '&:hover .close-button': {
                      opacity: 1,
                    },
                  }}
                >
                  <span style={{ pointerEvents: 'none' }}>{sheet.displayName}</span>
                  {closable && (
                    <Box
                      component="span"
                      className="close-button"
                      onClick={(event: React.MouseEvent) => {
                        event.stopPropagation();
                        onClose(sheetId, event);
                      }}
                      data-sheet-tab-close={sheetId}
                      sx={{
                        opacity: isActive ? 1 : 0,
                        transition: 'opacity 0.2s',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: 20,
                        height: 20,
                        fontSize: 16,
                        borderRadius: 3,
                        '&:hover': {
                          backgroundColor: '#0000004b',
                          color: 'danger.solidColor',
                        },
                      }}
                    >
                      <CloseIcon />
                    </Box>
                  )}
                </Tab>
              );
            })}
          </TabList>
          <Box />
          <List sx={{ flexGrow: 'unset', '--ListDivider-gap': '0px', ml: 0.5 }}>
            <ListItem>
              <ListItemButton
                ref={addButtonRef}
                sx={{ borderRadius: 6 }}
                onClick={onAdd}
                data-sheet-tab-add=""
              >
                <AddIcon />
              </ListItemButton>
            </ListItem>
          </List>
          {trail}
        </Box>
        <FlexyScrollbar
          ref={scrollbarRef}
          contentRef={listRef}
          orientation="horizontal"
          size={6}
          visibleOnHover={true}
        />
      </Box>
      {children}
    </Tabs>
  );
}
