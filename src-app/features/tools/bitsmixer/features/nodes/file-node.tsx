/**
 * The file node: a `file` source, its bytes on the output (bitsmixer-sources.md 2.1). A file up to
 * 16 MiB is kept in the sheet (embedded), a larger one linked where it is. The desktop app's open
 * dialog gives a path its host approves for the engine (HOST.md, "Files"); the web gives a `File`
 * (and, in Chromium, its handle, kept for the link). It shows the name, the size and whether it's
 * in the sheet or linked; its source's state is the status icon's (UI.md, "Sources").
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
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { SourceStatus, useSourceReason } from './status/source-status';
import { FILE_OUT, type FileNode as FileNodeModel } from '@/bitsmixer/stores/types';
import { formatSize } from '@/bitsmixer/utils/format';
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

/** The web: the File System Access picker where there is one (a handle for the link), else null */
async function pickWebFile(): Promise<PickedFile | null | undefined> {
  const w = window as unknown as {
    showOpenFilePicker?: (o?: unknown) => Promise<FileSystemFileHandle[]>;
  };
  if (!w.showOpenFilePicker) return undefined;
  try {
    const [handle] = await w.showOpenFilePicker({ multiple: false });
    const file = await handle.getFile();
    return { source: file, name: file.name, handle };
  } catch {
    return null; // cancelled
  }
}

function FileNodeComponent(props: BmNodeProps<FileNodeModel>) {
  const { node } = props;
  const { t } = useTranslation();
  const src = useSourceStore(s => (node.source ? s.sources[node.source] : undefined));
  const name = src && 'name' in src.ref && typeof src.ref.name === 'string' ? src.ref.name : null;
  const mode = src && 'mode' in src.ref ? src.ref.mode : null;
  // Its source isn't in the document (task 141 fix 2), or has no value: why, on the node
  const absent = !!node.source && !src;
  const reason = useSourceReason(src && !src.value ? node.source : null);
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

  const open = async (picked: PickedFile) => {
    setFailure(null);
    setFailure(await openFileInto(node.id, picked));
  };

  const choose = async () => {
    if (hasDesktopHost(globalThis)) {
      const path = await pickDesktopFile();
      if (path) await open({ source: path, name: baseName(path) });
      return;
    }
    if (isVSCode) {
      // The extension's dialog: the file is copied in for the engine, and its path kept for a link
      try {
        const picked = await pickVscodeFile(t('tools.bitsmixer.nodes.file.choose'));
        if (picked) await open(picked);
      } catch (error) {
        setFailure(error instanceof Error ? error.message : String(error));
      }
      return;
    }
    const picked = await pickWebFile();
    if (picked === undefined) inputRef.current?.click();
    else if (picked) await open(picked);
  };

  return (
    <BmNodeFrame
      {...props}
      title={t('tools.bitsmixer.nodes.file.title')}
      accent={categoryColor('input')}
      minWidth={FILE_NODE_MIN_WIDTH}
      sourceId={node.source}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
    >
      <div className={styles.body}>
        <div className={styles.fileRow}>
          {src && name ? (
            <span className={styles.fileLine} title={name} data-bm-file-name={node.id}>
              {/* The name and size open the source's popover (task 139 fix 1), as the Input's
                  "from <name>" does: where the file is, Copy path, Show in folder. Only the name
                  is cut; the size and the mode word always show whole */}
              <SourceStatus sourceId={node.source} variant="mode" flush>
                <span className={styles.fileLineName}>{name}</span>
                {src.size !== null && (
                  <span className={`${styles.inputSize} ${styles.fileLineFixed}`}>
                    {' · '}
                    {formatSize(src.size)}
                  </span>
                )}
              </SourceStatus>
              {(mode === 'embedded' || mode === 'linked') && (
                <span
                  className={`${styles.inputSize} ${styles.fileLineFixed}`}
                  data-bm-source-mode={mode}
                >
                  {' · '}
                  <SourceStatus sourceId={node.source} variant="mode">
                    {t(`tools.bitsmixer.nodes.file.${mode}`)}
                  </SourceStatus>
                </span>
              )}
            </span>
          ) : absent ? (
            <span className={styles.quiet} data-bm-file-absent={node.id}>
              {t('tools.bitsmixer.nodes.file.absent')}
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
            {node.source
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
              if (file) void open({ source: file, name: file.name });
            }}
          />
        </div>
        {failure && (
          <div className={styles.fileFailure}>
            {t('tools.bitsmixer.nodes.file.failed', { message: failure })}
          </div>
        )}
        {!failure && reason && (
          <div className={styles.fileFailure} data-bm-file-reason={node.id}>
            {reason}
          </div>
        )}
      </div>
      <ResultStrip
        ref={outRef}
        nodeId={node.id}
        idleText={node.source ? undefined : t('tools.bitsmixer.strip.noFile')}
      />
    </BmNodeFrame>
  );
}

export const FileNode = memo(FileNodeComponent);
