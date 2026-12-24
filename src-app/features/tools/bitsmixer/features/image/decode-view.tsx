/**
 * What Decode image shows under its rows (UI.md, "Decode image"): the frame picked of an animation,
 * small, with its delay and its place in a line, and what the file says that the pixels don't show.
 */
import cc from 'classcat';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errorText } from '@shared/tools/bitsmixer/ops';
import { fitScale } from '@shared/tools/bitsmixer/image-model';
import { useValueKey } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { hasFrames, type DecodeFacts, type DecodeState } from './decode-facts';
import { ImageCanvas } from './image-canvas';
import { useImageData } from './use-image-data';
import styles from './decode-view.module.scss';

const PICTURE_PORT = 'image';
/** The small picture's room, in CSS px: the rows' width in a node at its narrowest */
const FRAME_PICTURE = { width: 274, height: 128 };

function FramePicture({ nodeId }: { nodeId: string }) {
  const loads = useSheetStore(s => s.loads);
  const data = useImageData(
    nodeId,
    undefined,
    useValueKey(nodeId),
    undefined,
    null,
    PICTURE_PORT,
    JSON.stringify([loads, nodeId])
  );
  const ready = data.state === 'ready' ? data : null;
  const [pan] = useState({ x: 0, y: 0 });
  return (
    <div className={styles.picture} style={FRAME_PICTURE} data-bm-frame-picture={data.state}>
      {ready && (
        <ImageCanvas
          {...FRAME_PICTURE}
          picture={ready.picture}
          dims={ready.dims}
          scale={fitScale(ready.dims, FRAME_PICTURE)}
          pan={pan}
          onPan={() => undefined}
        />
      )}
    </div>
  );
}

/** "83.33 ms · 1/12 s · 120 × 90 at 12, 8 · 64 colours" */
function useFrameLine(facts: DecodeFacts): string {
  const { t, i18n } = useTranslation();
  const number = (n = 0) => n.toLocaleString(i18n.language);
  const said: string[] = [];
  if (facts.delay === undefined) said.push(t('tools.bitsmixer.nodes.decode.outside'));
  else {
    const of = facts.delayOf || 100;
    const ms = (facts.delay * 1000) / of;
    said.push(
      t('tools.bitsmixer.nodes.decode.delay', {
        ms: ms.toLocaleString(i18n.language, { maximumFractionDigits: 2 }),
      })
    );
    // Thousandths are the milliseconds again
    if (facts.delay > 0 && of !== 1000)
      said.push(t('tools.bitsmixer.nodes.decode.delayOf', { delay: facts.delay, of }));
    said.push(
      t('tools.bitsmixer.nodes.decode.place', {
        width: number(facts.width),
        height: number(facts.height),
        x: number(facts.x),
        y: number(facts.y),
      })
    );
  }
  if (facts.colours !== undefined)
    said.push(t('tools.bitsmixer.nodes.decode.colours', { count: facts.colours }));
  return said.join(' · ');
}

function FrameLine({ facts }: { facts: DecodeFacts }) {
  return (
    <div className={styles.line} data-bm-frame-line>
      {useFrameLine(facts)}
    </div>
  );
}

export function DecodeNotes({ opId, facts }: { opId: string; facts: DecodeFacts }) {
  const { t, i18n } = useTranslation();
  const K = 'tools.bitsmixer.nodes.decode' as const;
  const notApplied = [
    facts.profile,
    facts.gamma !== undefined && t(`${K}.gamma`, { gamma: facts.gamma }),
    facts.hdr !== undefined && t(`${K}.hdr`, { kind: facts.hdr }),
    facts.orientation !== undefined && t(`${K}.orientation`, { n: facts.orientation }),
  ].filter(Boolean);
  return (
    <>
      {facts.damage && (
        <div className={cc([styles.line, styles.kept])} data-bm-decode-kept>
          {t(`${K}.kept`, {
            count: facts.rows ?? 0,
            rows: (facts.rows ?? 0).toLocaleString(i18n.language),
            why: errorText(facts.damage, opId),
          })}
        </div>
      )}
      {notApplied.length > 0 && (
        <div className={cc([styles.line, styles.quiet])} data-bm-decode-not-applied>
          {t(`${K}.notApplied`, { what: notApplied.join(', ') })}
        </div>
      )}
      {facts.unused !== undefined && (
        <div className={cc([styles.line, styles.quiet])} data-bm-decode-unused>
          {t(`${K}.unused`, { chunk: facts.unused })}
        </div>
      )}
    </>
  );
}

export function DecodeView({
  nodeId,
  opId,
  state: { facts, pick },
}: {
  nodeId: string;
  opId: string;
  state: DecodeState;
}) {
  return (
    <>
      {hasFrames(pick) && <FramePicture nodeId={nodeId} />}
      {hasFrames(pick) && facts && <FrameLine facts={facts} />}
      {facts && <DecodeNotes opId={opId} facts={facts} />}
    </>
  );
}
