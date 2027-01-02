import { createContext } from 'react';

export const layers = {
  menu: 1000,
  canvasHint: 1100,
  valuePopover: 1200,
  valuePopoverListbox: 1201,
  modal: 1300,
  snackbar: 1400,
  tooltip: 1500,
  dragCover: 1600,
} as const;

export const HintLayer = createContext<number>(layers.tooltip);
/** A menu of something that lies over the page has to lie over that */
export const MenuLayer = createContext<number>(layers.menu);
