import { useTranslation } from 'react-i18next';
import { MenuItem, MenuList } from '@mui/joy';
import { SheetTypes } from '@shared/tools/words/domain/sheet';
import tabStyles from '@ui/tab-strip/tab-strip.module.scss';
import { addSheet } from '@/words/stores';
import { sheetAccent } from './sheet-appearance';

/** The sheet types, each adding a sheet of its own to the document */
export function SheetTypeMenu({ onAdded }: { onAdded?: () => void }) {
  const { t } = useTranslation();

  return (
    <MenuList
      variant="outlined"
      sx={{
        '--List-padding': '0.3rem',
        '--ListItem-radius': '6px',
        gap: '0.3rem',
      }}
    >
      {([SheetTypes.Number, SheetTypes.Calculator] as const).map(type => (
        <MenuItem
          key={type}
          className={tabStyles.accent}
          sx={{
            position: 'relative',
            paddingInlineStart: 'var(--tab-mark-inset)',
            '--tab-accent': sheetAccent[type],
          }}
          onClick={() => {
            addSheet(type);
            onAdded?.();
          }}
        >
          <span className={tabStyles.title}>
            {t(
              type === SheetTypes.Number ? 'tools.words.numberSheet' : 'tools.words.calculatorSheet'
            )}
          </span>
        </MenuItem>
      ))}
    </MenuList>
  );
}
