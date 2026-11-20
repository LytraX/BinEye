import { create } from 'zustand';
import { PopperProps } from '@mui/base/Popper';

type AnchorElement = Pick<PopperProps, 'anchorEl'>['anchorEl'];
export type AcceptedPopperProps = Omit<PopperProps, 'anchorEl' | 'open'>;
export type AnyPopperProps = Partial<AcceptedPopperProps>;

type ConfirmationCallbackResult =
  | {
      valid: true;
    }
  | {
      valid: false;
      error: string;
    };

// eslint-disable-next-line @typescript-eslint/no-invalid-void-type
type ConfirmationCallback = (value: string) => void | ConfirmationCallbackResult;

interface EditPopperState {
  open: boolean;
  anchorEl: AnchorElement;
  value: string;
  popperProps?: AnyPopperProps;
  error?: string;
  onConfirm?: ConfirmationCallback;
  onClose?: () => void;
  /** A text area: Enter breaks a line, Ctrl+Enter (Cmd+Enter) confirms (task 118, the text control) */
  multiline?: boolean;
  /** A quiet line under the field (what it takes) */
  hint?: string;
  setValue: (value: string) => void;
  setError: (error: string) => void;
  resetError: () => void;
  openPopper: (props: {
    anchorEl: AnchorElement;
    defaultValue?: string;
    popperProps?: AnyPopperProps;
    onConfirm: ConfirmationCallback;
    onClose: () => void;
    multiline?: boolean;
    hint?: string;
  }) => void;
  closePopper: () => void;
}

export const useEditPopperStore = create<EditPopperState>(set => ({
  open: false,
  anchorEl: null,
  value: '',
  popperProps: {},
  error: undefined,
  onConfirm: undefined,
  onClose: undefined,
  setValue: value => {
    set({ value });
  },
  setError: error => {
    set({ error });
  },
  resetError: () => {
    set({ error: undefined });
  },
  openPopper: ({ anchorEl, defaultValue, popperProps, onConfirm, onClose, multiline, hint }) => {
    set({
      open: true,
      anchorEl,
      value: defaultValue ?? '',
      popperProps,
      onConfirm,
      onClose,
      multiline: multiline ?? false,
      hint,
    });
  },
  closePopper: () => {
    set({
      open: false,
      anchorEl: null,
      value: '',
      popperProps: {},
      error: undefined,
      onConfirm: undefined,
      onClose: undefined,
      multiline: false,
      hint: undefined,
    });
  },
}));
