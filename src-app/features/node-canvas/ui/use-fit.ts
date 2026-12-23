import { useLayoutEffect, useRef, useState } from 'react';

/**
 * How many of the group's controls fit, from the first: the room is the parent's content width
 * less its other children and the gaps between them; when not all fit, the "⋯" button takes its
 * place too. `first` is a part of the row that gives way after all of them: hidden, it keeps its width
 * out of the row's flow (`position: absolute`), so whether it fits again is known. Measured again on any
 * change of the parent's or its children's sizes, and of the controls' own (a font loaded late).
 */
export function useFit(total: number) {
  const ref = useRef<HTMLDivElement | null>(null);
  const measure = useRef<HTMLDivElement | null>(null);
  const first = useRef<HTMLDivElement | null>(null);
  const [count, setCount] = useState(total);
  const [firstFits, setFirstFits] = useState(true);
  useLayoutEffect(() => {
    const own = ref.current;
    const parent = own?.parentElement;
    if (!own || !parent) return;
    const run = () => {
      const buttons = [...(measure.current?.querySelectorAll('button') ?? [])].map(
        b => b.getBoundingClientRect().width
      );
      if (buttons.length < total + 1) return;
      const cs = getComputedStyle(parent);
      const gap = parseFloat(cs.columnGap) || 0;
      let room = parent.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const others = [...parent.children].filter(
        (e): e is HTMLElement => e !== own && e !== first.current && e instanceof HTMLElement
      );
      for (const e of others) {
        if (getComputedStyle(e).position === 'absolute') continue;
        room -= e.getBoundingClientRect().width + gap;
      }
      const widths = buttons.slice(0, total);
      const more = buttons[total];
      const all = widths.reduce((a, b) => a + b, 0);
      const firstWidth = first.current ? first.current.getBoundingClientRect().width + gap : 0;
      const fits = !(Math.min(all, more) > room - firstWidth + 0.5);
      if (fits) room -= firstWidth;
      let n = total;
      if (!fits || all > room + 0.5) {
        let used = more;
        n = 0;
        while (n < total && used + widths[n] <= room + 0.5) used += widths[n++];
      }
      setCount(n);
      setFirstFits(fits);
    };
    run();
    const observer = new ResizeObserver(run);
    observer.observe(parent);
    for (const e of parent.children) if (e !== own) observer.observe(e);
    // The controls' own widths: a font that loads late changes them
    if (measure.current) observer.observe(measure.current);
    const fonts = document.fonts as FontFaceSet | undefined;
    fonts?.addEventListener?.('loadingdone', run);
    return () => {
      observer.disconnect();
      fonts?.removeEventListener?.('loadingdone', run);
    };
  }, [total]);
  return { ref, measure, first, count, firstFits };
}
