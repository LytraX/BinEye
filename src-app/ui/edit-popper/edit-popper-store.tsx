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
  /** The value it was opened with */
  initial: string;
  placeholder?: string;
  popperProps?: AnyPopperProps;
  /** What is typed is confirmed when it's left by a press elsewhere, not dropped */
  takesOnLeave?: boolean;
  error?: string;
  onConfirm?: ConfirmationCallback;
  onClose?: () => void;
  setValue: (value: string) => void;
  setError: (error: string) => void;
  resetError: () => void;
  openPopper: (props: {
    anchorEl: AnchorElement;
    defaultValue?: string;
    /** Shown while the field is empty: what an empty value stands for */
    placeholder?: string;
    popperProps?: AnyPopperProps;
    takesOnLeave?: boolean;
    onConfirm: ConfirmationCallback;
    onClose: () => void;
  }) => void;
  closePopper: () => void;
}

export const useEditPopperStore = create<EditPopperState>(set => ({
  open: false,
  anchorEl: null,
  value: '',
  initial: '',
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
  openPopper: ({
    anchorEl,
    defaultValue,
    placeholder,
    popperProps,
    takesOnLeave,
    onConfirm,
    onClose,
  }) => {
    set({
      open: true,
      anchorEl,
      value: defaultValue ?? '',
      initial: defaultValue ?? '',
      placeholder,
      popperProps,
      takesOnLeave,
      error: undefined,
      onConfirm,
      onClose,
    });
  },
  closePopper: () => {
    set({
      open: false,
      anchorEl: null,
      value: '',
      initial: '',
      placeholder: undefined,
      popperProps: {},
      takesOnLeave: undefined,
      error: undefined,
      onConfirm: undefined,
      onClose: undefined,
    });
  },
}));
