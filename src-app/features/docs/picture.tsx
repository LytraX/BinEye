/**
 * A guide's picture: as wide as the page at most, and a press opens it larger, in a dialog over the
 * app. There it is whole at first; when that made it smaller than it is, a press on it shows it at
 * its full size, scrolled to the point pressed, and another one shows it whole again.
 */
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, ModalClose, ModalDialog } from '@mui/joy';
import type { DocComponentData } from '@shared/docs/components';
import styles from './picture.module.scss';

type PictureData = DocComponentData['Picture'];

export function Picture({ data }: { data: PictureData }) {
  const { t } = useTranslation();
  const { src, caption, width, height } = data;
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  // The focus comes back here by hand: the dialog's own way would scroll the page to the picture
  useEffect(() => {
    if (!open) return;
    const back = button.current;
    return () => back?.focus({ preventScroll: true });
  }, [open]);

  return (
    <figure className={styles.picture}>
      <button
        ref={button}
        type="button"
        aria-label={t('docs.openPicture', { caption })}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <img src={src} alt="" width={width} height={height} />
      </button>
      <figcaption>{caption}</figcaption>
      {open && <PictureDialog data={data} onClose={() => setOpen(false)} />}
    </figure>
  );
}

/** A point of the picture, in parts of its sides, and where it was pressed in the window */
interface Press {
  part: { x: number; y: number };
  at: { x: number; y: number };
}

function PictureDialog({ data, onClose }: { data: PictureData; onClose: () => void }) {
  const { t } = useTranslation();
  const title = useId();
  const { caption, width, height } = data;
  return (
    <Modal open onClose={onClose} disableRestoreFocus>
      <ModalDialog
        className={styles.dialog}
        aria-labelledby={title}
        style={
          { '--picture-width': `${width}px`, '--picture-ratio': width / height } as CSSProperties
        }
        data-docs-picture
      >
        <ModalClose aria-label={t('docs.closePicture')} />
        <p id={title} className={styles.title}>
          {caption}
        </p>
        <Zoomed data={data} />
      </ModalDialog>
    </Modal>
  );
}

/** A part of its own: the dialog's content is drawn after the dialog, and is measured then */
function Zoomed({ data: { src, caption, width, height } }: { data: PictureData }) {
  const { t } = useTranslation();
  const frame = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [full, setFull] = useState(false);
  // Shown whole, it is smaller than it is
  const [reduced, setReduced] = useState(false);
  const pressed = useRef<Press | null>(null);

  useLayoutEffect(() => {
    const shown = image.current;
    if (!shown || full) return;
    const measure = () => setReduced(shown.clientWidth < width - 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(shown);
    return () => observer.disconnect();
  }, [full, width]);

  // The point pressed stays under the pointer, as far as the picture reaches
  useLayoutEffect(() => {
    const box = frame.current;
    const press = pressed.current;
    if (!full || !box || !press) return;
    const { left, top } = box.getBoundingClientRect();
    box.scrollLeft = press.part.x * width - (press.at.x - left);
    box.scrollTop = press.part.y * height - (press.at.y - top);
  }, [full, width, height]);

  const toggle = (e: MouseEvent) => {
    const { left, top, width: w, height: h } = e.currentTarget.getBoundingClientRect();
    // The keyboard presses it at no point: its middle
    const at = e.detail ? { x: e.clientX, y: e.clientY } : { x: left + w / 2, y: top + h / 2 };
    pressed.current = { part: { x: (at.x - left) / w, y: (at.y - top) / h }, at };
    setFull(!full);
  };

  return (
    <div ref={frame} className={styles.frame}>
      <button
        type="button"
        aria-label={t(full ? 'docs.pictureWhole' : 'docs.pictureFull')}
        // Whole at its full size, it has nothing more to show
        disabled={!reduced && !full}
        onClick={toggle}
      >
        <img
          ref={image}
          src={src}
          alt={caption}
          width={width}
          height={height}
          data-full={full || undefined}
        />
      </button>
    </div>
  );
}
