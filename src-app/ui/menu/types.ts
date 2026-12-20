import { ReactNode } from 'react';
import { PopperProps } from '@mui/base/Popper';
import { BoxProps } from '@mui/joy';
import { OsPlatform } from '@utils/types';

export type KeySymbolMap = Record<string, string>;

// No symbols for mobile or unknown platforms; the key names are shown as they are
export type KeySymbols = Partial<Record<OsPlatform, KeySymbolMap>>;

export interface MenuContextType {
  activeMenu: string | null;
  setActiveMenu: (menu: string | null) => void;
  /**
   * The open submenu's item, as its path of labels joined by `SUBMENU_PATH_SEPARATOR`: its
   * ancestors' submenus are open too, and one submenu at most at each level
   */
  hoveredItem: string | null;
  setHoveredItem: (item: string | null) => void;
  /** Whether the keys opened the open submenu: then it stays when the pointer leaves its item */
  submenuByKeys?: { current: boolean };
  closeAll: () => void;
}

export interface MenuItemProps {
  label: string;
  /**
   * A fixed-width column before the label, centring an icon or a chip; without one the
   * item is a plain text entry
   */
  symbol?: ReactNode;
  /** A small icon before the label, in a column as wide as it (16 px) */
  icon?: ReactNode;
  /**
   * A quiet second column after the label (BitsMixer's Query entries, the expression and
   * its count); absent, the item is as it always was
   */
  detail?: ReactNode;
  /** A path under the label, cut in its middle; a list of files has one on each item */
  line?: string;
  /** Looks less than the others, and can be chosen: a file that is gone */
  quiet?: boolean;
  /** Full explanation shown when the pointer rests on the item. */
  hint?: string;
  /**
   * Ticked with an SVG check (a junction's side that is). The group that holds
   * ticked items reserves the column for every one of them, so its labels line up — set by the
   * menu, not by the caller, through `reserveTick`
   */
  checked?: boolean;
  /** Set by the menu when any item of the group can be ticked (`checked !== undefined`) */
  reserveTick?: boolean;
  onAction?: () => void;
  shortcut?: string[];
  /**
   * A shortcut shown in the item's shortcut column but not registered: one its tool handles itself
   * (BitsMixer's Alt+B on the selected nodes). `shortcut` wins when both are given
   */
  keys?: string[];
  disabled?: boolean;
  /** `data-*` attributes for the item */
  data?: Record<`data-${string}`, string>;
  show?: boolean;
  children?: ReactNode;
  context?: MenuContextType;
  isRoot?: boolean;
  parentPath?: string[];
}

export interface MenuSurfaceProps extends Omit<BoxProps, 'children'> {
  /** The surface supplies its own inset. */
  flush?: boolean;
  children: ReactNode | ((props: { closeMenu: () => void }) => ReactNode);
  context?: MenuContextType;
  title?: string;
  show?: boolean;
}

export interface MenuHeaderProps {
  title: string;
}

export interface AppMenuProps {
  children: ReactNode;
}

export interface ContextMenuProps extends Pick<PopperProps, 'anchorEl' | 'open' | 'placement'> {
  /** The opening control when the menu is positioned at a separate anchor. */
  triggerEl?: HTMLElement;
  zIndex?: number;
  onClose: () => void;
  children: ReactNode;
}

export interface MenuGroupProps {
  show?: boolean;
  children: ReactNode;
}

export interface MenuDividerProps {
  show?: boolean;
}
