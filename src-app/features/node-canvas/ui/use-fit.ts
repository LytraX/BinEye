import { useLayoutEffect, useRef, useState } from 'react';

/**
 * How many of the group's controls fit, from the first: the room is the parent's content width
 * less its other children and the gaps between them; when not all fit, the "⋯" button takes its
 * place too. Measured again on any change of the parent's or its children's sizes, and of the
 * controls' own (a font loaded late).
 */
export function useFit(on: boolean, total: number) {
  const ref = useRef<HTMLDivElement | null>(null);
  const measure = useRef<HTMLDivElement | null>(null);
  const [count, setCount] = useState(total);
  useLayoutEffect(() => {
    const own = ref.current;
    const parent = own?.parentElement;
    if (!on || !own || !parent) return;
    const run = () => {
      const buttons = [...(measure.current?.querySelectorAll('button') ?? [])].map(
        b => b.getBoundingClientRect().width
      );
      if (buttons.length < total + 1) return;
      const cs = getComputedStyle(parent);
      const gap = parseFloat(cs.columnGap) || 0;
      let room = parent.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const others = [...parent.children].filter(
        (e): e is HTMLElement => e !== own && e instanceof HTMLElement
      );
      for (const e of others) {
        if (getComputedStyle(e).position === 'absolute') continue;
        room -= e.getBoundingClientRect().width + gap;
      }
      const widths = buttons.slice(0, total);
      const more = buttons[total];
      const all = widths.reduce((a, b) => a + b, 0);
      let n = total;
      if (all > room + 0.5) {
        let used = more;
        n = 0;
        while (n < total && used + widths[n] <= room + 0.5) used += widths[n++];
      }
      setCount(n);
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
  }, [on, total]);
  return { ref, measure, count };
}
