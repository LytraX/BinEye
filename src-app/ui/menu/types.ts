import { ReactNode } from 'react';
import { PopperProps } from '@mui/base/Popper';
import { OsPlatform } from '@utils/types';

export type KeySymbolMap = Record<string, string>;

export type KeySymbols = Record<Exclude<OsPlatform, 'android' | 'ios' | 'unknown'>, KeySymbolMap>;

export interface MenuContextType {
  activeMenu: string | null;
  setActiveMenu: (menu: string | null) => void;
  hoveredItem: string | null;
  setHoveredItem: (item: string | null) => void;
  closeAll: () => void;
}

export interface MenuItemProps {
  label: string;
  onAction?: () => void;
  shortcut?: string[];
  disabled?: boolean;
  children?: ReactNode;
  context?: MenuContextType;
  isRoot?: boolean;
  parentPath?: string[];
}

export interface MenuSurfaceProps {
  children: ReactNode | ((props: { closeMenu: () => void }) => ReactNode);
  context?: MenuContextType;
}

export interface AppMenuProps {
  children: ReactNode;
}

export interface ContextMenuProps extends Pick<PopperProps, 'anchorEl' | 'open' | 'placement'> {
  onClose: () => void;
  children: ReactNode;
}
