/**
 * The input node (bitsmixer-nodes.md 2.3): bytes or text the user types or pastes, or a small file
 * copied in (*Load file…*, up to 16 MiB, no link kept): a `data` source, kept in the sheet. Up to
 * 4 KiB it's written in the manifest itself (hex or text, readable there); above, in an entry of
 * the container, masked.
 *
 * Typed bytes are a visible field (the bytes field's well), so an input reads as a thing to type
 * into, where a monitor (a view) has none. A file loaded in shows its name and size; *Clear* makes
 * it an empty field again.
 */
import React, { memo, useMemo, useRef, useState } from 'react';
import Button from '@mui/joy/Button';
import { useTranslation } from 'react-i18next';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { TranslationKey } from '@i18n';
import { BytesField } from '@ui/controls/bytes-field/bytes-field';
import { hasDesktopHost } from '@shared/bitsmixer/client/desktop';
import { isVSCode } from '@utils/system';
import { pickVscodeFile } from '../document/vscode-pick';
import type { DesktopBindings } from '@shared/host/bindings';
import { openFileInto, type PickedFile } from '../engine/files';
import { documents } from '../document/document';
import { useSheetStore } from '../store/sheet-store';
import { useSourceStore } from '../store/source-store';
import { FILE_OUT, type BytesForm, type InputNode as InputNodeModel } from '../store/types';
import { formatSize } from '../ui/format';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { categoryColor } from './node-look';
import { glyphOf } from './op-node';
import { ResultStrip } from './result-strip';
import styles from './bm-node.module.scss';

export const INPUT_NODE_MIN_WIDTH = 300;

function hexToText(hex: string): string | null {
  const b = new Uint8Array(hex.length / 2);
  for (let i = 0; i < b.length; i++) b[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return null;
  }
}

function textToHex(text: string): string {
  return Array.from(new TextEncoder().encode(text), x => x.toString(16).padStart(2, '0')).join('');
}

/** The typed bytes as the source's reference (inline) and the engine's value */
export function setTyped(sourceId: string, hex: string, form: BytesForm): void {
  const store = useSourceStore.getState();
  const s = store.sources[sourceId];
  if (!s) return;
  // Text stays text in the manifest when it is UTF-8; anything else is kept as hex
  const text = form === 'text' ? hexToText(hex) : null;
  const ref =
    text !== null
      ? {
          id: sourceId,
          kind: 'data' as const,
          kindVersion: 1 as const,
          mode: 'inline' as const,
          form: 'text' as const,
          value: text,
        }
      : {
          id: sourceId,
          kind: 'data' as const,
          kindVersion: 1 as const,
          mode: 'inline' as const,
          form: 'hex' as const,
          value: hex,
        };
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
  const [failure, setFailure] = useState<string | null>(null);
  const src = useSourceStore(s => s.sources[node.source]);
  const ref = src?.ref as
    | { mode?: string; form?: BytesForm; value?: string; name?: string | null }
    | undefined;
  const inline = ref?.mode === 'inline';
  const form: BytesForm = ref?.form === 'text' ? 'text' : 'hex';
  const hex = inline ? (form === 'text' ? textToHex(ref?.value ?? '') : (ref?.value ?? '')) : '';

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
    sources.put(id, {
      ref: { id, kind: 'data', kindVersion: 1, mode: 'inline', form: 'hex', value: '' },
      state: 'ready',
      value: { hex: '' },
      size: 0,
    });
    useSheetStore.getState().setSource(node.id, id);
  };

  return (
    <BmNodeFrame
      {...props}
      title={t('tools.bitsmixer.nodes.input.title')}
      accent={categoryColor('input')}
      minWidth={INPUT_NODE_MIN_WIDTH}
      sourceId={node.source}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
    >
      <div className={styles.inputBody} onMouseDown={e => e.stopPropagation()}>
        {inline || !src ? (
          <BytesField
            hex={hex}
            form={form}
            variant="well"
            emptyText={t('tools.bitsmixer.nodes.input.empty')}
            label={t('tools.bitsmixer.nodes.input.value')}
            onChange={h => setTyped(node.source, h, form)}
            onFormChange={f => setTyped(node.source, hex, f)}
          />
        ) : (
          <div className={styles.fileRow}>
            <span className={styles.fileName} title={ref?.name ?? ''}>
              {ref?.name
                ? t('tools.bitsmixer.nodes.input.loaded', { name: ref.name })
                : t('tools.bitsmixer.nodes.input.value')}
              {src.size !== null && (
                <span className={styles.inputSize}> · {formatSize(src.size)}</span>
              )}
            </span>
          </div>
        )}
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
          {!inline && src && (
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
    </BmNodeFrame>
  );
}

export const InputNode = memo(InputNodeComponent);
