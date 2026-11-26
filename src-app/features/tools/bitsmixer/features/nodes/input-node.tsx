/**
 * The input node (bitsmixer-nodes.md 2.3): bytes or text the user types or pastes, or a file
 * copied in (*Load file…*, up to 16 MiB, no link kept): a `data` source, kept in the sheet. Up to
 * 4 KiB it's written in the manifest itself (hex or text, readable there); above, in an entry of
 * the container, masked.
 *
 * Its body is an editor in place (task 114, `features/input-editor/`): a small hex editor, or a
 * text area in an encoding, switched on the field's bottom edge. A loaded file is edited there too.
 * The node resizes from its corner: its width, and the field's greatest height.
 */
import React, { memo, useMemo, useRef, useState } from 'react';
import Button from '@mui/joy/Button';
import { useTranslation } from 'react-i18next';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { TranslationKey } from '@i18n';
import { hasDesktopHost } from '@shared/tools/bitsmixer/client/desktop';
import { isVSCode } from '@utils/system';
import { pickVscodeFile } from '@/bitsmixer/features/document/vscode-pick';
import type { DesktopBindings } from '@shared/host/bindings';
import { openFileInto, type PickedFile } from '@/bitsmixer/engine/files';
import { documents } from '@/bitsmixer/features/document/document';
import { InputField } from '@/bitsmixer/features/input-editor/input-field';
import { adoptedSources } from '@/bitsmixer/features/input-editor/use-input-bytes';
import { hexToBytes, inlineRef, lookOf } from '@/bitsmixer/features/input-editor/input-value';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import {
  FILE_OUT,
  INPUT_DEFAULT_SIZE,
  INPUT_MIN_SIZE,
  type BytesForm,
  type InputNode as InputNodeModel,
} from '@/bitsmixer/stores/types';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { categoryColor } from './node-look';
import { glyphOf } from './op-node';
import { ResultStrip } from './result-strip';
import { SourceStatus } from './status/source-status';
import styles from './bm-node.module.scss';

export const INPUT_NODE_MIN_WIDTH = INPUT_MIN_SIZE.width;
/** The body's padding left and right, in CSS px (bm-node.module.scss `.inputBody`) */
const BODY_PAD_X = 16;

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

async function pickDesktopFile(): Promise<PickedFile | null> {
  const w = window as unknown as Partial<DesktopBindings>;
  if (!w.showOpenDialog) return null;
  const r = await w.showOpenDialog('All Files', '*.*');
  if (!r.success || !r.path) return null;
  return { source: r.path, name: r.path.split(/[\\/]/).pop() || r.path };
}

function InputNodeComponent(props: BmNodeProps<InputNodeModel>) {
  const { node } = props;
  const { t } = useTranslation();
  const outRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const src = useSourceStore(s => s.sources[node.source]);
  const loads = useSheetStore(s => s.loads);
  const name = (src?.ref as { name?: string | null } | undefined)?.name ?? null;
  const loaded = (src?.ref as { mode?: string } | undefined)?.mode === 'embedded' || name !== null;
  const width = node.width ?? INPUT_DEFAULT_SIZE.width;
  const maxHeight = node.height ?? INPUT_DEFAULT_SIZE.height;
  // A resize under way: the size follows the pointer here, the sheet hears of it on release
  const [live, setLive] = useState<{ w: number; h: number } | null>(null);
  const shownWidth = live?.w ?? width;
  const shownHeight = live?.h ?? maxHeight;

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
  };

  // The corner handle: the node's width and the field's greatest height
  const onResizeDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const shell = bodyRef.current?.closest<HTMLElement>('[data-node-canvas-node]');
    if (!shell) return;
    const zoom = shell.getBoundingClientRect().width / shell.offsetWidth || 1;
    const start = { x: e.clientX, y: e.clientY, w: width, h: maxHeight };
    let size = { w: width, h: maxHeight };
    const move = (ev: MouseEvent) => {
      if ((ev.buttons & 1) === 0) return end();
      size = {
        w: Math.max(INPUT_MIN_SIZE.width, start.w + (ev.clientX - start.x) / zoom),
        h: Math.max(INPUT_MIN_SIZE.height, start.h + (ev.clientY - start.y) / zoom),
      };
      setLive(size);
    };
    const end = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', end);
      window.removeEventListener('blur', end);
      setLive(null);
      useSheetStore.getState().resizeNode(node.id, size.w, size.h);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', end);
    window.addEventListener('blur', end);
  };

  return (
    <BmNodeFrame
      {...props}
      title={t('tools.bitsmixer.nodes.input.title')}
      accent={categoryColor('input')}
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
            // taken by typing into a missing one keeps the field (task 141 fix 2)
            key={`${adoptedSources.get(node.source) ?? node.source}:${loads}`}
            nodeId={node.id}
            sourceId={node.source}
            width={shownWidth - BODY_PAD_X * 2}
            maxHeight={shownHeight}
          />
          <div className={styles.fileRow}>
            <Button
              size="sm"
              variant="plain"
              color="neutral"
              className={styles.fileButton}
              onClick={() => void chooseFile()}
            >
              {t('tools.bitsmixer.nodes.input.load')}
            </Button>
            {loaded && name && (
              // A quiet mark that opens the source's popover: where the file was, Copy path,
              // Show in folder (task 114 fix 1)
              <span
                className={`${styles.fileName} ${styles.fileFrom}`}
                title={name}
                data-bm-input-from
              >
                <SourceStatus sourceId={node.source} variant="mode">
                  {t('tools.bitsmixer.nodes.input.loaded', { name })}
                </SourceStatus>
              </span>
            )}
            {loaded && (
              <Button
                size="sm"
                variant="plain"
                color="neutral"
                className={styles.fileButton}
                onClick={clear}
              >
                {t('tools.bitsmixer.nodes.input.clear')}
              </Button>
            )}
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
          </div>
          {failure && <div className={styles.fileFailure}>{failure}</div>}
        </div>
        <ResultStrip ref={outRef} nodeId={node.id} />
        <span
          className={styles.resize}
          title={t('tools.bitsmixer.nodes.input.resize')}
          onMouseDown={onResizeDown}
        />
      </div>
    </BmNodeFrame>
  );
}

export const InputNode = memo(InputNodeComponent);
