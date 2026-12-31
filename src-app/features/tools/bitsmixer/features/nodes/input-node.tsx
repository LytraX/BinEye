/**
 * The input node (bitsmixer-nodes.md 2.3): bytes or text the user types or pastes, or a file
 * copied in (*Load file…*, up to 16 MiB, no link kept): a `data` source, kept in the sheet. Up to
 * 4 KiB it's written in the manifest itself (hex or text, readable there); above, in an entry of
 * the container, masked.
 *
 * Its body is an editor in place (`features/input-editor/`) under the monitors' bar: a small hex
 * editor, or a text area in an encoding, switched in the bar, where Load file… and Clear sit too.
 * A loaded file is edited there as well.
 * The node resizes from its corner: its width, and the field's height. Until the height is dragged
 * the field grows with its value; a double click on the corner lets it grow again.
 */
import React, {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import type { ConnectionPointDefinition } from '@shared/domain/ports';
import type { Rect } from '@shared/domain/placement';
import type { TranslationKey } from '@i18n';
import type { PickedFile } from '@/bitsmixer/engine/files';
import { useEditorPlace } from '@/bitsmixer/features/input-editor/editor-place';
import { InputField } from '@/bitsmixer/features/input-editor/input-field';
import { useInputFile } from '@/bitsmixer/features/input-editor/use-input-file';
import { editInNode } from '@/bitsmixer/features/sidebar/edit-input';
import { canBeSecret, makeSecret } from '@/bitsmixer/features/secrets/make-secret';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import {
  FILE_OUT,
  type InputNode as InputNodeModel,
} from '@shared/tools/bitsmixer/projection/sheet';
import { FIELD_LEAST } from '@shared/tools/bitsmixer/input-field-layout';
import {
  hasExactHeight,
  INPUT_DEFAULT_SIZE,
  INPUT_LEAST_LIMIT,
  INPUT_MIN_SIZE,
} from '@shared/tools/bitsmixer/edit/node-sizes';
import { hintProps } from '@ui/controls/hint-tooltip';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { freeRoomBelow } from './free-room';
import { inputHeader } from './input-header';
import { glyphOf } from './port-glyph';
import { ResultStrip } from './result-strip';
import { useCornerResize } from './use-corner-resize';
import styles from './bm-node.module.scss';

export const INPUT_NODE_MIN_WIDTH = INPUT_MIN_SIZE.width;

/**
 * Each Input on the sheet's way of loading a file dropped on it, by node id: the same load as its
 * Load file… (its failure said on the node), so the sheet's drop reaches it as the button would
 */
export const inputDrops = new Map<string, (picked: PickedFile) => void>();

/**
 * The greatest height the field may take without the node coming near a node below it (Infinity
 * when nothing lies below): the room there would be under the node without its field. Measured
 * again whenever a node moves or re-measures. The rest of the node is measured on the page, both
 * heights at once: the engine learns of a new height only later, so its height of the node beside
 * the field's on the page gives a wrong room, and Inputs under each other then change without end.
 * `face`: the field's element in the body (the Input's face, a List's lines); `least`: the height
 * it keeps however close a node below is
 */
export function useRoomBelow(
  id: string,
  bodyRef: React.RefObject<HTMLDivElement | null>,
  face = '[data-bm-input-face]',
  least = FIELD_LEAST
): number {
  const engine = useNodeCanvasEngine();
  const [cap, setCap] = useState(Infinity);
  useLayoutEffect(() => {
    const measure = () => {
      const self = engine.getNodeRect(id);
      const field = bodyRef.current?.querySelector<HTMLElement>(face);
      const shell = field?.closest<HTMLElement>('[data-node-canvas-node]');
      // Not laid out (a sheet that isn't shown): the room is as it was
      if (!self || !field || !shell?.offsetHeight) return;
      const others: Rect[] = [];
      for (const n of useSheetStore.getState().nodes) {
        const r = n.id === id ? null : engine.getNodeRect(n.id);
        if (r) others.push(r);
      }
      const rest = shell.offsetHeight - field.offsetHeight;
      const room = freeRoomBelow({ ...self, height: rest }, others);
      const next = Math.max(least, Math.floor(room));
      setCap(c => (c === next ? c : next));
    };
    measure();
    return engine.subscribeLayout(measure);
  }, [engine, id, bodyRef, face, least]);
  return cap;
}

function InputNodeComponent(props: BmNodeProps<InputNodeModel>) {
  const { node } = props;
  const { t } = useTranslation();
  const outRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const file = useInputFile(node, bodyRef, 'node');
  // Edited in the sidebar: the field shows the value
  const editedIn = useEditorPlace(node.id);
  const onEditHere = useCallback(() => editInNode(node.id), [node.id]);
  const width = node.width ?? INPUT_DEFAULT_SIZE.width;
  const exact = hasExactHeight(node);
  // Exact, or the most the field grows to
  const height = exact
    ? (node.height ?? INPUT_DEFAULT_SIZE.height)
    : Math.max(INPUT_LEAST_LIMIT, node.height ?? INPUT_DEFAULT_SIZE.height);
  // The corner handle: the width and the field's height; the field is laid out at the drag's size,
  // the sheet hears of it on release
  const room = useRoomBelow(node.id, bodyRef);
  // A drag starts from the height shown, the room's cap included
  const corner = useCornerResize(
    node.id,
    { width, height },
    INPUT_MIN_SIZE,
    undefined,
    room,
    exact
      ? undefined
      : () =>
          bodyRef.current?.querySelector<HTMLElement>('[data-bm-input-face]')?.offsetHeight ??
          FIELD_LEAST
  );
  const shownWidth = corner.width;
  // The field takes its height only as far as the free room above the node below it; past that it
  // scrolls, so an Input never covers a node placed under it
  const shownHeight = Math.min(corner.height, room);

  const anchorRefs = useMemo(
    () => new Map<string, React.RefObject<HTMLElement | null>>([[FILE_OUT, outRef]]),
    []
  );
  const connectionDefinitions = useMemo<ConnectionPointDefinition[]>(
    () => [
      {
        id: FILE_OUT,
        type: 'transmitter',
        x: 1,
        y: 0.8,
        dataType: 'bytes',
        glyph: glyphOf('bytes'),
        description: { key: 'tools.bitsmixer.nodes.input.output' as TranslationKey },
        positionMode: 'anchor',
        anchorId: FILE_OUT,
        anchorVerticalAlign: 'center',
      },
    ],
    []
  );

  // A chain's definition has no secrets (UI.md, "The Secret node")
  const canBe = useSourceStore(s => canBeSecret(s.sources[node.source]));
  const isInChain = useOpenChain(s => s.levels.length > 0);
  const menuItems =
    canBe && !isInChain
      ? [
          {
            label: t('tools.bitsmixer.nodes.secret.make.open'),
            onAction: () => void makeSecret(node),
          },
        ]
      : undefined;

  const { load } = file;
  useEffect(() => {
    inputDrops.set(node.id, load);
    return () => {
      if (inputDrops.get(node.id) === load) inputDrops.delete(node.id);
    };
  }, [node.id, load]);

  return (
    <BmNodeFrame
      {...props}
      {...inputHeader(node)}
      width={shownWidth}
      sourceId={node.source}
      menuItems={menuItems}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
    >
      <div className={styles.inputWrap}>
        <div ref={bodyRef} className={styles.inputBody} onMouseDown={e => e.stopPropagation()}>
          <InputField
            key={file.fieldKey}
            {...file.field}
            width={shownWidth - 2}
            maxHeight={shownHeight}
            fill={exact || corner.heightDragged}
            editedIn={editedIn}
            onEditHere={onEditHere}
          />
          {file.fileInput}
          {file.failure && <div className={styles.fileFailure}>{file.failure}</div>}
        </div>
        <ResultStrip ref={outRef} nodeId={node.id} />
        <span
          data-node-control
          className={styles.resize}
          data-export="skip"
          aria-label={t('tools.bitsmixer.nodes.input.resizeOrReset')}
          {...hintProps({ help: t('tools.bitsmixer.nodes.input.resizeOrReset') })}
          onMouseDown={corner.onResizeDown}
          onDoubleClick={corner.onResizeReset}
        />
      </div>
    </BmNodeFrame>
  );
}

export const InputNode = memo(InputNodeComponent);
