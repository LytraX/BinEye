import { Box, Button, Modal, ModalClose, ModalDialog, Typography } from '@mui/joy';
import {
  HiExclamationTriangle as WarnIcon,
  HiMiniExclamationCircle as ErrorIcon,
  HiCheckCircle as SuccessIcon,
  HiInformationCircle as InfoIcon,
  HiQuestionMarkCircle as PromptIcon,
} from 'react-icons/hi2';
import { useDialogStore } from './store';
import { DialogAction } from './types';

const ICON_SIZE = 48;

export function DialogSystem() {
  const {
    open,
    title,
    content,
    icon,
    onConfirm,
    onCancel,
    onClose,
    confirmText,
    cancelText,
    confirmButtonProps,
    cancelButtonProps,
    actions,
    aside,
    isLoading,
    showCancel,
    cancelWhileLoading,
    closeDialog,
    setDialogLoading,
  } = useDialogStore(state => state);

  const handleClose = () => {
    if (onClose) {
      onClose();
    }
    closeDialog();
  };

  const handleCancel = () => {
    if (onCancel) {
      onCancel();
    }
    closeDialog();
  };

  const handleConfirm = async () => {
    if (!onConfirm) return;

    const result = onConfirm();

    if (result instanceof Promise) {
      setDialogLoading(true);
      try {
        await result;
      } finally {
        setDialogLoading(false);
      }
    }
  };

  const handleCustomAction = async (action: DialogAction) => {
    try {
      await action.onAction();
    } catch (error) {
      console.error('Dialog action error:', error);
    }
  };

  return (
    <Modal open={open} onClose={handleClose}>
      <ModalDialog
        aria-labelledby="dialog-title"
        aria-describedby="dialog-description"
        sx={theme => ({
          [theme.breakpoints.only('xs')]: {
            top: 'unset',
            bottom: 0,
            left: 0,
            right: 0,
            borderRadius: 0,
            transform: 'none',
            maxWidth: 'unset',
            // A sheet taller than the phone's screen scrolls, its buttons reachable
            maxHeight: '100dvh',
            overflowY: 'auto',
          },
        })}
      >
        <ModalClose />

        {/* The close button lies over the dialog's corner: a title that gives it its width ends before */}
        <Typography id="dialog-title" level="h2" sx={{ pr: 4 }}>
          {title}
        </Typography>

        <Box sx={{ display: 'flex', flexWrap: 'nowrap', alignItems: 'center', gap: 2 }}>
          {icon === 'info' && (
            <InfoIcon size={ICON_SIZE} color="var(--joy-palette-primary-plainColor)" />
          )}
          {icon === 'warning' && (
            <WarnIcon size={ICON_SIZE} color="var(--joy-palette-warning-plainColor)" />
          )}
          {icon === 'error' && (
            <ErrorIcon size={ICON_SIZE} color="var(--joy-palette-danger-plainColor)" />
          )}
          {icon === 'success' && (
            <SuccessIcon size={ICON_SIZE} color="var(--joy-palette-success-plainColor)" />
          )}
          {icon === 'prompt' && (
            <PromptIcon size={ICON_SIZE} color="var(--joy-palette-primary-plainColor)" />
          )}
          {typeof content === 'string' ? (
            <Typography
              id="dialog-description"
              textColor="text.tertiary"
              sx={{ whiteSpace: 'pre-line' }}
            >
              {content}
            </Typography>
          ) : (
            <Box id="dialog-description">{content}</Box>
          )}
        </Box>

        <Box
          sx={theme => ({
            mt: 1,
            display: 'flex',
            gap: 1,
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'flex-end',
            '& button': { whiteSpace: 'nowrap', flexShrink: 0 },
            // A phone's sheet: one button a row, full width, its label wrapping
            [theme.breakpoints.only('xs')]: {
              flexDirection: 'column',
              '& button': { whiteSpace: 'normal', width: '100%', textAlign: 'center' },
            },
          })}
        >
          {aside && (
            <Typography level="body-sm" sx={{ mr: 'auto', alignSelf: 'center' }}>
              {aside}
            </Typography>
          )}

          {onConfirm && (
            <Button
              variant="solid"
              color="primary"
              {...confirmButtonProps}
              onClick={handleConfirm}
              loading={isLoading}
            >
              {confirmText || 'Confirm'}
            </Button>
          )}

          {actions?.map((action, index) => (
            <Button
              key={index}
              variant={action.variant || 'outlined'}
              color={action.color || 'neutral'}
              onClick={() => handleCustomAction(action)}
              startDecorator={action.startDecorator}
              disabled={isLoading}
            >
              {action.text}
            </Button>
          ))}

          {(onCancel || showCancel) && (
            <Button
              variant="outlined"
              color="neutral"
              {...cancelButtonProps}
              onClick={handleCancel}
              disabled={isLoading && !cancelWhileLoading}
            >
              {cancelText || 'Cancel'}
            </Button>
          )}
        </Box>
      </ModalDialog>
    </Modal>
  );
}
