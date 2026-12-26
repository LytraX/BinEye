/**
 * The Tree monitor's Pins section (UI.md, "Pins"): a row per pin (`pin-row.tsx`), under the tree, so
 * its port doesn't move as the tree scrolls or folds.
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { ListItem } from '@shared/tools/bitsmixer/list-types';
import type { TreePin } from '@shared/tools/bitsmixer/projection/sheet';
import styles from '../pins.module.scss';
import { PinRow } from './pin-row';

export function PinsSection({
  tree,
  pins,
  hasInput,
  anchors,
  asWritten,
  built,
  xml,
  item,
}: {
  tree: string;
  pins: readonly TreePin[];
  hasInput: boolean;
  anchors: Map<string, React.RefObject<HTMLElement | null>>;
  /** The record isn't JSON: its pins' Copy as JSON copies the item as written */
  asWritten?: boolean;
  /** A built record: its pins' Copy as JSON writes JSON from its items */
  built?: boolean;
  /** An XML tree: its pins' paths are XPath */
  xml?: boolean;
  /** A Tree view on a list: its pins are items of this type */
  item?: ListItem;
}) {
  const { t } = useTranslation();
  if (pins.length === 0) {
    // The hint only where a row can be pinned: a tree or a list shown
    return hasInput ? (
      <div className={styles.empty} data-bm-pins-hint>
        {t('tools.bitsmixer.nodes.tree.pins.none')}
      </div>
    ) : null;
  }
  return (
    <div className={styles.section} data-bm-pins={tree}>
      <div className={styles.heading}>{t('tools.bitsmixer.nodes.tree.pins.title')}</div>
      {pins.map(p => (
        <PinRow
          key={p.id}
          tree={tree}
          pin={p}
          hasInput={hasInput}
          anchorRef={anchors.get(p.id) ?? { current: null }}
          asWritten={asWritten}
          built={built}
          xml={xml}
          item={item}
        />
      ))}
    </div>
  );
}
