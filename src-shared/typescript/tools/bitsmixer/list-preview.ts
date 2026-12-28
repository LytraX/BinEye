/** A list's item in one line, as the list's strip and a Report's outline show it */
import type { useTranslation } from 'react-i18next';
import { hexPairs } from '../../utils/hex';
import { firstLine } from './byte-text';
import { imageText } from './image-text';
import { readImageTrailer } from './image-value';
import type { ListItem } from './list-read';
import { numberValueShown } from './value-text';

type T = ReturnType<typeof useTranslation>['t'];

/** What an item shows in a line: its type's reading of its first bytes */
export function itemPreview(t: T, item: string, it: ListItem): string {
  switch (item) {
    case 'text': {
      const line = firstLine(it.head, it.length);
      return `“${line.text}${line.more ? '…' : ''}”`;
    }
    case 'number':
      return numberValueShown(it.head) ?? t('tools.bitsmixer.list.unknownNumber');
    case 'bool':
      return it.head[0] === 1 ? 'true' : 'false';
    case 'image': {
      const image = readImageTrailer(it.head);
      return image ? imageText(image) : '';
    }
    default:
      return it.length === 0
        ? t('tools.bitsmixer.list.emptyItem')
        : `${hexPairs(it.head.subarray(0, 12))}${it.length > 12 ? ' …' : ''}`;
  }
}
