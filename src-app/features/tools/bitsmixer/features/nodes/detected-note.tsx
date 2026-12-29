import { hintProps } from '@ui/controls/hint-tooltip';
/**
 * Decode text on Detect (UI.md, "Decode text's Detect"): the strip says which encoding
 * was detected ("detected: Shift_JIS"), from the hidden Detect encoding the page adds on the same
 * input (projection/hidden-ids.ts, detectId: the same bytes, the same pick as the op's). Hovering it
 * lists the candidates (their score and why, the hidden op's Candidates as JSON); a click on one
 * sets it as the encoding, so the node no longer detects.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Popover } from '@ui/popover/popover';
import { encodingOf } from '@shared/tools/bitsmixer/encodings/encodings';
import { detectId, detectJsonId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import cc from 'classcat';
import styles from './bm-node.module.scss';
import own from './detected-note.module.scss';

interface Candidate {
  encoding: string;
  score: number;
  errors: number;
  why: string;
}

const PRIORITY = 4;

/** The hidden op's Encoding output: the id detected, read again when its value changes */
function useDetected(nodeId: string): string | null {
  const id = detectId(nodeId);
  const key = useEngineStore(s => s.keys[id]);
  const [enc, setEnc] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    void runtime.ensureClient().then(async client => {
      try {
        const w = await client.request(id, 'encoding', 0, 64, { priority: PRIORITY }).result;
        if (!gone) setEnc(new TextDecoder().decode(w.bytes) || null);
      } catch {
        if (!gone) setEnc(null);
      }
    });
    return () => {
      gone = true;
    };
  }, [id, key]);
  return enc;
}

export function DetectedNote({ nodeId }: { nodeId: string }) {
  const { t } = useTranslation();
  const detected = useDetected(nodeId);
  const jsonKey = useEngineStore(s => s.keys[detectJsonId(nodeId)]);
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<Candidate[] | null>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A new value: its own list, read again when shown
  useEffect(() => setList(null), [detected, jsonKey]);
  useEffect(() => {
    if (!open || list) return;
    let gone = false;
    void runtime.ensureClient().then(async client => {
      try {
        const w = await client.request(detectJsonId(nodeId), 'out', 0, 64 * 1024, {
          priority: PRIORITY,
        }).result;
        if (gone) return;
        const all = JSON.parse(new TextDecoder().decode(w.bytes)) as Candidate[];
        setList(all.slice(0, 12));
      } catch {
        if (!gone) setList([]);
      }
    });
    return () => {
      gone = true;
    };
  }, [open, list, nodeId]);

  if (!detected) return null;
  const name = (id: string) => encodingOf(id)?.name ?? id;
  const show = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(true), 250);
  };
  const hide = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(false), 200);
  };
  const fix = (id: string) => {
    setOpen(false);
    useSheetStore.getState().setParam(nodeId, 'encoding', id);
  };
  return (
    <>
      <span
        ref={anchor}
        className={styles.stripNote}
        onPointerEnter={show}
        onPointerLeave={hide}
        onMouseDown={e => e.stopPropagation()}
        data-bm-detected={detected}
      >
        {t('tools.bitsmixer.nodes.detect.detected', {
          encoding: encodingOf(detected)?.short ?? detected,
        })}
      </span>
      {open && anchor.current && (
        <Popover
          onDismiss={() => setOpen(false)}
          open
          anchorEl={anchor.current}
          placement="bottom-start"
          className={styles.notePopper}
          modifiers={[{ name: 'offset', options: { offset: [0, 6] } }]}
        >
          <div
            className={cc([styles.noteList, own.list])}
            onPointerEnter={show}
            onPointerLeave={hide}
            onMouseDown={e => e.stopPropagation()}
            onWheel={e => e.stopPropagation()}
            data-bm-detected-list
          >
            <div className={styles.noteTitle}>{t('tools.bitsmixer.nodes.detect.title')}</div>
            {list === null && <div className={styles.noteQuiet}>…</div>}
            {list?.map((c, k) => (
              <button
                key={c.encoding}
                type="button"
                className={cc([own.entry, k === 0 && own.entryFirst])}
                {...hintProps({
                  state: t('tools.bitsmixer.nodes.detect.fix', { encoding: name(c.encoding) }),
                })}
                onClick={() => fix(c.encoding)}
                data-bm-detected-candidate={c.encoding}
              >
                <span className={own.head}>
                  <span className={own.name}>{name(c.encoding)}</span>
                  <span className={own.score}>{c.score}</span>
                </span>
                <span className={own.why}>{c.why}</span>
              </button>
            ))}
            <div className={styles.noteQuiet}>{t('tools.bitsmixer.nodes.detect.hint')}</div>
          </div>
        </Popover>
      )}
    </>
  );
}
