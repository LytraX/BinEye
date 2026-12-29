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
import { hintProps } from '@ui/controls/hint-tooltip';
import { hasFrames, type DecodeFacts, type DecodeState } from './decode-facts';
import { SvgNotes } from './svg-notes';
import { ImageCanvas } from './image-canvas';
import { useImageData } from './use-image-data';
import styles from './decode-view.module.scss';

const PICTURE_PORT = 'image';
/** The small picture's room, in CSS px: the rows' width in a node at its narrowest */
const FRAME_PICTURE = { width: 274, height: 128 };
/** Room for the picture's hairline on each side */
const FRAME_FIT = { width: 272, height: 126 };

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
          scale={fitScale(ready.dims, FRAME_FIT)}
          pan={pan}
          onPan={() => undefined}
        />
      )}
    </div>
  );
}

/**
 * "83.33 ms · 1/12 s · 64 colours" over "120 × 90 at 12, 8": two lines for every frame, and for one
 * that's refused, so the node keeps its height while its frames are stepped through
 */
function FrameLines({ facts }: { facts: DecodeFacts | null }) {
  const { t, i18n } = useTranslation();
  const K = 'tools.bitsmixer.nodes.decode' as const;
  const number = (n = 0) => n.toLocaleString(i18n.language);
  const said: string[] = [];
  if (facts?.delay !== undefined) {
    const of = facts.delayOf || 100;
    const ms = (facts.delay * 1000) / of;
    said.push(
      t(`${K}.delay`, { ms: ms.toLocaleString(i18n.language, { maximumFractionDigits: 2 }) })
    );
    // Thousandths are the milliseconds again
    if (facts.delay > 0 && of !== 1000) said.push(t(`${K}.delayOf`, { delay: facts.delay, of }));
  } else if (facts) said.push(t(`${K}.outside`));
  if (facts?.colours !== undefined)
    said.push(t(facts.own ? `${K}.ownColours` : `${K}.colours`, { count: facts.colours }));
  const place =
    facts &&
    t(`${K}.place`, {
      width: number(facts.width),
      height: number(facts.height),
      x: number(facts.x),
      y: number(facts.y),
    });
  return (
    <div className={styles.frame} data-bm-frame-line>
      {[said.join(' · '), place ?? ''].map((line, at) => (
        <div key={at} className={styles.frameLine} {...hintProps({ state: line || undefined })}>
          {line}
        </div>
      ))}
    </div>
  );
}

/** Its colours are what values mean where no profile is given: nothing is left to apply */
const SRGB = /^sRGB(?!.*linear)/i;

/** What the number of the Orientation output means; a file that states none gives 1 */
export function OrientationNote({ file }: { file: DecodeFacts }) {
  const { t } = useTranslation();
  const text = t(`tools.bitsmixer.nodes.decode.setUpright.${file.orientation ?? 1}`);
  return (
    <span className={styles.orientation} {...hintProps({ state: text })} data-bm-orientation-note>
      {text}
    </span>
  );
}

interface DecodeNotesProps {
  opId: string;
  /** The picture's, null when it's refused */
  facts: DecodeFacts | null;
  /** The file's */
  file: DecodeFacts | null;
  /** Keep damaged is on, and there was nothing to keep */
  nothingKept?: boolean;
}

export function DecodeNotes({ opId, facts, file, nothingKept }: DecodeNotesProps) {
  const { t, i18n } = useTranslation();
  const K = 'tools.bitsmixer.nodes.decode' as const;
  const notApplied = file
    ? [
        file.profile !== undefined && !SRGB.test(file.profile) && file.profile,
        file.gamma !== undefined && t(`${K}.gamma`, { gamma: file.gamma }),
        file.hdr !== undefined && t(`${K}.hdr`, { kind: file.hdr }),
        file.orientation !== undefined &&
          file.orientation !== 1 &&
          t(`${K}.orientation.${file.orientation}`),
      ].filter(Boolean)
    : [];
  return (
    <>
      {facts?.svg && <SvgNotes facts={facts.svg} />}
      {nothingKept && (
        <div className={cc([styles.line, styles.kept])} data-bm-decode-nothing-kept>
          {t(`${K}.nothingKept`)}
        </div>
      )}
      {facts?.damage && (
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
      {file?.unused !== undefined && (
        <div className={cc([styles.line, styles.quiet])} data-bm-decode-unused>
          {t(`${K}.unused`, { chunk: file.unused })}
        </div>
      )}
      {file?.spare !== undefined && (
        <div className={cc([styles.line, styles.quiet])} data-bm-decode-spare>
          {t(`${K}.spare.${file.spare}`)}
        </div>
      )}
      {facts?.skipped !== undefined && (
        <div className={cc([styles.line, styles.quiet])} data-bm-decode-skipped>
          {t(`${K}.skipped`, {
            count: facts.skipped,
            pixels: facts.skipped.toLocaleString(i18n.language),
          })}
        </div>
      )}
      {facts?.coarse && (
        <div className={cc([styles.line, styles.quiet])} data-bm-decode-coarse>
          {t(`${K}.coarse`)}
        </div>
      )}
      {facts?.noEnd && (
        <div className={cc([styles.line, styles.quiet])} data-bm-decode-no-end>
          {t(`${K}.noEnd`)}
        </div>
      )}
      {facts?.emptyEnd && (
        <div className={cc([styles.line, styles.quiet])} data-bm-decode-empty-end>
          {t(`${K}.emptyEnd`)}
        </div>
      )}
      {file?.pictures !== undefined && (
        <div className={cc([styles.line, styles.quiet])} data-bm-decode-pictures>
          {t(`${K}.pictures`, { count: file.pictures })}
        </div>
      )}
    </>
  );
}

export function DecodeView({
  nodeId,
  opId,
  state: { facts, pick, file, damaged },
}: {
  nodeId: string;
  opId: string;
  state: DecodeState;
}) {
  const keeps = useSheetStore(s => {
    const node = s.nodes.find(n => n.id === nodeId);
    return node?.kind === 'op' && node.params.keepRows === true;
  });
  return (
    <>
      {hasFrames(pick) && <FramePicture nodeId={nodeId} />}
      {hasFrames(pick) && <FrameLines facts={facts} />}
      <DecodeNotes opId={opId} facts={facts} file={file} nothingKept={damaged && keeps} />
    </>
  );
}
