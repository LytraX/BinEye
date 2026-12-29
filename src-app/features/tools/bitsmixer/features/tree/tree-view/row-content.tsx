/**
 * A row of the Tree view: the fold, the name (an object's member) or the index (an array's item), and
 * the value: a string's start, a number's text, true, false, null, or a container's count.
 */
import { useTranslation } from 'react-i18next';
import { LuChevronDown, LuChevronRight } from 'react-icons/lu';
import cc from 'classcat';
import { hintProps } from '@ui/controls/hint-tooltip';
import { CutHint } from '@ui/controls/hint-tooltip';
import {
  dateKind,
  FLAG,
  FORMAT,
  isComplexKey,
  isComputedField,
  isContainer,
  isMarkup,
  STYLE,
  type RecordItem,
} from '@shared/tools/bitsmixer/record/record';
import {
  FIELD_STYLE,
  fieldBitCount,
  fieldBitShift,
} from '@shared/tools/bitsmixer/record/fields-text';
import type { TreeRow } from '../tree-rows';
import type { RecordView } from '../use-record';
import styles from '../tree-view.module.scss';
import type { TreeViewProps } from './tree-view';
import {
  fieldRangeText,
  KEY_READ,
  keyOf,
  oneLine,
  previewOf,
  propsOf,
  treeContainerText,
  VALUE_READ,
  yamlStyle,
} from './row-text';
import { TreeValue } from './tree-value';
import { XmlRowContent } from './xml-row-content';

export function RowContent({
  row,
  item,
  record,
  onToggle,
  focused,
}: {
  row: TreeRow;
  item: RecordItem | undefined;
  record: RecordView;
  onToggle: TreeViewProps['onToggle'];
  /** The row is selected by the keys: its cut key and value show whole */
  focused: boolean;
}) {
  const { t } = useTranslation();
  if (!item) {
    return <span className={styles.loading}>{t('tools.bitsmixer.nodes.tree.row')}</span>;
  }
  if (isMarkup(item.format)) {
    return (
      <XmlRowContent row={row} item={item} record={record} onToggle={onToggle} focused={focused} />
    );
  }
  const container = isContainer(item);
  const k = row.path.length ? row.path[row.path.length - 1] : -1;
  const name = row.path.length === 0 ? '$' : keyOf(item, record);
  const preview = previewOf(
    item,
    item.kind === 'string' || item.kind === 'number'
      ? record.bytes(item.offset, Math.min(item.length, VALUE_READ))
      : undefined,
    record.fieldTables
  );
  const shadowed = (item.flags & FLAG.dupShadowed) !== 0;
  const complex = isComplexKey(item);
  const date = dateKind(item);
  const props = propsOf(item, record);
  const aliasBytes = item.alias
    ? record.bytes(item.alias.offset, Math.min(item.alias.length, KEY_READ))
    : undefined;
  const aliasName = aliasBytes ? new TextDecoder().decode(aliasBytes) : item.alias ? '*…' : null;
  return (
    <>
      {container && item.count > 0 ? (
        <span
          data-node-control
          className={styles.fold}
          onMouseDown={e => e.stopPropagation()}
          onClick={e => {
            e.stopPropagation();
            onToggle(row, item, !row.open);
          }}
        >
          {row.open ? <LuChevronDown /> : <LuChevronRight />}
        </span>
      ) : (
        <span className={styles.leaf} />
      )}
      {row.path.length === 0 ? (
        <span className={styles.index}>$</span>
      ) : item.keyLength > 0 ? (
        <span
          className={cc([styles.key, shadowed && styles.shadowed, complex && styles.complexKey])}
          data-bm-tree-key
          data-bm-tree-complex={complex ? '' : undefined}
        >
          {name === null ? '…' : complex ? oneLine(name) : name}
          <CutHint
            focused={focused}
            note={
              complex
                ? t('tools.bitsmixer.nodes.tree.complexKey')
                : shadowed
                  ? t('tools.bitsmixer.nodes.tree.duplicate')
                  : undefined
            }
          />
        </span>
      ) : (
        <span className={styles.index}>{k}</span>
      )}
      {row.path.length > 0 && <span className={styles.colon}>:</span>}
      {props?.tag !== undefined && (yamlStyle(item) & STYLE.tagged) !== 0 && (
        <span
          className={styles.chip}
          {...hintProps({ help: t('tools.bitsmixer.nodes.tree.tag') })}
          data-bm-tree-tag
        >
          {props.tag ?? '!'}
        </span>
      )}
      {props?.anchor !== undefined && (yamlStyle(item) & STYLE.anchored) !== 0 && !item.alias && (
        <span
          className={styles.chip}
          {...hintProps({ help: t('tools.bitsmixer.nodes.tree.anchor') })}
        >
          {props.anchor ?? '&'}
        </span>
      )}
      {aliasName !== null && (
        <>
          <span
            className={styles.alias}
            {...hintProps({ help: t('tools.bitsmixer.nodes.tree.alias') })}
            data-bm-tree-alias
          >
            {aliasName}
          </span>
          <span className={styles.aliasArrow}>→</span>
        </>
      )}
      {container ? (
        <TreeValue className={styles.container} focused={focused}>
          {treeContainerText(item, t)}
        </TreeValue>
      ) : (
        <TreeValue
          className={
            date
              ? styles.date
              : item.kind === 'string'
                ? styles.string
                : item.kind === 'number'
                  ? styles.number
                  : styles.literal
          }
          focused={focused}
          note={
            date
              ? item.format === FORMAT.plist
                ? t(
                    `tools.bitsmixer.nodes.tree.plistKind.${date}` as 'tools.bitsmixer.nodes.tree.plistKind.1'
                  )
                : t(
                    `tools.bitsmixer.nodes.tree.date.${date}` as 'tools.bitsmixer.nodes.tree.date.1'
                  )
              : undefined
          }
          date={date || undefined}
        >
          {preview ?? '…'}
        </TreeValue>
      )}
      {(item.flags & FLAG.loneSurrogate) !== 0 && (
        <span
          className={styles.mark}
          {...hintProps({ state: t('tools.bitsmixer.nodes.tree.loneSurrogate') })}
        >
          U+FFFD
        </span>
      )}
      {/* A query's list of matches has no bytes of its own: no range */}
      {item.format === FORMAT.fields &&
        (item.flags & FLAG.synthetic) === 0 &&
        (isComputedField(item) ? (
          <span
            className={cc([styles.chip, styles.computed])}
            {...hintProps({ state: t('tools.bitsmixer.nodes.tree.computedNote') })}
            data-bm-tree-computed
          >
            {t('tools.bitsmixer.nodes.tree.computed')}
          </span>
        ) : (
          <span
            className={cc([
              styles.range,
              (item.style & FIELD_STYLE.partial) !== 0 && styles.partialRange,
            ])}
            {...hintProps({
              state:
                (item.style & FIELD_STYLE.bits) !== 0
                  ? t('tools.bitsmixer.nodes.tree.fieldBits', {
                      offset: item.offset.toLocaleString('en-US'),
                      length: item.length.toLocaleString('en-US'),
                      count: fieldBitCount(item.style),
                      shift: fieldBitShift(item.style),
                    })
                  : t('tools.bitsmixer.nodes.tree.fieldRange', {
                      offset: item.offset.toLocaleString('en-US'),
                      length: item.length.toLocaleString('en-US'),
                    }),
            })}
            data-bm-tree-range
          >
            {fieldRangeText(item)}
          </span>
        ))}
    </>
  );
}
