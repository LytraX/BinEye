/**
 * The List input (UI.md, "The List input"; bitsmixer-lists.md 3, 5.4): items typed or
 * pasted, one a line, as texts, numbers (read by the one number reader, with its parameters),
 * bools (true or false) or bytes (hex). The lines are a `data` source's text, as an Input's bytes
 * are, so a large paste goes into the document as an embedded entry. The engine reads them (the
 * internal op `list.make.lines`, which is this node in its graph); a line that doesn't fit is the
 * node's error, naming the line, and the field marks that line with the reason on hover. A text
 * item with a line break in it can't be typed here: the hover says to use Split.
 * The node resizes from its corner, as the Input does: its width, and its field's height (the
 * field scrolls past it). Until it is resized, the field grows with its lines; either way only as
 * far as the room above a node below it. A double click on the corner lets it grow again.
 */
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import Select from '@mui/joy/Select';
import Option from '@mui/joy/Option';
import type { ConnectionPointDefinition } from '@shared/domain/ports';
import type { TranslationKey } from '@i18n';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { Segmented } from '@ui/controls/segmented/segmented';
import selectStyles from '@ui/controls/borderless-select/borderless-select.module.scss';
import { opText } from '@shared/tools/bitsmixer/ops';
import { LIST_LINES_OP } from '@shared/tools/bitsmixer/projection/list-producer';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { emptyInlineSource, useSourceStore } from '@/bitsmixer/stores/source-store';
import {
  FILE_OUT,
  type ListAs,
  type ListGroup,
  type ListInputNode as ListInputModel,
  type ListItemType,
  type ListMark,
} from '@shared/tools/bitsmixer/projection/sheet';
import {
  INPUT_DEFAULT_SIZE,
  listFieldHeight,
  LIST_INPUT_MIN_SIZE,
} from '@shared/tools/bitsmixer/edit/node-sizes';
import { setTyped, useRoomBelow } from './input-node';
import { useSourceReason } from './status/use-source-reason';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { inputHeader } from './input-header';
import { portGlyph } from './port-glyph';
import { ResultStrip } from './result-strip';
import styles from './bm-node.module.scss';
import { ListLinesField } from '@/bitsmixer/features/lists/list-lines-field';
import { useCornerResize } from './use-corner-resize';

const ITEM_TYPES: readonly ListItemType[] = ['text', 'number', 'bool', 'bytes'];
const MARKS: readonly ListMark[] = ['dot', 'comma'];
const GROUPS: readonly ListGroup[] = ['none', 'comma', 'dot', 'space', 'apostrophe', 'underscore'];
const AS: readonly ListAs[] = ['automatic', 'integer', 'floating'];

function hexOfText(text: string): string {
  return Array.from(new TextEncoder().encode(text), b => b.toString(16).padStart(2, '0')).join('');
}

function textOfHex(hex: string): string {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return new TextDecoder().decode(bytes);
}

const label = (param: string) => opText(LIST_LINES_OP, `params.${param}.label`);
const valueLabel = (param: string, v: string) =>
  opText(LIST_LINES_OP, `params.${param}.values.${v}`);

