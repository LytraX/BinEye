/**
 * The compact number input's wheel (task 123 fix 3, a trial; on only with its `spin` prop): the
 * wheel steps only while the input has the focus (it's being typed), and is consumed then, so
 * scrolling the canvas never changes a number. Nothing is drawn: spin buttons over the frame's
 * right edge were tried and left out (the user's choice), so the input looks as it always has.
 *
 * Its own copy of the number field's (`ui/controls/number-field/`) wheel, so this trial and the
 * size limit field can each be reverted alone.
 */
import React, { useEffect, useRef } from 'react';

/** The wheel steps while the element holds the focus (the input being typed), and only then */
export function useSpinWheel(
  ref: React.RefObject<HTMLElement | null>,
  enabled: boolean,
  step: (dir: 1 | -1, big: boolean) => void
) {
  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const onWheel = (e: WheelEvent) => {
      if (!el.contains(document.activeElement) || e.deltaY === 0) return;
      e.preventDefault();
      e.stopPropagation();
      stepRef.current(e.deltaY < 0 ? 1 : -1, e.shiftKey);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [ref, enabled]);
}
