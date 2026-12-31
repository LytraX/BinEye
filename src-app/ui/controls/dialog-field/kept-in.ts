import type { SyntheticEvent } from 'react';

const stop = (e: SyntheticEvent) => {
  e.preventDefault();
  e.stopPropagation();
};

/** For a box whose text is shown as dots: a copy of it is of the text, until the eye shows it */
export const KEPT_IN = { onCopy: stop, onCut: stop, onDragStart: stop };
