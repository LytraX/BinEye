import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ClickAwayListener } from '@mui/base/ClickAwayListener';
import { FocusTrap } from '@mui/base/FocusTrap';
import { Popper } from '@mui/base/Popper';
import { Box, Chip, SvgIcon } from '@mui/joy';
import { SxProps } from '@mui/joy/styles/types';
import { ConverterPicker } from './converter-picker';
import { CHIP_GAP, chipsThatFit } from './chips-that-fit';
import { NumConverterPickerProps } from './types';

/** The trigger's widest box (as before); chips past it go into the `+N` chip */
const MAX_WIDTH = 240;

interface NumConverterPickerTriggerProps extends NumConverterPickerProps {
  /** Styles of the trigger box (the toolbar's own control look) */
  sx?: SxProps;
  /**
   * When the chips don't fit: `more` shows those that fit and a `+N` chip, `wrap` wraps them onto
   * more lines as Joy's Autocomplete does
   */
  overflow?: 'more' | 'wrap';
}

/**
 * The bits sheet's Formats control: the chosen formats as chips, in a box that looks like the
 * toolbar's Rows (Joy Autocomplete, `sm`), and opens the format picker. Plain flexbox: no chip is
 * ever cut or ellipsized.
 */
export function NumConverterPicker({
  value = [],
  floatOptions,
  onChange,
  onReset,
  onClear,
  sx,
  overflow = 'more',
}: NumConverterPickerTriggerProps) {
  const { t } = useTranslation();
  const popupId = useId();
  const triggerRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(value.length);
  const label = t('tools.words.converters.many');

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  // The chips that fit: measured from a hidden copy of every chip and of the widest `+N` chip
  useLayoutEffect(() => {
    const measure = measureRef.current;
    const trigger = triggerRef.current;

    if (overflow !== 'more' || !measure || !trigger) {
      setShown(value.length);
      return;
    }

    const update = () => {
      const chips = [...measure.children] as HTMLElement[];
      const more = chips.pop();
      const style = getComputedStyle(trigger);
      const indicator = trigger.querySelector<HTMLElement>('[data-indicator]');
      const indicatorStyle = indicator && getComputedStyle(indicator);
      const available =
        MAX_WIDTH -
        parseFloat(style.borderLeftWidth) -
        parseFloat(style.borderRightWidth) -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight) -
        2 * CHIP_GAP -
        (indicator && indicatorStyle
          ? indicator.getBoundingClientRect().width +
            parseFloat(indicatorStyle.marginLeft) +
            parseFloat(indicatorStyle.marginRight)
          : 0);
      const widths = chips.map(chip => chip.getBoundingClientRect().width);

      setShown(chipsThatFit(widths, more?.getBoundingClientRect().width ?? 0, available));
    };

    update();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    // Fonts that load later change the chips' widths
    const observer = new ResizeObserver(update);
    observer.observe(measure);
    return () => observer.disconnect();
  }, [value, overflow]);

  const handleTriggerClick = () => setOpen(was => !was);

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setOpen(true);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      close(true);
    }
  };

  const handlePopupKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }
  };

  const handleClickAway = (event: MouseEvent | TouchEvent) => {
    // The trigger's own click toggles the picker
    if (triggerRef.current?.contains(event.target as Node)) {
      return;
    }
    // Focus goes back to the trigger unless the click moved it to another control
    const active = document.activeElement;
    close(!active || active === document.body || Boolean(popupRef.current?.contains(active)));
  };

  const visible = overflow === 'more' ? value.slice(0, shown) : value;
  const hidden = value.length - visible.length;

  return (
    <>
      <Box
        ref={triggerRef}
        role="button"
        tabIndex={0}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popupId : undefined}
        aria-label={`${label}: ${value.length ? value.join(', ') : t('ui.none')}`}
        onClick={handleTriggerClick}
        onKeyDown={handleTriggerKeyDown}
        sx={[
          theme => ({
            ...theme.variants.outlined.neutral,
            position: 'relative',
            boxSizing: 'border-box',
            display: 'flex',
            alignItems: 'center',
            minWidth: 160,
            maxWidth: MAX_WIDTH,
            minHeight: '2rem',
            paddingInlineEnd: '3px',
            borderRadius: theme.vars.radius.sm,
            backgroundColor: theme.vars.palette.background.surface,
            boxShadow: theme.shadow.xs,
            cursor: 'pointer',
            outline: 'none',
            '&:hover': {
              ...theme.variants.outlinedHover.neutral,
              backgroundColor: undefined,
            },
            // The focus ring of Joy's Select and Autocomplete
            '&::before': {
              content: '""',
              position: 'absolute',
              inset: 0,
              zIndex: 1,
              boxSizing: 'border-box',
              pointerEvents: 'none',
              borderRadius: 'inherit',
              margin: 'calc(var(--variant-borderWidth, 0px) * -1)',
            },
            '&:focus-visible::before': {
              boxShadow: `inset 0 0 0 ${theme.vars.focus.thickness} ${theme.vars.palette.focusVisible}`,
            },
          }),
          ...(Array.isArray(sx) ? sx : [sx]),
        ]}
      >
        <Box
          sx={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            alignItems: 'center',
            flexWrap: overflow === 'wrap' ? 'wrap' : 'nowrap',
            gap: `${CHIP_GAP}px`,
            padding: `${CHIP_GAP}px`,
          }}
        >
          {value.length === 0 && (
            <Chip
              variant="plain"
              color="neutral"
              size="sm"
              sx={theme => ({ color: theme.vars.palette.text.tertiary })}
            >
              {t('ui.none')}
            </Chip>
          )}
          {visible.map(option => (
            <Chip key={option} size="sm" sx={{ flexShrink: 0 }}>
              {option}
            </Chip>
          ))}
          {hidden > 0 && (
            <Chip size="sm" sx={{ flexShrink: 0 }}>
              +{hidden}
            </Chip>
          )}
        </Box>
        <Box
          data-indicator
          aria-hidden
          sx={theme => ({
            flex: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 24,
            height: 24,
            marginInlineStart: '1.5px',
            // As Rows' popup indicator: a plain neutral IconButton, `sm`
            color: theme.vars.palette.neutral.plainColor,
            transform: open ? 'rotate(180deg)' : undefined,
          })}
        >
          <SvgIcon sx={{ color: 'inherit', fontSize: 'calc(24px / 1.6)' }}>
            <path d="M7 10l5 5 5-5z" />
          </SvgIcon>
        </Box>
        {overflow === 'more' && (
          // A hidden copy of the chips to measure, in a 0 × 0 clip so it never adds overflow
          <Box
            aria-hidden
            sx={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: 0,
              height: 0,
              overflow: 'hidden',
              visibility: 'hidden',
              pointerEvents: 'none',
            }}
          >
            <Box
              ref={measureRef}
              sx={{ display: 'flex', gap: `${CHIP_GAP}px`, width: 'max-content' }}
            >
              {value.map(option => (
                <Chip key={option} size="sm" sx={{ flexShrink: 0 }}>
                  {option}
                </Chip>
              ))}
              <Chip size="sm" sx={{ flexShrink: 0 }}>
                +{value.length}
              </Chip>
            </Box>
          </Box>
        )}
      </Box>
      <Popper
        open={open}
        anchorEl={triggerRef.current}
        placement="bottom-end"
        slotProps={{ root: { style: { zIndex: 100 } } }}
      >
        {/* Each wrapper's child is an element that takes its ref and handlers (ClickAwayListener
            and FocusTrap don't pass them on to their own child) */}
        <ClickAwayListener onClickAway={handleClickAway}>
          <Box ref={popupRef}>
            <FocusTrap open={open} disableEnforceFocus disableRestoreFocus>
              <Box
                id={popupId}
                role="dialog"
                aria-label={label}
                tabIndex={-1}
                onKeyDown={handlePopupKeyDown}
                sx={{ outline: 'none' }}
              >
                <ConverterPicker
                  value={value}
                  floatOptions={floatOptions}
                  onChange={onChange}
                  onReset={onReset}
                  onClear={onClear}
                />
              </Box>
            </FocusTrap>
          </Box>
        </ClickAwayListener>
      </Popper>
    </>
  );
}
