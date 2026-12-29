/**
 * List archive and Extract file on Detect (UI.md, "Detect's note"): the strip says
 * which format Detect found ("found: tar (ustar)"), from the hidden Archive format the page adds on
 * the same input (projection/hidden-ids.ts, archiveDetectId: the ops' own rule, the same bytes). Its
 * hover says how it was found. Nothing shows while it runs or when Detect fails: the node's own
 * error says why.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { archiveDetectId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import styles from './bm-node.module.scss';
import own from './archive-note.module.scss';

const PRIORITY = 4;
export const ARCHIVE_FOUND = ['zip', 'tar-ustar', 'tar-gnu', '7z', 'rar4', 'rar5'] as const;
export type ArchiveFound = (typeof ARCHIVE_FOUND)[number];

export const archiveFoundOf = (text: string): ArchiveFound | null =>
  ARCHIVE_FOUND.find(found => found === text) ?? null;

/** The hidden op's text: zip, tar-ustar, tar-gnu, 7z, rar4 or rar5, read again when its
 * value changes */
export function useArchiveFound(nodeId: string): ArchiveFound | null {
  const id = archiveDetectId(nodeId);
  const key = useEngineStore(s => s.keys[id]);
  const [found, setFound] = useState<ArchiveFound | null>(null);
  useEffect(() => {
    let gone = false;
    void runtime.ensureClient().then(async client => {
      try {
        const w = await client.request(id, 'out', 0, 16, { priority: PRIORITY }).result;
        const text = new TextDecoder().decode(w.bytes);
        if (!gone) setFound(archiveFoundOf(text));
      } catch {
        if (!gone) setFound(null);
      }
    });
    return () => {
      gone = true;
    };
  }, [id, key]);
  return found;
}

export function ArchiveNote({ nodeId }: { nodeId: string }) {
  const { t } = useTranslation();
  const found = useArchiveFound(nodeId);
  if (!found) return null;
  const K = 'tools.bitsmixer.nodes.archive' as const;
  return (
    <span className={`${styles.stripNote} ${own.note}`} data-bm-archive-found={found}>
      {t(`${K}.found`, { format: t(`${K}.formats.${found}`) })}
      <HoverHint kind="state" hint={() => t(`${K}.hint.${found}`)} />
    </span>
  );
}