function ListInputNodeComponent(props: BmNodeProps<ListInputModel>) {
  const { node } = props;
  const { t } = useTranslation();
  const outRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const src = useSourceStore(s => s.sources[node.source]);
  // Its source isn't in the document: said, and typing gives it a new one
  const absent = !src;
  const reason = useSourceReason(src && !src.value ? node.source : null);
  const stored = src?.value && 'hex' in src.value ? textOfHex(src.value.hex) : '';
  // The field's own text while typing; the source follows it
  const [text, setText] = useState(stored);
  const typing = useRef(false);
  useEffect(() => {
    if (!typing.current) setText(stored);
  }, [stored]);
  // The field's height: the node's own once resized, else its lines' (3 to 12); the corner
  // handle starts from what is shown
  const grown = listFieldHeight(text);
  // As the Input's: the field takes its height only as far as the free room above the node below
  // it, and scrolls past that, so a List never grows over a node placed under it
  const room = useRoomBelow(
    node.id,
    bodyRef,
    `[data-bm-list-field="${node.id}"]`,
    LIST_INPUT_MIN_SIZE.height
  );
  // A drag starts from the height shown (the room's cap included) and stays within it
  const corner = useCornerResize(
    node.id,
    { width: node.width ?? INPUT_DEFAULT_SIZE.width, height: node.height ?? grown },
    LIST_INPUT_MIN_SIZE,
    undefined,
    room,
    node.height === undefined ? () => grown : undefined
  );
  const status = useEngineStore(s => s.status[node.id]);
  const result = useEngineStore(s => s.results[node.id]);
  const error = status?.state === 'error' ? status.error : result?.error;
  // The line the engine refused (its error names it), marked in the field
  const badLine = Number(error?.values?.line ?? 0) || null;
  const set = (fields: Partial<Pick<ListInputModel, 'itemType' | 'mark' | 'group' | 'as'>>) =>
    useSheetStore.getState().setInputFields(node.id, fields);

  const anchorRefs = useMemo(
    () => new Map<string, React.RefObject<HTMLElement | null>>([[FILE_OUT, outRef]]),
    []
  );
  const type = `list<${node.itemType}>`;
  const connectionDefinitions = useMemo<ConnectionPointDefinition[]>(
    () => [
      {
        id: FILE_OUT,
        type: 'transmitter',
        x: 1,
        y: 0.8,
        dataType: type,
        // A list: its item's shape with the list's outline
        ...portGlyph(type),
        description: { key: 'tools.bitsmixer.nodes.listInput.output' as TranslationKey },
        positionMode: 'anchor',
        anchorId: FILE_OUT,
        anchorVerticalAlign: 'center',
      },
    ],
    [type]
  );

  return (
    <BmNodeFrame
      {...props}
      {...inputHeader(node)}
      width={corner.width}
      sourceId={node.source}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
    >
      <div className={styles.inputWrap} data-bm-list-input={node.id}>
        <div
          ref={bodyRef}
          className={cc([styles.inputBody, styles.listInputBody])}
          onMouseDown={e => e.stopPropagation()}
        >
          <div className={styles.row}>
            <span className={styles.paramLabel}>
              {label('itemType')}
              <HoverHint
                hint={() =>
                  `${opText(LIST_LINES_OP, 'params.itemType.tooltip')}. ${t('tools.bitsmixer.nodes.listInput.newlineHint')}`
                }
                placement="left"
              />
            </span>
            <span className={styles.control}>
              <Select<string>
                size="sm"
                className={selectStyles.select}
                value={node.itemType}
                aria-label={label('itemType')}
                onChange={(_e, v) => v && set({ itemType: v as ListItemType })}
              >
                {ITEM_TYPES.map(v => (
                  <Option key={v} value={v}>
                    {valueLabel('itemType', v)}
                  </Option>
                ))}
              </Select>
            </span>
          </div>
          {node.itemType === 'number' && (
            <>
              <div className={styles.row}>
                <span className={styles.paramLabel}>{label('mark')}</span>
                <span className={styles.control}>
                  <Segmented
                    options={MARKS.map(v => ({ value: v, label: valueLabel('mark', v) }))}
                    value={node.mark}
                    label={label('mark')}
                    onChange={v => set({ mark: v })}
                  />
                </span>
              </div>
              <div className={styles.row}>
                <span className={styles.paramLabel}>{label('group')}</span>
                <span className={styles.control}>
                  <Select<string>
                    size="sm"
                    className={selectStyles.select}
                    value={node.group}
                    aria-label={label('group')}
                    onChange={(_e, v) => v && set({ group: v as ListGroup })}
                  >
                    {GROUPS.map(v => (
                      <Option key={v} value={v}>
                        {valueLabel('group', v)}
                      </Option>
                    ))}
                  </Select>
                </span>
              </div>
              <div className={styles.row}>
                <span className={styles.paramLabel}>{label('as')}</span>
                <span className={styles.control}>
                  <Segmented
                    options={AS.map(v => ({ value: v, label: valueLabel('as', v) }))}
                    value={node.as}
                    label={label('as')}
                    onChange={v => set({ as: v })}
                  />
                </span>
              </div>
            </>
          )}
          <ListLinesField
            value={text}
            badLine={badLine}
            label={t('tools.bitsmixer.nodes.listInput.title')}
            height={Math.min(corner.height, room)}
            // A row under the field (why its value is missing): a line between them, as the
            // strip's would be
            lineUnder={absent || Boolean(reason)}
            data={{ 'data-bm-list-field': node.id }}
            onFocus={() => (typing.current = true)}
            onBlur={() => {
              typing.current = false;
              // Another may have written it meanwhile
              setText(stored);
            }}
            onChange={value => {
              setText(value);
              let source = node.source;
              if (!useSourceStore.getState().sources[source]) {
                source = emptyInlineSource('text');
                useSheetStore.getState().setSource(node.id, source);
              }
              setTyped(source, hexOfText(value), 'text');
            }}
          />
        </div>
        {(absent || reason) && (
          <div className={styles.fileFailure} data-bm-list-reason={node.id}>
            {absent ? t('tools.bitsmixer.nodes.listInput.absent') : reason}
          </div>
        )}
        <ResultStrip ref={outRef} nodeId={node.id} type={type} />
        <span
          data-node-control
          className={styles.resize}
          data-export="skip"
          title={t('tools.bitsmixer.nodes.input.resizeOrReset')}
          onMouseDown={corner.onResizeDown}
          onDoubleClick={corner.onResizeReset}
        />
      </div>
    </BmNodeFrame>
  );
}

export const ListInputNode = memo(ListInputNodeComponent);
