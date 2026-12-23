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
import { hasDesktopHost } from '@shared/tools/bitsmixer/client/desktop';
import { isVSCode } from '@utils/system';
import { pickVscodeFile } from '@/bitsmixer/features/document/vscode-pick';
import type { DesktopBindings } from '@shared/host/bindings';
import { openFileInto, type PickedFile } from '@/bitsmixer/engine/files';
import { documents } from '@/bitsmixer/features/document/document';
import { InputField } from '@/bitsmixer/features/input-editor/input-field';
import { adoptedSources } from '@/bitsmixer/features/input-editor/use-input-bytes';
import { hexToBytes } from '@shared/utils/hex';
import { lookOf } from '@shared/tools/bitsmixer/input-look';
import { inlineRef } from '@shared/tools/bitsmixer/edit/input-value';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import {
  FILE_OUT,
  type BytesForm,
  type InputNode as InputNodeModel,
} from '@shared/tools/bitsmixer/projection/sheet';
import { FIELD_LEAST } from '@shared/tools/bitsmixer/input-field-layout';
import {
  hasExactHeight,
  INPUT_DEFAULT_SIZE,
  INPUT_LEAST_LIMIT,
  INPUT_MIN_SIZE,
} from '@shared/tools/bitsmixer/edit/node-sizes';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { freeRoomBelow } from './free-room';
import { inputHeader } from './input-header';
import { glyphOf } from './port-glyph';
import { ResultStrip } from './result-strip';
import { useCornerResize } from './use-corner-resize';
import styles from './bm-node.module.scss';
import { baseName } from '@shared/utils/path';

export const INPUT_NODE_MIN_WIDTH = INPUT_MIN_SIZE.width;

/**
 * Typed bytes as the source's reference (inline) and the engine's value; `form` is the editor's
 * mode (the e2e checks' way in)
 */
export function setTyped(sourceId: string, hex: string, form: BytesForm): void {
  const store = useSourceStore.getState();
  const s = store.sources[sourceId];
  if (!s) return;
  const look = { ...lookOf(s.ref), mode: form };
  const ref = inlineRef(sourceId, hexToBytes(hex), look);
  documents.forget(sourceId);
  store.put(sourceId, { ref, state: 'ready', value: { hex }, size: hex.length / 2 });
}

/**
 * Each Input on the sheet's way of loading a file dropped on it, by node id: the same load as its
 * Load file… (its failure said on the node), so the sheet's drop reaches it as the button would
 */
export const inputDrops = new Map<string, (picked: PickedFile) => void>();

async function pickDesktopFile(): Promise<PickedFile | null> {
  const w = window as unknown as Partial<DesktopBindings>;
  if (!w.showOpenDialog) return null;
  const r = await w.showOpenDialog('All Files', '*.*');
  if (!r.success || !r.path) return null;
  return { source: r.path, name: baseName(r.path) };
}

/**
 * The greatest height the field may take without the node coming near a node below it: the
 * field's own height plus the free room under the node (Infinity when nothing lies below). Measured
 * again whenever a node moves or re-measures; the sum stays put as the field grows into the room.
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
      if (!self || !field) return;
      const others: Rect[] = [];
      for (const n of useSheetStore.getState().nodes) {
        const r = n.id === id ? null : engine.getNodeRect(n.id);
        if (r) others.push(r);
      }
      const room = freeRoomBelow(self, others);
      const next =
        room === Infinity ? Infinity : Math.max(least, Math.floor(field.offsetHeight + room));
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
  const fileRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // Set by Clear: the new field takes the focus
  const refocus = useRef(false);
  const [failure, setFailure] = useState<string | null>(null);
  const src = useSourceStore(s => s.sources[node.source]);
  const loads = useSheetStore(s => s.loads);
  const name = (src?.ref as { name?: string | null } | undefined)?.name ?? null;
  const loaded = (src?.ref as { mode?: string } | undefined)?.mode === 'embedded' || name !== null;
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

  const load = async (picked: PickedFile) => {
    setFailure(null);
    setFailure(await openFileInto(node.id, picked));
  };
  const chooseFile = async () => {
    if (hasDesktopHost(globalThis)) {
      const picked = await pickDesktopFile();
      if (picked) await load(picked);
    } else if (isVSCode) {
      try {
        const picked = await pickVscodeFile(t('tools.bitsmixer.nodes.input.load'));
        if (picked) await load(picked);
      } catch (error) {
        setFailure(error instanceof Error ? error.message : String(error));
      }
    } else {
      fileRef.current?.click();
    }
  };
  const clear = () => {
    const sources = useSourceStore.getState();
    const id = sources.newId();
    const look = lookOf(src?.ref);
    sources.put(id, {
      ref: inlineRef(id, new Uint8Array(0), look),
      state: 'ready',
      value: { hex: '' },
      size: 0,
    });
    useSheetStore.getState().setSource(node.id, id);
    refocus.current = true;
  };
  // Clear gives the node a new source, and the field is made afresh: the focus goes into its
  // typing area, ready for the new value, rather than to the page (the button pressed is gone)
  useLayoutEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    bodyRef.current?.querySelector<HTMLElement>('[data-bm-input-field] textarea')?.focus();
  }, [node.source]);

  // The bar's actions, stable for the memoised field, reading this render's state
  const actions = useRef({ chooseFile, clear, load });
  actions.current = { chooseFile, clear, load };
  useEffect(() => {
    const drop = (picked: PickedFile) => void actions.current.load(picked);
    inputDrops.set(node.id, drop);
    return () => {
      if (inputDrops.get(node.id) === drop) inputDrops.delete(node.id);
    };
  }, [node.id]);
  const onLoad = useCallback(() => void actions.current.chooseFile(), []);
  const onClear = useCallback(() => actions.current.clear(), []);

  return (
    <BmNodeFrame
      {...props}
      {...inputHeader(node)}
      width={shownWidth}
      sourceId={node.source}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
    >
      <div className={styles.inputWrap}>
        <div ref={bodyRef} className={styles.inputBody} onMouseDown={e => e.stopPropagation()}>
          <InputField
            // Afresh (caret, selection, insert, its line) for another source or another sheet: a
            // document's node ids are reused, and React would keep the old node's field. A source
            // taken by typing into a missing one keeps the field
            key={`${adoptedSources.get(node.source) ?? node.source}:${loads}`}
            nodeId={node.id}
            sourceId={node.source}
            width={shownWidth - 2}
            maxHeight={shownHeight}
            fill={exact || corner.heightDragged}
            from={loaded ? name : null}
            loaded={loaded}
            onLoad={onLoad}
            onClear={onClear}
          />
          <input
            ref={fileRef}
            type="file"
            hidden
            data-bm-input-file={node.id}
            onChange={e => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void load({ source: file, name: file.name });
            }}
          />
          {failure && <div className={styles.fileFailure}>{failure}</div>}
        </div>
        <ResultStrip ref={outRef} nodeId={node.id} />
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

export const InputNode = memo(InputNodeComponent);
