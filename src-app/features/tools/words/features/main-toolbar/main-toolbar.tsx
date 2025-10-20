import { Box, Button, ButtonGroup, Tooltip, Typography } from '@mui/joy';
import { useTranslation } from 'react-i18next';
import { isVSCode } from '@utils/system';
import { useMainToolbarHandler } from './use-main-toolbar-handler';

export function MainToolbar() {
  const { t } = useTranslation();
  const {
    documentFile,
    isUnsaved,
    handleNewPress,
    handleOpenPress,
    handleSavePress,
    handleSaveAsPress,
    handleClosePress,
  } = useMainToolbarHandler();

  if (isVSCode) {
    return null;
  }

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
      <ButtonGroup
        variant="plain"
        size="sm"
        sx={{ m: '1px', '--joy-fontWeight-lg': 'normal', '--ButtonGroup-radius': 0 }}
      >
        <Button onClick={handleNewPress}>{t('ui.new')}</Button>
        <Button onClick={handleOpenPress}>{t('ui.open')}</Button>
        {Boolean(documentFile) && (
          <>
            <Button disabled={!isUnsaved} onClick={handleSavePress}>
              {t('ui.save')}
            </Button>
            <Button onClick={handleSaveAsPress}>{t('ui.saveAs')}</Button>
            <Button onClick={handleClosePress}>{t('ui.close')}</Button>
          </>
        )}
      </ButtonGroup>
      <Box sx={{ mr: 1 }}>
        {documentFile?.name !== undefined && (
          <Tooltip
            variant="plain"
            title={documentFile?.path || t('messages.document.store.unstoredDocument')}
          >
            <Typography level="title-sm" sx={{ color: 'text.tertiary' }}>
              {documentFile.name}
              {isUnsaved ? '*' : ''}
            </Typography>
          </Tooltip>
        )}
      </Box>
    </Box>
  );
}
