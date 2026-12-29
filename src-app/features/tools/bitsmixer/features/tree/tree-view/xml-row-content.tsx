/**
 * An XML or HTML row of the Tree view: a tag, an attribute, a text, a comment.
 */
import { useTranslation } from 'react-i18next';
import { LuChevronDown, LuChevronRight } from 'react-icons/lu';
import cc from 'classcat';
import { hintProps } from '@ui/controls/hint-tooltip';
import { CutHint } from '@ui/controls/hint-tooltip';
import {
  FLAG,
  FORMAT,
  HTML_STYLE,
  isContainer,
  XML_STYLE,
  type RecordItem,
} from '@shared/tools/bitsmixer/record/record';
import { htmlNamespace } from '@shared/tools/bitsmixer/record/html-text';
import type { TreeRow } from '../tree-rows';
import type { RecordView } from '../use-record';
import styles from '../tree-view.module.scss';
import type { TreeViewProps } from './tree-view';
import { htmlChildText, keyOf, VALUE_READ, xmlLeafText, xmlPreviewOf } from './row-text';
import { TreeValue } from './tree-value';

/** An XML row (UI.md, "XML in the Tree view") */
export function XmlRowContent({
  row,
  item,
  record,
  onToggle,
  focused,
}: {
  row: TreeRow;
  item: RecordItem;
  record: RecordView;
  onToggle: TreeViewProps['onToggle'];
  focused: boolean;
}) {
  const { t } = useTranslation();
  const container = isContainer(item);
  const root = row.path.length === 0;
  const synthetic = (item.flags & FLAG.synthetic) !== 0;
  const bytes =
    item.kind === 'document' || synthetic
      ? undefined
      : record.bytes(item.offset, Math.min(item.length, VALUE_READ));
  const html = item.format === FORMAT.html;
  const implied = html && item.kind === 'element' && (item.style & HTML_STYLE.implied) !== 0;
  const preview = implied ? `<${keyOf(item, record) ?? ''}>` : xmlPreviewOf(item, bytes);
  const leaf = html ? htmlChildText(item, record) : xmlLeafText(item, bytes);
  const foreign = html && item.kind === 'element' ? htmlNamespace(item.style) : 0;
  const quiet =
    item.kind === 'comment' || item.kind === 'pi' || item.kind === 'doctype' ? item.kind : null;
  const name = item.kind === 'attribute' ? keyOf(item, record) : null;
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
      {item.kind === 'document' || (root && synthetic) ? (
        <>
          <span className={styles.index}>/</span>
          <TreeValue className={styles.container} focused={focused}>
            {synthetic
              ? t('tools.bitsmixer.nodes.tree.itemsCount', { count: item.count })
              : t('tools.bitsmixer.nodes.tree.xml.document')}
          </TreeValue>
        </>
      ) : item.kind === 'attribute' ? (
        <>
          <span className={styles.key} data-bm-tree-key data-bm-tree-attr>
            @{name ?? '…'}
            <CutHint
              focused={focused}
              note={
                item.style & XML_STYLE.defaulted
                  ? t('tools.bitsmixer.nodes.tree.xml.defaulted')
                  : undefined
              }
            />
          </span>
          <span className={styles.colon}>=</span>
          <TreeValue className={styles.string} focused={focused}>
            {preview ?? '…'}
          </TreeValue>
        </>
      ) : (
        <>
          {item.kind === 'cdata' && (
            <span
              className={styles.chip}
              {...hintProps({ help: t('tools.bitsmixer.nodes.tree.xml.cdata') })}
              data-bm-tree-cdata
            >
              CDATA
            </span>
          )}
          <TreeValue
            className={
              item.kind === 'element'
                ? styles.tag
                : quiet
                  ? styles.quiet
                  : item.kind === 'number'
                    ? styles.number
                    : item.kind === 'true' || item.kind === 'false'
                      ? styles.literal
                      : styles.string
            }
            focused={focused}
            note={quiet ? t(`tools.bitsmixer.nodes.tree.xml.${quiet}`) : undefined}
            kind={item.kind}
          >
            {preview ?? '…'}
            {leaf !== null && <span className={styles.string}> {leaf}</span>}
          </TreeValue>
          {html && <HtmlMarks item={item} foreign={foreign} />}
        </>
      )}
    </>
  );
}

/**
 * An HTML row's marks: an implied element, a moved node, a copy the parser made, an
 * element in SVG or MathML; quiet chips with their hover
 */
function HtmlMarks({ item, foreign }: { item: RecordItem; foreign: number }) {
  const { t } = useTranslation();
  const marks: { key: string; label: string; hint: string }[] = [];
  if (item.style & HTML_STYLE.implied) {
    marks.push({
      key: 'implied',
      label: t('tools.bitsmixer.nodes.tree.html.implied'),
      hint: t('tools.bitsmixer.nodes.tree.html.impliedHint'),
    });
  }
  if (item.style & HTML_STYLE.moved) {
    marks.push({
      key: 'moved',
      label: t('tools.bitsmixer.nodes.tree.html.moved'),
      hint: t('tools.bitsmixer.nodes.tree.html.movedHint'),
    });
  }
  if (item.style & HTML_STYLE.copy) {
    marks.push({
      key: 'copy',
      label: t('tools.bitsmixer.nodes.tree.html.copy'),
      hint: t('tools.bitsmixer.nodes.tree.html.copyHint'),
    });
  }
  if (foreign) {
    const ns = t(`tools.bitsmixer.nodes.tree.html.${foreign === 1 ? 'svg' : 'math'}`);
    marks.push({
      key: 'ns',
      label: ns,
      hint: t('tools.bitsmixer.nodes.tree.html.foreign', { ns }),
    });
  }
  return (
    <>
      {marks.map(m => (
        <span
          key={m.key}
          className={cc([styles.chip, styles.mark])}
          {...hintProps({ state: m.hint })}
          data-bm-tree-mark={m.key}
        >
          {m.label}
        </span>
      ))}
    </>
  );
}
