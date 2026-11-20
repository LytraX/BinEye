import { FormControl, FormHelperText, Input, Textarea } from '@mui/joy';
import { ClickAwayListener } from '@mui/base/ClickAwayListener';
import { Popper } from '@mui/base/Popper';
import { ControlSurface } from '@ui/control-surface';
import { useEditPopperStore } from './edit-popper-store';

export function EditPopper() {
  const {
    open,
    anchorEl,
    value,
    error,
    popperProps,
    onClose,
    setValue,
    setError,
    resetError,
    onConfirm,
    closePopper,
    multiline,
    hint,
  } = useEditPopperStore(state => ({
    open: state.open,
    anchorEl: state.anchorEl,
    value: state.value,
    error: state.error,
    popperProps: state.popperProps,
    setValue: state.setValue,
    setError: state.setError,
    resetError: state.resetError,
    onClose: state.onClose,
    onConfirm: state.onConfirm,
    closePopper: state.closePopper,
    multiline: state.multiline,
    hint: state.hint,
  }));

  const handleChange = (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setValue(event.target.value);
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    resetError();

    // A text area takes Enter as a line break; Ctrl+Enter (Cmd+Enter) confirms it
    if (event.key === 'Enter' && (!multiline || event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      if (onConfirm) {
        const result = onConfirm(value);

        if (result?.valid === false) {
          setError(result.error);
          return;
        }
      }

      closePopper();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      if (onClose) {
        onClose();
      }

      closePopper();
    }
  };

  const handleFocus = (event: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    event.target.select();
  };

  return (
    <Popper open={open} anchorEl={anchorEl} style={{ zIndex: 1000 }} {...popperProps}>
      <ClickAwayListener onClickAway={closePopper}>
        <ControlSurface>
          <FormControl sx={{ maxWidth: multiline ? 420 : 240 }}>
            {multiline ? (
              <Textarea
                autoFocus
                size="sm"
                minRows={3}
                maxRows={12}
                sx={{ minWidth: 320, fontFamily: 'monospace', fontSize: '0.8rem' }}
                onChange={handleChange}
                onKeyDown={handleKeyDown}
                onFocus={handleFocus}
                value={value}
                color={error ? 'warning' : undefined}
              />
            ) : (
              <Input
                autoFocus
                size="sm"
                sx={{ minWidth: 160 }}
                onChange={handleChange}
                onKeyDown={handleKeyDown}
                onFocus={handleFocus}
                value={value}
                color={error ? 'warning' : undefined}
              />
            )}
            {Boolean(hint) && !error && (
              <FormHelperText sx={{ fontSize: '0.72rem', lineHeight: 1.2, my: 0.5, px: 0.5 }}>
                {hint}
              </FormHelperText>
            )}
            {Boolean(error) && (
              <FormHelperText
                sx={{
                  color: 'var(--joy-palette-warning-plainColor)',
                  fontSize: '0.8rem',
                  lineHeight: 1.1,
                  my: 0.5,
                  px: 0.5,
                }}
              >
                {error}
              </FormHelperText>
            )}
          </FormControl>
        </ControlSurface>
      </ClickAwayListener>
    </Popper>
  );
}
