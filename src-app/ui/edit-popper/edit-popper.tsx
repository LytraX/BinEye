import { useEffect, useLayoutEffect, useRef } from 'react';
import { FormControl, FormHelperText, Input } from '@mui/joy';
import { ClickAwayListener } from '@mui/base/ClickAwayListener';
import { Popover } from '@ui/popover/popover';
import { ControlSurface } from '@ui/control-surface';
import { isNode, ownerWindowOf } from '@ui/owner-window';
import { WindowStyles } from '@ui/window-portal/window-styles';
import { useEditPopperStore } from './edit-popper-store';
import { useUncommitted } from '@ui/controls/uncommitted';

export function EditPopper() {
  const {
    open,
    anchorEl,
    value,
    initial,
    placeholder,
    error,
    popperProps,
    takesOnLeave,
    onClose,
    setValue,
    setError,
    resetError,
    onConfirm,
    closePopper,
  } = useEditPopperStore(state => ({
    open: state.open,
    anchorEl: state.anchorEl,
    value: state.value,
    initial: state.initial,
    placeholder: state.placeholder,
    error: state.error,
    popperProps: state.popperProps,
    takesOnLeave: state.takesOnLeave,
    setValue: state.setValue,
    setError: state.setError,
    resetError: state.resetError,
    onClose: state.onClose,
    onConfirm: state.onConfirm,
    closePopper: state.closePopper,
  }));

  // The popper is the app's one, but it opens in the window its anchor is in
  const anchorNode =
    anchorEl && typeof anchorEl !== 'function'
      ? 'nodeType' in anchorEl
        ? anchorEl
        : anchorEl.contextElement
      : undefined;
  const win = ownerWindowOf(anchorNode);

  const confirm = () => {
    // What it's the name of isn't shown any more, and another sheet's can have the same id
    if (anchorNode?.isConnected === false) {
      closePopper();
      return;
    }
    const result = onConfirm?.(value);
    if (result?.valid === false) {
      setError(result.error);
      return;
    }
    closePopper();
  };
  useUncommitted(open && value !== initial, confirm);

  const surface = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const leave = useRef(confirm);
  useLayoutEffect(() => {
    leave.current = confirm;
  });
  // On the press, before it does anything: its click may show another sheet
  useEffect(() => {
    if (!open || !takesOnLeave) return;
    const onPress = (e: PointerEvent) => {
      if (!isNode(e.target) || !surface.current?.contains(e.target)) leave.current();
    };
    win.addEventListener('pointerdown', onPress, true);
    return () => win.removeEventListener('pointerdown', onPress, true);
  }, [open, takesOnLeave, win]);

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setValue(event.target.value);
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    // The input method's own: its Enter takes a word, its Escape drops one
    if (event.nativeEvent.isComposing) return;
    resetError();

    if (event.key === 'Enter') {
      event.preventDefault();
      confirm();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      if (onClose) {
        onClose();
      }

      closePopper();
    }
  };

  // After the press: with `takesOnLeave` it's still open only when the text was refused
  const onClickAway = () => {
    if (takesOnLeave && anchorNode?.isConnected) field.current?.focus();
    else closePopper();
  };

  const handleFocus = (event: React.FocusEvent<HTMLInputElement>) => {
    event.target.select();
  };

  return (
    <WindowStyles win={win}>
      <Popover
        onDismiss={() => {
          if (takesOnLeave) confirm();
          closePopper();
        }}
        open={open}
        anchorEl={anchorEl}
        container={win.document.body}
        style={{ zIndex: 1000 }}
        {...popperProps}
      >
        <ClickAwayListener onClickAway={onClickAway}>
          <ControlSurface ref={surface}>
            <FormControl sx={{ maxWidth: 240 }}>
              <Input
                autoFocus
                slotProps={{ input: { ref: field } }}
                size="sm"
                sx={{ minWidth: 160 }}
                onChange={handleChange}
                onKeyDown={handleKeyDown}
                onFocus={handleFocus}
                value={value}
                placeholder={placeholder}
                color={error ? 'warning' : undefined}
              />
              {Boolean(error) && (
                <FormHelperText
                  sx={{
                    color: 'var(--joy-palette-warning-plainColor)',
                    fontSize: '0.8rem',
                    lineHeight: 1.1,
                    my: 0.5,
                    px: 0.5,
                    overflowWrap: 'anywhere',
                  }}
                >
                  {error}
                </FormHelperText>
              )}
            </FormControl>
          </ControlSurface>
        </ClickAwayListener>
      </Popover>
    </WindowStyles>
  );
}
