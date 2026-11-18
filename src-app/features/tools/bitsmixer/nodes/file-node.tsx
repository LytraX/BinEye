/**
 * The file node: a file the user picks, its bytes on the output (task 111: a picked local file is
 * the only source; links and saving are task 112). The desktop app's open dialog gives a path its
 * host approves for the engine (HOST.md, "Files"); the web's file input gives a `File`, which the
 * worker reads in place (WEB.md). It shows the name and the size; choosing again replaces it.
 */
import React, { memo, useMemo, useRef, useState } from 'react';
import Button from '@mui/joy/Button';
import { useTranslation } from 'react-i18next';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { TranslationKey } from '@i18n';
import { hasDesktopHost } from '@shared/bitsmixer/client/desktop';
import type { DesktopBindings } from '@shared/host/bindings';
import { runtime } from '../engine/runtime';
import { useSheetStore } from '../store/sheet-store';
import { FILE_OUT, type FileNode as FileNodeModel } from '../store/types';
import { formatSize } from '../ui/format';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { categoryColor } from './node-look';
import { glyphOf } from './op-node';
import { ResultStrip } from './result-strip';
import styles from './bm-node.module.scss';

export const FILE_NODE_MIN_WIDTH = 300;

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

/** Asks the desktop's open dialog for a file; its host approves the path for the engine */
async function pickDesktopFile(): Promise<string | null> {
  const w = window as unknown as Partial<DesktopBindings>;
  if (!w.showOpenDialog) return null;
  const r = await w.showOpenDialog('All Files', '*.*');
  return r.success && r.path ? r.path : null;
}

function FileNodeComponent(props: BmNodeProps<FileNodeModel>) {
  const { node } = props;
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const outRef = useRef<HTMLDivElement>(null);
  const [failure, setFailure] = useState<string | null>(null);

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
        description: { key: 'tools.bitsmixer.nodes.file.output' as TranslationKey },
        positionMode: 'anchor',
        anchorId: FILE_OUT,
        anchorVerticalAlign: 'center',
      },
    ],
    []
  );

  const open = async (source: string | File, name: string) => {
    setFailure(null);
    try {
      const client = await runtime.ensureClient();
      const ref = await client.openFile(source);
      useSheetStore.getState().setFile(node.id, { ref: ref.file, name, size: ref.size });
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    }
  };

  const choose = async () => {
    if (hasDesktopHost(globalThis)) {
      const path = await pickDesktopFile();
      if (path) await open(path, baseName(path));
    } else {
      inputRef.current?.click();
    }
  };

  return (
    <BmNodeFrame
      {...props}
      title={t('tools.bitsmixer.nodes.file.title')}
      accent={categoryColor('source')}
      minWidth={FILE_NODE_MIN_WIDTH}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
    >
      <div className={styles.body}>
        <div className={styles.fileRow}>
          {node.file ? (
            <span className={styles.fileName} title={node.file.name}>
              {node.file.name}
              <span className={styles.inputSize}> · {formatSize(node.file.size)}</span>
            </span>
          ) : (
            <span className={styles.quiet}>{t('tools.bitsmixer.nodes.file.none')}</span>
          )}
        </div>
        <div className={styles.fileRow}>
          <Button
            size="sm"
            variant="outlined"
            color="neutral"
            className={styles.fileButton}
            onMouseDown={e => e.stopPropagation()}
            onClick={() => void choose()}
          >
            {node.file
              ? t('tools.bitsmixer.nodes.file.replace')
              : t('tools.bitsmixer.nodes.file.choose')}
          </Button>
          <input
            ref={inputRef}
            type="file"
            hidden
            data-bm-file-input={node.id}
            onChange={e => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void open(file, file.name);
            }}
          />
        </div>
        {failure && (
          <div className={styles.fileFailure}>
            {t('tools.bitsmixer.nodes.file.failed', { message: failure })}
          </div>
        )}
      </div>
      <ResultStrip
        ref={outRef}
        nodeId={node.id}
        idleText={node.file ? undefined : t('tools.bitsmixer.strip.noFile')}
      />
    </BmNodeFrame>
  );
}

export const FileNode = memo(FileNodeComponent);
