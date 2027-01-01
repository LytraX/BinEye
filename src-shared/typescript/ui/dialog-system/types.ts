import { ButtonProps } from '@mui/joy';

export interface DialogAction extends Pick<ButtonProps, 'startDecorator' | 'variant' | 'color'> {
  text: string;
  onAction: () => void | Promise<void>;
}

export interface DialogConfig {
  title: string;
  content: React.ReactNode | string;
  icon?: 'info' | 'warning' | 'error' | 'success' | 'prompt';
  onConfirm?: () => void | Promise<void>;
  onCancel?: () => void;
  onClose?: () => void;
  confirmText?: string;
  cancelText?: string;
  confirmButtonProps?: Partial<ButtonProps>;
  cancelButtonProps?: Partial<ButtonProps>;
  showCancel?: boolean;
  actions?: DialogAction[];
  /** At the start of the buttons' row */
  aside?: React.ReactNode;
  /** Cancel stays enabled while the confirm's work runs (the work stops at Cancel) */
  cancelWhileLoading?: boolean;
  /** Where it opens; the page's own window without it */
  window?: Window;
}

export interface DialogState extends DialogConfig {
  open: boolean;
  isLoading: boolean;
}

export interface DialogStore extends DialogState {
  openDialog: (config: DialogConfig) => void;
  closeDialog: () => void;
  setDialogLoading: (loading: boolean) => void;
}
